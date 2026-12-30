/**
 * ERP Repuestos Chinos — Ventas: clientes, notas de entrega, cobro mixto, crédito (CXC) y abonos.
 * Una nota descuenta el stock de la tienda, registra sus pagos y, si queda saldo, crea la cuenta por cobrar.
 * El precio sale del catálogo (no lo cambia el vendedor); solo se permiten descuentos.
 */

const TIPOS_DOC = ['V', 'E', 'J', 'G', 'P'];
const CONTRIBUYENTES = ['NATURAL', 'ESPECIAL', 'EMPRESA'];

/* ───────────── utilidades ───────────── */

function metodosPago_() {
  const c = CacheService.getScriptCache();
  const r = c.get('METODOS');
  if (r) return JSON.parse(r);
  const l = objetos_('METODOS_PAGO').filter(function (m) { return bool_(m.ACTIVO); })
    .map(function (m) { return { codigo: txt_(m.CODIGO), nombre: txt_(m.NOMBRE), moneda: txt_(m.MONEDA).toUpperCase() === 'USD' ? 'USD' : 'BS', orden: num_(m.ORDEN) }; })
    .sort(function (a, b) { return a.orden - b.orden; });
  c.put('METODOS', JSON.stringify(l), 600);
  return l;
}

function fecha_(v) { return v instanceof Date ? v : (v ? new Date(v) : null); }
function sumarDias_(d, n) { const r = new Date(d.getTime()); r.setDate(r.getDate() + n); return r; }
function diaTxt_(d) { d = fecha_(d); return d ? Utilities.formatDate(d, Session.getScriptTimeZone() || 'America/Caracas', 'dd/MM/yyyy') : ''; }
function correlativo_(prefijo, sede) { return prefijo + '-' + sede + '-' + ('000000' + siguiente_(prefijo + '_' + sede)).slice(-6); }
function visibleSede_(ses, sede) { return ses.verOtras || tieneSede_(ses, sede); }

/** Lee ARTICULOS una vez y devuelve {codigo: objeto con _fila} de los códigos pedidos. */
function articulosDe_(codigos) {
  const sh = hoja_('ARTICULOS');
  const h = encabezados_(sh);
  const iC = h.indexOf('CODIGO');
  const buscados = {};
  codigos.forEach(function (c) { buscados[c] = true; });
  const res = {};
  if (sh.getLastRow() < 2) return res;
  sh.getRange(2, 1, sh.getLastRow() - 1, h.length).getValues().forEach(function (r, i) {
    const c = txt_(r[iC]);
    if (buscados[c] && !res[c]) { const o = { _fila: i + 2 }; h.forEach(function (k, j) { o[k] = r[j]; }); res[c] = o; }
  });
  return res;
}

/** Convierte pagos del formulario a filas en $: [{metodo, monto, referencia}]. */
function normalizarPagos_(pagos, tasa) {
  const metodos = {};
  metodosPago_().forEach(function (m) { metodos[m.codigo] = m; });
  return (pagos || []).filter(function (p) { return num_(p.monto) > 0; }).map(function (p) {
    const m = metodos[txt_(p.metodo)];
    if (!m) throw new Error('Método de pago no válido: ' + p.metodo);
    const monto = redondear_(num_(p.monto));
    const usd = m.moneda === 'BS' ? redondear_(monto / tasa) : monto;
    return { metodo: m.codigo, moneda: m.moneda, monto: monto, tasa: tasa, usd: usd, referencia: txt_(p.referencia) };
  });
}

function filasPago_(lista, nota, tipo, ses) {
  const base = siguiente_('PAGO') - 1;
  PropertiesService.getScriptProperties().setProperty('SEQ_PAGO', String(base + lista.length));
  const ahora = new Date();
  return lista.map(function (p, i) {
    return {
      ID: base + i + 1, FECHA: ahora, NOTA_ID: nota.ID, NUMERO: nota.NUMERO, SEDE: nota.SEDE, TIPO: tipo, METODO: p.metodo,
      MONEDA: p.moneda, MONTO: p.monto, TASA: p.tasa, MONTO_USD: p.usd, REFERENCIA: p.referencia, ESTADO: 'ACTIVO', USUARIO: ses.usuario,
    };
  });
}

/* ───────────── Clientes ───────────── */

function clienteObj_(c, saldos) {
  const s = (saldos && saldos[String(c.ID)]) || { saldo: 0, vencido: 0, notas: 0 };
  return {
    id: num_(c.ID), tipoDoc: txt_(c.TIPO_DOC) || 'V', documento: txt_(c.DOCUMENTO), nombre: txt_(c.NOMBRE), telefono: txt_(c.TELEFONO),
    direccion: txt_(c.DIRECCION), contribuyente: txt_(c.CONTRIBUYENTE) || 'NATURAL', limite: num_(c.LIMITE_CREDITO),
    dias: num_(c.DIAS_CREDITO), activo: c.ACTIVO === '' || bool_(c.ACTIVO), observacion: txt_(c.OBSERVACION),
    saldo: redondear_(s.saldo), vencido: redondear_(s.vencido), notasPendientes: s.notas,
    disponible: redondear_(Math.max(0, num_(c.LIMITE_CREDITO) - s.saldo)),
  };
}

/** Saldos por cliente: {id: {saldo, vencido, notas}} a partir de las notas con saldo. */
function saldosClientes_() {
  const hoy = new Date(), r = {};
  objetos_('NOTAS').forEach(function (n) {
    if (n.ESTADO === 'ANULADA') return;
    const s = num_(n.SALDO_USD);
    if (s <= 0.004) return;
    const k = String(n.CLIENTE_ID);
    r[k] = r[k] || { saldo: 0, vencido: 0, notas: 0 };
    r[k].saldo += s; r[k].notas++;
    const v = fecha_(n.VENCE);
    if (v && v < hoy) r[k].vencido += s;
  });
  return r;
}

function limpiarDoc_(d) { return txt_(d).toUpperCase().replace(/[^0-9A-Z]/g, ''); }

function buscarClienteFila_(tipoDoc, documento) {
  const doc = limpiarDoc_(documento);
  if (!doc) return null;
  return objetos_('CLIENTES').find(function (c) { return limpiarDoc_(c.DOCUMENTO) === doc && (txt_(c.TIPO_DOC) || 'V') === (tipoDoc || 'V'); }) || null;
}

function buscarCliente(token, tipoDoc, documento) {
  sesion_(token);
  const c = buscarClienteFila_(txt_(tipoDoc), documento);
  return c ? clienteObj_(c, saldosClientes_()) : null;
}

function listarClientes(token, q) {
  const ses = sesion_(token);
  if (!puede_(ses, 'clientes') && !puede_(ses, 'cxc') && !puede_(ses, 'venta_crear')) exigir_(ses, 'clientes');
  const t = String(q || '').toLowerCase().split('*').map(function (s) { return s.trim(); }).filter(String);
  const saldos = saldosClientes_();
  return objetos_('CLIENTES').map(function (c) { return clienteObj_(c, saldos); })
    .filter(function (c) {
      const texto = (c.tipoDoc + '-' + c.documento + ' ' + c.nombre + ' ' + c.telefono).toLowerCase();
      return t.every(function (x) { return texto.indexOf(x) >= 0; });
    })
    .sort(function (a, b) { return b.saldo - a.saldo || a.nombre.localeCompare(b.nombre); })
    .slice(0, 300);
}

/** Crea o actualiza un cliente. El límite y los días de crédito solo los cambia quien tiene credito_limite. */
function guardarCliente(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'clientes');
  return conLock_(function () { return guardarClienteInterno_(ses, d, true); });
}

function guardarClienteInterno_(ses, d, editar) {
  const tipoDoc = txt_(d.tipoDoc).toUpperCase() || 'V';
  if (TIPOS_DOC.indexOf(tipoDoc) < 0) throw new Error('Tipo de documento no válido.');
  const documento = limpiarDoc_(d.documento);
  if (documento.length < 5) throw new Error('El número de cédula o RIF no es válido.');
  const nombre = txt_(d.nombre).toUpperCase();
  if (nombre.length < 3) throw new Error('Escribe el nombre o la razón social del cliente.');
  const contrib = CONTRIBUYENTES.indexOf(txt_(d.contribuyente)) >= 0 ? txt_(d.contribuyente) : 'NATURAL';
  const actual = buscarClienteFila_(tipoDoc, documento);
  const credito = puede_(ses, 'credito_limite');
  if (!actual) {
    const nuevo = {
      ID: siguiente_('CLIENTE'), TIPO_DOC: tipoDoc, DOCUMENTO: documento, NOMBRE: nombre, TELEFONO: txt_(d.telefono),
      DIRECCION: txt_(d.direccion), CONTRIBUYENTE: contrib, LIMITE_CREDITO: credito ? Math.max(0, num_(d.limite)) : 0,
      DIAS_CREDITO: credito ? Math.max(0, num_(d.dias)) : 0, ACTIVO: true, CREADO: new Date(), CREADO_POR: ses.usuario,
      OBSERVACION: txt_(d.observacion),
    };
    agregar_('CLIENTES', [nuevo]);
    auditar_(ses, 'CLIENTES', 'CREAR', tipoDoc + '-' + documento, nuevo);
    return clienteObj_(nuevo, saldosClientes_());
  }
  if (!editar) return clienteObj_(actual, saldosClientes_());
  const cambios = { NOMBRE: nombre, TELEFONO: txt_(d.telefono), CONTRIBUYENTE: contrib };
  if (d.direccion !== undefined) cambios.DIRECCION = txt_(d.direccion);
  if (d.observacion !== undefined) cambios.OBSERVACION = txt_(d.observacion);
  if (credito && d.limite !== undefined) cambios.LIMITE_CREDITO = Math.max(0, num_(d.limite));
  if (credito && d.dias !== undefined) cambios.DIAS_CREDITO = Math.max(0, num_(d.dias));
  if (d.activo !== undefined && credito) cambios.ACTIVO = !!d.activo;
  const antes = {};
  Object.keys(cambios).forEach(function (k) { if (String(actual[k]) !== String(cambios[k])) antes[k] = actual[k]; else delete cambios[k]; });
  if (Object.keys(cambios).length) {
    actualizarFila_('CLIENTES', actual._fila, cambios);
    auditar_(ses, 'CLIENTES', 'EDITAR', tipoDoc + '-' + documento, { antes: antes, despues: cambios });
    Object.keys(cambios).forEach(function (k) { actual[k] = cambios[k]; });
  }
  return clienteObj_(actual, saldosClientes_());
}

/* ───────────── Notas de entrega ───────────── */

/**
 * datos: {sede, cliente:{tipoDoc, documento, nombre, telefono, contribuyente} | null, vehiculo, observacion,
 *         items:[{codigo, cantidad, descuento}], descuento (% de la nota), pagos:[{metodo, monto, referencia}]}
 */
function crearNota(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_crear');
  const sede = txt_(datos.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const tasa = num_(tasaActual_().usada);
  if (!(tasa > 0)) throw new Error('No hay tasa del día cargada. Actualízala antes de vender.');
  const max = num_(config_('DESCUENTO_MAX_PCT', '10'));
  const libre = puede_(ses, 'descuento_libre');
  const items = [];
  (datos.items || []).forEach(function (i) {
    const c = txt_(i.codigo), q = Math.floor(num_(i.cantidad)), d = num_(i.descuento);
    if (!c || q <= 0) return;
    if (d < 0 || d > 100) throw new Error('Descuento inválido en ' + c + '.');
    if (!libre && d > max) throw new Error('El descuento de ' + c + ' (' + d + '%) supera el máximo permitido (' + max + '%).');
    const ya = items.find(function (x) { return x.codigo === c && x.descuento === d; });
    if (ya) ya.cantidad += q; else items.push({ codigo: c, cantidad: q, descuento: d });
  });
  if (!items.length) throw new Error('La nota no tiene artículos.');
  const dg = num_(datos.descuento);
  if (dg < 0 || dg > 100) throw new Error('Descuento de la nota inválido.');
  if (!libre && dg > max) throw new Error('El descuento de la nota (' + dg + '%) supera el máximo permitido (' + max + '%).');

  return conLock_(function () {
    const arts = articulosDe_(items.map(function (i) { return i.codigo; }));
    let subtotal = 0, neto = 0, costo = 0;
    const det = items.map(function (i) {
      const a = arts[i.codigo];
      if (!a) throw new Error('No existe el artículo ' + i.codigo + '.');
      if (a.ACTIVO === false || String(a.ACTIVO).toUpperCase() === 'FALSE') throw new Error('El artículo ' + i.codigo + ' está inactivo.');
      const precio = redondear_(num_(a.PRECIO));
      if (!(precio > 0)) throw new Error('El artículo ' + i.codigo + ' no tiene precio de venta.');
      const total = redondear_(i.cantidad * precio * (1 - i.descuento / 100));
      subtotal += i.cantidad * precio; neto += total; costo += i.cantidad * num_(a.COSTO_ACT);
      return { CODIGO: i.codigo, ARTICULO: txt_(a.ARTICULO), PROVEEDOR: txt_(a.PROVEEDOR), CANTIDAD: i.cantidad, PRECIO: precio,
               DESCUENTO_PCT: i.descuento, TOTAL: total, COSTO: num_(a.COSTO_ACT) };
    });
    subtotal = redondear_(subtotal);
    const total = redondear_(neto * (1 - dg / 100));
    const pagos = normalizarPagos_(datos.pagos, tasa);
    const pagado = redondear_(pagos.reduce(function (s, p) { return s + p.usd; }, 0));
    const saldo = redondear_(Math.max(0, total - pagado));
    const vuelto = redondear_(Math.max(0, pagado - total));

    // Cliente: se crea o se actualiza con los datos del paso «Cliente».
    let cli = null;
    if (datos.cliente && txt_(datos.cliente.documento)) cli = guardarClienteInterno_(ses, datos.cliente, puede_(ses, 'clientes'));
    let vence = '';
    if (saldo > 0.009) {
      if (!cli) throw new Error('Para dejar saldo pendiente (crédito) identifica al cliente.');
      if (!(cli.limite > 0)) throw new Error('El cliente ' + cli.nombre + ' no tiene crédito aprobado. Falta cobrar $ ' + saldo.toFixed(2) + '.');
      if (cli.saldo + saldo > cli.limite + 0.009) {
        throw new Error('Supera el límite de crédito de ' + cli.nombre + ': límite $ ' + cli.limite.toFixed(2) + ', debe $ ' + cli.saldo.toFixed(2) +
          ', disponible $ ' + Math.max(0, cli.limite - cli.saldo).toFixed(2) + '.');
      }
      if (cli.vencido > 0.009 && !libre) throw new Error(cli.nombre + ' tiene $ ' + cli.vencido.toFixed(2) + ' vencidos. Debe ponerse al día antes de comprar a crédito.');
      vence = sumarDias_(new Date(), cli.dias || num_(config_('DIAS_CREDITO', '15')));
    }

    const id = siguiente_('NOTA');
    const numero = correlativo_('NE', sede);
    const nota = {
      ID: id, NUMERO: numero, SEDE: sede, FECHA: new Date(), CLIENTE_ID: cli ? cli.id : '', CLIENTE_DOC: cli ? cli.tipoDoc + '-' + cli.documento : '',
      CLIENTE_NOMBRE: cli ? cli.nombre : 'CONSUMIDOR FINAL', VEHICULO: txt_(datos.vehiculo).toUpperCase(), SUBTOTAL_USD: subtotal, DESCUENTO_PCT: dg,
      DESCUENTO_USD: redondear_(subtotal - total), TOTAL_USD: total, TASA: tasa, TOTAL_BS: redondear_(total * tasa), PAGADO_USD: redondear_(pagado - vuelto),
      VUELTO_USD: vuelto, SALDO_USD: saldo, CONDICION: saldo > 0.009 ? 'CREDITO' : 'CONTADO', VENCE: vence, ESTADO: saldo > 0.009 ? 'PENDIENTE' : 'PAGADA',
      FACTURA: '', VENDEDOR: ses.usuario, OBSERVACION: txt_(datos.observacion), COSTO_TOTAL: redondear_(costo), TRAZA: 'ORIGINAL',
    };
    moverStock_(det.map(function (d) {
      return { codigo: d.CODIGO, sede: sede, cantidad: -d.CANTIDAD, tipo: 'VENTA', documento: numero, costo: d.COSTO, obs: nota.CLIENTE_NOMBRE };
    }), ses);
    agregar_('NOTAS', [nota]);
    agregar_('NOTAS_DET', det.map(function (d) { d.NOTA_ID = id; return d; }));
    if (pagos.length) agregar_('PAGOS', filasPago_(pagos, nota, 'VENTA', ses));
    auditar_(ses, 'VENTAS', 'CREAR_NOTA', numero, { total: total, pagado: pagado, saldo: saldo, cliente: nota.CLIENTE_DOC });
    return { id: id, numero: numero, total: total, vuelto: vuelto, saldo: saldo };
  });
}

function notaResumen_(n, nItems) {
  return {
    id: num_(n.ID), numero: txt_(n.NUMERO), sede: txt_(n.SEDE), fecha: fechaTxt_(n.FECHA), clienteId: n.CLIENTE_ID, clienteDoc: txt_(n.CLIENTE_DOC),
    cliente: txt_(n.CLIENTE_NOMBRE), vehiculo: txt_(n.VEHICULO), total: num_(n.TOTAL_USD), totalBs: num_(n.TOTAL_BS), tasa: num_(n.TASA),
    pagado: num_(n.PAGADO_USD), saldo: num_(n.SALDO_USD), condicion: txt_(n.CONDICION), vence: diaTxt_(n.VENCE), estado: txt_(n.ESTADO),
    vencida: n.ESTADO === 'PENDIENTE' && fecha_(n.VENCE) && fecha_(n.VENCE) < new Date(),
    factura: txt_(n.FACTURA), vendedor: txt_(n.VENDEDOR), traza: txt_(n.TRAZA) || 'ORIGINAL', modificadoPor: txt_(n.MODIFICADO_POR),
    items: nItems || 0,
  };
}

/** filtro: {sede, numero, documento, desde (yyyy-mm-dd), hasta, estado, cliente} */
function listarNotas(token, filtro) {
  const ses = sesion_(token);
  if (!puede_(ses, 'venta_ver')) exigir_(ses, 'cxc');
  filtro = filtro || {};
  const desde = filtro.desde ? new Date(filtro.desde + 'T00:00:00') : null;
  const hasta = filtro.hasta ? new Date(filtro.hasta + 'T23:59:59') : null;
  const num = txt_(filtro.numero).toUpperCase(), doc = limpiarDoc_(filtro.documento), q = txt_(filtro.cliente).toLowerCase();
  const cuenta = {};
  objetos_('NOTAS_DET').forEach(function (d) { cuenta[d.NOTA_ID] = (cuenta[d.NOTA_ID] || 0) + num_(d.CANTIDAD); });
  return objetos_('NOTAS').filter(function (n) {
    if (!visibleSede_(ses, txt_(n.SEDE))) return false;
    if (filtro.sede && n.SEDE !== filtro.sede) return false;
    if (filtro.estado && n.ESTADO !== filtro.estado) return false;
    if (num && txt_(n.NUMERO).toUpperCase().indexOf(num) < 0) return false;
    if (doc && limpiarDoc_(n.CLIENTE_DOC).indexOf(doc) < 0) return false;
    if (q && txt_(n.CLIENTE_NOMBRE).toLowerCase().indexOf(q) < 0) return false;
    const f = fecha_(n.FECHA);
    if (desde && f < desde) return false;
    if (hasta && f > hasta) return false;
    return true;
  }).sort(function (a, b) { return num_(b.ID) - num_(a.ID); }).slice(0, 300)
    .map(function (n) { return notaResumen_(n, cuenta[n.ID]); });
}

function getNota(token, id) {
  const ses = sesion_(token);
  if (!puede_(ses, 'venta_ver') && !puede_(ses, 'venta_crear')) exigir_(ses, 'cxc');
  const n = objetos_('NOTAS').find(function (x) { return String(x.ID) === String(id); });
  if (!n) throw new Error('No existe la nota ' + id + '.');
  if (!visibleSede_(ses, txt_(n.SEDE))) throw new Error('No tienes acceso a las notas de ' + n.SEDE + '.');
  const r = notaResumen_(n);
  const costos = puede_(ses, 'ver_costos');
  r.subtotal = num_(n.SUBTOTAL_USD); r.descuentoPct = num_(n.DESCUENTO_PCT); r.descuento = num_(n.DESCUENTO_USD); r.vuelto = num_(n.VUELTO_USD);
  r.observacion = txt_(n.OBSERVACION); r.fechaMod = fechaTxt_(n.FECHA_MOD); r.motivoAnulacion = txt_(n.MOTIVO_ANULACION);
  r.costo = costos ? num_(n.COSTO_TOTAL) : null;
  r.items = objetos_('NOTAS_DET').filter(function (d) { return String(d.NOTA_ID) === String(id); }).map(function (d) {
    return { codigo: txt_(d.CODIGO), articulo: txt_(d.ARTICULO), proveedor: txt_(d.PROVEEDOR), cantidad: num_(d.CANTIDAD), precio: num_(d.PRECIO),
             descuento: num_(d.DESCUENTO_PCT), total: num_(d.TOTAL), costo: costos ? num_(d.COSTO) : null };
  });
  const nombres = {}; metodosPago_().forEach(function (m) { nombres[m.codigo] = m.nombre; });
  r.pagos = objetos_('PAGOS').filter(function (p) { return String(p.NOTA_ID) === String(id); }).map(function (p) {
    return { id: num_(p.ID), fecha: fechaTxt_(p.FECHA), tipo: txt_(p.TIPO), metodo: txt_(p.METODO), metodoNombre: nombres[p.METODO] || txt_(p.METODO),
             moneda: txt_(p.MONEDA), monto: num_(p.MONTO), tasa: num_(p.TASA), usd: num_(p.MONTO_USD), referencia: txt_(p.REFERENCIA),
             estado: txt_(p.ESTADO), usuario: txt_(p.USUARIO) };
  });
  const c = n.CLIENTE_ID ? objetos_('CLIENTES').find(function (x) { return String(x.ID) === String(n.CLIENTE_ID); }) : null;
  r.clienteDatos = c ? clienteObj_(c) : null;
  const s = sedes_().find(function (x) { return x.codigo === r.sede; }) || {};
  r.sedeNombre = s.nombre || ''; r.sedeRazon = s.razon || ''; r.sedeRif = s.rif || '';
  r.empresa = config_('EMPRESA_NOMBRE', 'Repuestos Chinos'); r.pie = config_('NOTA_PIE', '');
  return r;
}

/** Recalcula pagado/saldo/estado de una nota a partir de sus pagos activos. */
function recalcularNota_(n) {
  const pagos = objetos_('PAGOS').filter(function (p) { return String(p.NOTA_ID) === String(n.ID) && p.ESTADO !== 'ANULADO'; });
  const pagado = redondear_(pagos.reduce(function (s, p) { return s + num_(p.MONTO_USD); }, 0));
  const total = num_(n.TOTAL_USD);
  const saldo = redondear_(Math.max(0, total - pagado));
  return { PAGADO_USD: redondear_(Math.min(pagado, total)), VUELTO_USD: redondear_(Math.max(0, pagado - total)), SALDO_USD: saldo,
           ESTADO: saldo > 0.009 ? 'PENDIENTE' : 'PAGADA' };
}

/**
 * Modifica una nota sin tocar sus artículos (para eso se anula y se rehace).
 * cambios: {factura, cliente:{...}, pagos:[...] (reemplaza los pagos de la venta), motivo}
 */
function modificarNota(token, id, cambios) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_modificar');
  cambios = cambios || {};
  if (txt_(cambios.motivo).length < 5) throw new Error('Indica el motivo de la modificación.');
  return conLock_(function () {
    const n = objetos_('NOTAS').find(function (x) { return String(x.ID) === String(id); });
    if (!n) throw new Error('No existe la nota ' + id + '.');
    if (n.ESTADO === 'ANULADA') throw new Error('La nota ' + n.NUMERO + ' está anulada.');
    exigirSede_(ses, txt_(n.SEDE));
    ses.sede = txt_(n.SEDE);
    const upd = {}, antes = {};
    if (cambios.factura !== undefined && txt_(cambios.factura) !== txt_(n.FACTURA)) { antes.FACTURA = n.FACTURA; upd.FACTURA = txt_(cambios.factura); }
    if (cambios.cliente && txt_(cambios.cliente.documento)) {
      const cli = guardarClienteInterno_(ses, cambios.cliente, puede_(ses, 'clientes'));
      if (String(cli.id) !== String(n.CLIENTE_ID)) {
        antes.CLIENTE = n.CLIENTE_DOC + ' ' + n.CLIENTE_NOMBRE;
        upd.CLIENTE_ID = cli.id; upd.CLIENTE_DOC = cli.tipoDoc + '-' + cli.documento; upd.CLIENTE_NOMBRE = cli.nombre;
      }
    }
    if (cambios.pagos) {
      const tasa = num_(n.TASA);
      const nuevos = normalizarPagos_(cambios.pagos, tasa);
      const sh = hoja_('PAGOS'), h = encabezados_(sh), colE = h.indexOf('ESTADO') + 1;
      const viejos = objetos_('PAGOS').filter(function (p) { return String(p.NOTA_ID) === String(id) && p.TIPO === 'VENTA' && p.ESTADO !== 'ANULADO'; });
      antes.PAGOS = viejos.map(function (p) { return p.METODO + ' ' + p.MONTO; }).join(', ');
      viejos.forEach(function (p) { sh.getRange(p._fila, colE).setValue('ANULADO'); });
      if (nuevos.length) agregar_('PAGOS', filasPago_(nuevos, n, 'VENTA', ses));
      upd.PAGOS = nuevos.map(function (p) { return p.metodo + ' ' + p.monto; }).join(', ');
      const r = recalcularNota_(n);
      if (r.SALDO_USD > 0.009) {
        const cliId = upd.CLIENTE_ID || n.CLIENTE_ID;
        const c = cliId ? objetos_('CLIENTES').find(function (x) { return String(x.ID) === String(cliId); }) : null;
        const saldos = saldosClientes_();
        const previo = num_(n.SALDO_USD);
        const cli = c ? clienteObj_(c, saldos) : null;
        if (!cli || !(cli.limite > 0)) throw new Error('Los pagos no cubren el total y el cliente no tiene crédito aprobado.');
        if (cli.saldo - previo + r.SALDO_USD > cli.limite + 0.009) throw new Error('Con estos pagos se supera el límite de crédito del cliente.');
        if (!fecha_(n.VENCE)) r.VENCE = sumarDias_(fecha_(n.FECHA), cli.dias || num_(config_('DIAS_CREDITO', '15')));
        r.CONDICION = 'CREDITO';
      }
      Object.keys(r).forEach(function (k) { upd[k] = r[k]; });
    }
    const pagosTxt = upd.PAGOS; delete upd.PAGOS;
    if (!Object.keys(upd).length && !pagosTxt) return { numero: n.NUMERO, sinCambios: true };
    upd.TRAZA = 'MODIFICADO'; upd.MODIFICADO_POR = ses.usuario; upd.FECHA_MOD = new Date();
    actualizarFila_('NOTAS', n._fila, upd);
    auditar_(ses, 'VENTAS', 'MODIFICAR_NOTA', n.NUMERO, { motivo: txt_(cambios.motivo), antes: antes, despues: Object.assign({ PAGOS: pagosTxt }, upd) });
    return { numero: n.NUMERO };
  });
}

/** Registra un abono a una nota con saldo (cuentas por cobrar). */
function abonarNota(token, id, pagos) {
  const ses = sesion_(token);
  exigir_(ses, 'cxc');
  return conLock_(function () {
    const n = objetos_('NOTAS').find(function (x) { return String(x.ID) === String(id); });
    if (!n) throw new Error('No existe la nota ' + id + '.');
    if (n.ESTADO !== 'PENDIENTE') throw new Error('La nota ' + n.NUMERO + ' no tiene saldo pendiente.');
    exigirSede_(ses, txt_(n.SEDE));
    ses.sede = txt_(n.SEDE);
    const tasa = num_(tasaActual_().usada) || num_(n.TASA);
    const lista = normalizarPagos_(pagos, tasa);
    if (!lista.length) throw new Error('Indica el monto del abono.');
    const monto = redondear_(lista.reduce(function (s, p) { return s + p.usd; }, 0));
    if (monto > num_(n.SALDO_USD) + 0.009) throw new Error('El abono ($ ' + monto.toFixed(2) + ') supera el saldo ($ ' + num_(n.SALDO_USD).toFixed(2) + ').');
    agregar_('PAGOS', filasPago_(lista, n, 'ABONO', ses));
    const r = recalcularNota_(n);
    actualizarFila_('NOTAS', n._fila, r);
    auditar_(ses, 'CXC', 'ABONO', n.NUMERO, { monto: monto, saldo: r.SALDO_USD });
    return { numero: n.NUMERO, abono: monto, saldo: r.SALDO_USD };
  });
}

/** Anula una nota: devuelve la mercancía a la tienda y anula sus pagos. */
function anularNota(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_anular');
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const n = objetos_('NOTAS').find(function (x) { return String(x.ID) === String(id); });
    if (!n) throw new Error('No existe la nota ' + id + '.');
    if (n.ESTADO === 'ANULADA') throw new Error('La nota ' + n.NUMERO + ' ya está anulada.');
    const sede = txt_(n.SEDE);
    exigirSede_(ses, sede);
    ses.sede = sede;
    const det = objetos_('NOTAS_DET').filter(function (d) { return String(d.NOTA_ID) === String(id); });
    moverStock_(det.map(function (d) {
      return { codigo: txt_(d.CODIGO), sede: sede, cantidad: num_(d.CANTIDAD), tipo: 'VENTA_ANULADA', documento: n.NUMERO, costo: num_(d.COSTO), obs: txt_(motivo) };
    }), ses);
    const sh = hoja_('PAGOS'), colE = encabezados_(sh).indexOf('ESTADO') + 1;
    objetos_('PAGOS').filter(function (p) { return String(p.NOTA_ID) === String(id) && p.ESTADO !== 'ANULADO'; })
      .forEach(function (p) { sh.getRange(p._fila, colE).setValue('ANULADO'); });
    actualizarFila_('NOTAS', n._fila, { ESTADO: 'ANULADA', SALDO_USD: 0, MOTIVO_ANULACION: txt_(motivo), TRAZA: 'MODIFICADO', MODIFICADO_POR: ses.usuario, FECHA_MOD: new Date() });
    auditar_(ses, 'VENTAS', 'ANULAR_NOTA', n.NUMERO, { motivo: txt_(motivo), total: num_(n.TOTAL_USD) });
    return { numero: n.NUMERO };
  });
}

/** Cuentas por cobrar agrupadas por cliente (solo notas con saldo de tiendas visibles). */
function listarCxc(token, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'cxc');
  const notas = listarNotas(token, { estado: 'PENDIENTE', sede: sede || '' });
  const clientes = {};
  objetos_('CLIENTES').forEach(function (c) { clientes[String(c.ID)] = c; });
  const saldos = saldosClientes_();
  const grupos = {};
  notas.forEach(function (n) {
    const k = String(n.clienteId);
    if (!grupos[k]) grupos[k] = { cliente: clientes[k] ? clienteObj_(clientes[k], saldos) : { nombre: n.cliente, documento: n.clienteDoc }, notas: [], saldo: 0, vencido: 0 };
    grupos[k].notas.push(n); grupos[k].saldo += n.saldo;
    if (n.vencida) grupos[k].vencido += n.saldo;
  });
  return Object.keys(grupos).map(function (k) { const g = grupos[k]; g.saldo = redondear_(g.saldo); g.vencido = redondear_(g.vencido); return g; })
    .sort(function (a, b) { return b.vencido - a.vencido || b.saldo - a.saldo; });
}
