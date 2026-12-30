/**
 * ERP Repuestos Chinos v2 — Ventas (Fase 2): clientes, notas de entrega, presupuestos, pedidos en espera,
 * cobro con precio proporcional, descuentos con autorización, crédito, abonos y saldo a favor.
 *
 * Versión 3: un solo precio por nota, que se elige al cobrar (casilla "Precio en divisas").
 *   P1: toda la nota a Precio 1; los pagos en Bs se convierten a la tasa implícita.
 *   P2: toda la nota a Precio 2 (= Precio 1 × implícita ÷ BCV); los pagos en Bs se convierten a la tasa BCV.
 * Lo que no se paga queda como deuda en $ al precio elegido (venta a crédito).
 * Las notas anteriores (sin TIPO_PRECIO) conservan su cálculo proporcional.
 */

const TIPOS_DOC = ['V', 'E', 'J', 'G', 'P'];
const CONTRIBUYENTES = ['NATURAL', 'ESPECIAL', 'EMPRESA'];
const TIPOS_NOTA = { VENTA: 'NE', ESPERA: 'PE', PRESUPUESTO: 'PR' };
const TOL_COBRO = 0.005;

/* ───────────── Métodos de pago ───────────── */

function metodosPago_() {
  const c = CacheService.getScriptCache();
  const r = c.get('METODOS');
  if (r) return JSON.parse(r);
  const l = Repo.filas('METODOS_PAGO').filter(function (m) { return bool_(m.ACTIVO) && txt_(m.CODIGO); }).map(function (m) {
    return {
      codigo: txt_(m.CODIGO), nombre: txt_(m.NOMBRE), grupo: txt_(m.GRUPO).toUpperCase() === 'BS' ? 'BS' : 'DIVISA',
      moneda: txt_(m.MONEDA).toUpperCase() === 'BS' ? 'BS' : 'USD', tipo: txt_(m.TIPO).toUpperCase(),
      pide: txt_(m.PIDE).toUpperCase().split(',').map(function (x) { return x.trim(); }).filter(String), orden: num_(m.ORDEN),
    };
  }).sort(function (a, b) { return a.orden - b.orden; });
  c.put('METODOS', JSON.stringify(l), 600);
  return l;
}

/**
 * Valida y convierte los pagos del formulario: [{metodo, monto, referencia, banco, terminal, remitente, proveedor}].
 * El monto va en la moneda del método; MONTO_USD se calcula con la tasa del día.
 */
/** E17: pago móvil y transferencia indican el banco (cuenta de la empresa) que recibe, entre las que reciben ese método en la zona de la tienda.
 *  Si hay una sola cuenta se toma sola; si no hay ninguna configurada, no se pide. Queda en PAGOS.CUENTA con el nombre de la cuenta. */
function validarBancoRecibe_(pagos, sede) {
  const zona = zonaDeSede_(sede);
  pagos.forEach(function (p) {
    if (p.tipo !== 'PAGO_MOVIL' && p.tipo !== 'TRANSFERENCIA') return;
    const cs = cuentasBanco_().filter(function (c) { return c.activa && c.recibe.indexOf(p.tipo) >= 0 && (!c.zona || c.zona === zona) && c.moneda === p.moneda; });
    if (!cs.length) return;
    if (!p.cuenta && cs.length === 1) { p.cuenta = cs[0].nombre; return; }
    if (!p.cuenta) throw new Error('Pago con ' + p.nombre + ': indica el banco que recibe.');
    const c = cs.find(function (k) { return k.nombre === p.cuenta; });
    if (!c) throw new Error('Pago con ' + p.nombre + ': ' + p.cuenta + ' no es una cuenta que recibe ' + p.nombre.toLowerCase() + ' en ' + sede + '.');
  });
}

function normalizarPagos_(pagos, tasa, permitirRetencion) {
  const mapa = {};
  metodosPago_().forEach(function (m) { mapa[m.codigo] = m; });
  const campos = { REFERENCIA: 'referencia', BANCO: 'banco', TERMINAL: 'terminal', REMITENTE: 'remitente', PROVEEDOR: 'proveedor', CUENTA: 'cuenta' };
  const nombres = { REFERENCIA: 'la referencia', BANCO: 'el banco', TERMINAL: 'el terminal del punto de venta', REMITENTE: 'el nombre de quien envía',
    PROVEEDOR: 'el proveedor que recibe', CUENTA: 'a qué Zelle fue enviado' };
  return (pagos || []).filter(function (p) { return num_(p.monto) > 0; }).map(function (p) {
    const m = mapa[txt_(p.metodo)];
    if (!m) throw new Error('Método de pago no válido: ' + p.metodo + '.');
    if (m.tipo === 'RETENCION' && !permitirRetencion) throw new Error('La retención de IVA solo se registra al cobrar la venta.');
    const retEntregada = m.tipo === 'RETENCION' && txt_(p.retEstado) === 'ENTREGADA' ? datosComprobante_(p.comprobante, p.fechaComprobante) : null;
    const monto = redondear_(num_(p.monto));
    if (m.moneda === 'BS' && !(tasa > 0)) throw new Error('No hay tasa del día cargada para cobrar en bolívares.');
    const o = { metodo: m.codigo, nombre: m.nombre, grupo: m.grupo, moneda: m.moneda, tipo: m.tipo, monto: monto, tasa: tasa,
      usd: m.moneda === 'BS' ? monto / tasa : monto };
    if (retEntregada) o.retEntregada = retEntregada;
    Object.keys(campos).forEach(function (k) { o[campos[k]] = txt_(p[campos[k]]); });
    if (m.tipo === 'SIN_NOTIFICAR') return lineaPagoSN_(o, p, m);
    m.pide.forEach(function (k) { if (campos[k] && !o[campos[k]]) throw new Error('Pago con ' + m.nombre + ': falta ' + nombres[k] + '.'); });
    if (o.remitente) o.remitente = o.remitente.toUpperCase();
    if (m.tipo === 'ZELLE_PROVEEDOR') {
      const pr = proveedor_(o.proveedor);
      if (!pr) throw new Error('El proveedor ' + o.proveedor + ' no está registrado.');
      o.proveedor = pr.nombre;
    }
    return o;
  });
}

/**
 * Precio proporcional. T1/T2: totales a Precio 1 y 2; C1/C2: costos; pagos normalizados.
 * Devuelve la fracción pagada en divisas, el total real de la venta, lo que falta (deuda a Precio 2) y el excedente.
 */
function calcularCobro_(T1, T2, C1, C2, pagos) {
  let D = 0, B = 0;
  (pagos || []).forEach(function (p) { if (p.grupo === 'BS') B += p.usd; else D += p.usd; });
  const f = T1 > 0 ? Math.min(D / T1, 1) : 1;
  const requeridoBs = (1 - f) * T2;
  let exceso = D > T1 ? (D - T1) + B : Math.max(0, B - requeridoBs);
  let saldo = D >= T1 ? 0 : Math.max(0, requeridoBs - B);
  if (saldo < TOL_COBRO) saldo = 0;
  if (exceso < TOL_COBRO) exceso = 0;
  const total = f * T1 + (1 - f) * T2;
  const costo = f * C1 + (1 - f) * C2;
  return {
    divisas: redondear_(D), bolivaresUsd: redondear_(B, 4), fraccion: redondear_(f, 6), requeridoBs: redondear_(requeridoBs, 4),
    total: redondear_(total), costo: redondear_(costo, 4), utilidad: redondear_(total - costo),
    saldo: redondear_(saldo), exceso: redondear_(exceso), pagado: redondear_(D + B - exceso),
  };
}

/** Cobro a un solo precio: T y C son el total y el costo al precio elegido. */
function cobroUnico_(T, C, pagos) {
  const pagado = redondear_((pagos || []).reduce(function (s, p) { return s + p.usd; }, 0), 4);
  let saldo = Math.max(0, T - pagado), exceso = Math.max(0, pagado - T);
  if (saldo < TOL_COBRO) saldo = 0;
  if (exceso < TOL_COBRO) exceso = 0;
  return { total: redondear_(T), costo: redondear_(C, 4), utilidad: redondear_(T - C), saldo: redondear_(saldo), exceso: redondear_(exceso), pagado: redondear_(pagado - exceso) };
}

/** Un supervisor autoriza en el momento bajar precios en la siguiente nota del vendedor (código de un uso, 10 min). */
function autorizarPrecio(token, usuario, clave) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_crear');
  usuario = txt_(usuario).toLowerCase();
  const u = usuarioFila_(usuario);
  if (!u || !bool_(u.ACTIVO) || u.CLAVE_HASH !== hashClave_(usuario, clave)) {
    auditar_(ses, 'VENTAS', 'AUTORIZACION_FALLIDA', usuario, { precio: true });
    throw new Error('Usuario o clave del supervisor incorrectos.');
  }
  const permisos = permisosRoles_(u.ROL);
  if (permisos.indexOf('*') < 0 && permisos.indexOf('descuento_autorizar') < 0) throw new Error(txt_(u.NOMBRE) + ' no puede autorizar cambios de precio.');
  const ticket = Utilities.getUuid();
  CacheService.getScriptCache().put('autp_' + ticket, JSON.stringify({ usuario: txt_(u.USUARIO).toUpperCase(), nombre: txt_(u.NOMBRE), para: ses.usuario }), 600);
  auditar_(ses, 'VENTAS', 'AUTORIZA_PRECIO', usuario, { vendedor: ses.usuario });
  return { ticket: ticket, nombre: txt_(u.NOMBRE) };
}

/**
 * Revisa un precio escrito a mano en el pedido: si con el descuento queda por debajo del costo
 * (Costo 1 a Precio 1, o Costo 2 al Precio 2 que resulta con la tasa implícita). No revela el costo.
 */
function revisarPrecio(token, itemId, precio1, descPct) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_crear');
  const it = itemsPorId_([num_(itemId)])[String(num_(itemId))];
  if (!it) throw new Error('No existe el ítem ' + itemId + '.');
  const f = 1 - Math.min(100, Math.max(0, num_(descPct))) / 100, p1 = num_(precio1), p2 = precio2_(p1, it, tasasVenta_());
  const r = { precio2: p2, bajoCosto: p1 * f < num_(it.COSTO_1) - 0.005 || p2 * f < num_(it.COSTO_2) - 0.005 };
  if (puede_(ses, 'ver_costos')) { r.costo1 = num_(it.COSTO_1); r.costo2 = num_(it.COSTO_2); }
  return r;
}

/** Tasa a la que se cobran los Bs de una nota existente (abonos, diferencias de cambios). */
function tasaNota_(n, t) {
  return txt_(n.TIPO_PRECIO) === 'P1' ? tasaCobro_('P1', t) : (t || tasasVenta_()).bcv;
}

/* ───────────── Clientes ───────────── */

/** Minúsculas y sin acentos, para buscar "maria" y encontrar "MARÍA". */
function normBusqueda_(s) { return txt_(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

function limpiarDoc_(d) { return txt_(d).toUpperCase().replace(/[^0-9A-Z]/g, ''); }

/**
 * Número base de la persona para no repetir clientes: el RIF de una persona natural es su cédula
 * (rellenada a 8 dígitos) más un dígito verificador. V-12345678 y V-12345678-9 son la misma persona.
 */
function docBase_(tipoDoc, documento) {
  let n = limpiarDoc_(documento).replace(/^[VEJGP]/, '').replace(/[^0-9]/g, '');
  if (n.length === 9) n = n.slice(0, 8);
  return (txt_(tipoDoc).toUpperCase() || 'V') + n.replace(/^0+/, '');
}

/** ¿El texto buscado es un documento? "V-12345678", "j407123456", "12345678". */
function docBuscado_(q) {
  const m = /^\s*([VEJGP])?[\s.-]*([0-9][0-9.\s-]{4,})\s*$/i.exec(txt_(q));
  return m ? { tipo: (m[1] || '').toUpperCase(), base: docBase_(m[1] || 'V', m[2]).slice(1) } : null;
}

function creditoActivo_(c) {
  return c.CREDITO_ACTIVO === '' || c.CREDITO_ACTIVO === undefined ? num_(c.LIMITE_CREDITO) > 0 : bool_(c.CREDITO_ACTIVO);
}

/** Deuda por cliente a partir de las notas a crédito: {id: {deuda, vencido, notas}}. */
function deudasClientes_(notas) {
  const hoy = new Date(), r = {};
  (notas || Repo.filas('NOTAS')).forEach(function (n) {
    if (n.ESTADO !== 'CREDITO') return;
    const s = num_(n.SALDO_USD);
    if (s <= TOL_COBRO) return;
    const k = String(num_(n.CLIENTE_ID));
    r[k] = r[k] || { deuda: 0, vencido: 0, notas: 0 };
    r[k].deuda += s; r[k].notas++;
    const v = fecha_(n.VENCE);
    if (v && v < hoy) r[k].vencido += s;
  });
  return r;
}

function clienteObj_(c, deudas) {
  const d = (deudas && deudas[String(num_(c.ID))]) || { deuda: 0, vencido: 0, notas: 0 };
  const limite = num_(c.LIMITE_CREDITO), activo = creditoActivo_(c);
  return {
    id: num_(c.ID), tipoDoc: txt_(c.TIPO_DOC) || 'V', documento: txt_(c.DOCUMENTO), nombre: txt_(c.NOMBRE), telefono: txt_(c.TELEFONO),
    direccion: txt_(c.DIRECCION), contribuyente: txt_(c.CONTRIBUYENTE) || 'NATURAL', limite: limite, dias: num_(c.DIAS_CREDITO),
    saldoFavor: redondear_(num_(c.SALDO_FAVOR)), activo: c.ACTIVO === '' || bool_(c.ACTIVO), observacion: txt_(c.OBSERVACION),
    deuda: redondear_(d.deuda), vencido: redondear_(d.vencido), notasPendientes: d.notas,
    correo: txt_(c.CORREO), creditoActivo: activo, limiteAutorizado: limite,
    disponible: activo ? redondear_(Math.max(0, limite - d.deuda)) : 0,
  };
}

function clienteFila_(id) {
  const c = num_(id) ? Repo.buscar('CLIENTES', 'ID', num_(id)) : null;
  if (!c) throw new Error('El cliente no existe.');
  return c;
}

function clientePorDoc_(tipoDoc, documento) {
  const doc = limpiarDoc_(documento);
  if (!doc) return null;
  const base = docBase_(tipoDoc, doc);
  return Repo.filas('CLIENTES').find(function (c) { return !txt_(c.ELIMINADO) && docBase_(txt_(c.TIPO_DOC) || 'V', c.DOCUMENTO) === base; }) || null;
}

/** Búsqueda concatenada por nombre, cédula/RIF o teléfono: "maria*gonzalez", "v-12345", "j*4071". */
function buscarClientes(token, q, incluirInactivos) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['venta_crear', 'clientes', 'cxc']);
  const conInactivos = !!incluirInactivos && puede_(ses, 'clientes');
  const t = normBusqueda_(q).split('*').map(function (s) { return s.trim(); }).filter(String);
  const sinGuion = function (s) { return s.replace(/[^0-9a-z ]/g, ''); };
  const deudas = deudasClientes_();
  const doc = t.length === 1 ? docBuscado_(q) : null;
  return Repo.filas('CLIENTES').filter(function (c) {
    if (txt_(c.ELIMINADO)) return false;
    if (!conInactivos && c.ACTIVO !== '' && !bool_(c.ACTIVO)) return false;
    if (!t.length) return true;
    if (doc) {
      const b = docBase_(txt_(c.TIPO_DOC) || 'V', c.DOCUMENTO);
      if ((!doc.tipo || b.charAt(0) === doc.tipo) && b.slice(1).indexOf(doc.base) === 0) return true;
    }
    const texto = normBusqueda_(txt_(c.TIPO_DOC) + '-' + txt_(c.DOCUMENTO) + ' ' + txt_(c.NOMBRE) + ' ' + txt_(c.TELEFONO));
    return t.every(function (x) { return texto.indexOf(x) >= 0 || sinGuion(texto).indexOf(sinGuion(x)) >= 0; });
  }).map(function (c) { return clienteObj_(c, deudas); })
    .sort(function (a, b) { return a.nombre.localeCompare(b.nombre); })
    .slice(0, t.length ? 30 : 300);
}

/** Crea o actualiza un cliente. El límite y los días de crédito solo los cambia quien tiene "credito". */
function guardarCliente(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'clientes');
  d = d || {};
  const tipoDoc = txt_(d.tipoDoc).toUpperCase() || 'V';
  if (TIPOS_DOC.indexOf(tipoDoc) < 0) throw new Error('Tipo de documento no válido.');
  const documento = limpiarDoc_(d.documento);
  if (documento.length < 5) throw new Error('El número de cédula o RIF no es válido.');
  if (!rifValido_(tipoDoc, documento)) { const n = documento.replace(/\D/g, ''); throw new Error('El RIF ' + tipoDoc + '-' + n.slice(0, 8) + '-' + n.slice(8) + ' no es válido: el dígito verificador no corresponde. Revísalo.'); }
  const nombre = txt_(d.nombre).toUpperCase().replace(/\s+/g, ' ');
  if (nombre.length < 3) throw new Error('Escribe el nombre o la razón social del cliente.');
  const contrib = CONTRIBUYENTES.indexOf(txt_(d.contribuyente)) >= 0 ? txt_(d.contribuyente) : 'NATURAL';
  const correo = txt_(d.correo).toLowerCase();
  if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw new Error('El correo no es válido.');
  const credito = puede_(ses, 'credito');
  const credActivo = credito && d.creditoActivo !== undefined ? !!d.creditoActivo : undefined;
  if (credActivo && !(num_(d.limite) > 0)) throw new Error('Indica el monto de crédito autorizado.');
  return conLock_(function () {
    const porDoc = clientePorDoc_(tipoDoc, documento);
    const actual = num_(d.id) ? clienteFila_(d.id) : null;
    if (porDoc && (!actual || num_(porDoc.ID) !== num_(actual.ID))) {
      throw new Error('Ya existe el cliente ' + porDoc.NOMBRE + ' registrado con ' + (txt_(porDoc.TIPO_DOC) || 'V') + '-' + porDoc.DOCUMENTO +
        (limpiarDoc_(porDoc.DOCUMENTO) === documento ? '' : ' (cédula y RIF de la misma persona)') + '. Búscalo y úsalo en lugar de crear otro.');
    }
    if (!actual) {
      const nuevo = {
        ID: Repo.siguiente('CLIENTE'), TIPO_DOC: tipoDoc, DOCUMENTO: documento, NOMBRE: nombre, TELEFONO: txt_(d.telefono),
        DIRECCION: txt_(d.direccion), CONTRIBUYENTE: contrib, LIMITE_CREDITO: credito ? Math.max(0, num_(d.limite)) : 0,
        DIAS_CREDITO: credito ? Math.max(0, Math.floor(num_(d.dias))) : 0, SALDO_FAVOR: 0, ACTIVO: true, CREADO: new Date(),
        CREADO_POR: ses.usuario, OBSERVACION: txt_(d.observacion), CORREO: correo, CREDITO_ACTIVO: credActivo === undefined ? credito && num_(d.limite) > 0 : credActivo,
      };
      Repo.insertar('CLIENTES', [nuevo]);
      auditar_(ses, 'CLIENTES', 'CREAR', tipoDoc + '-' + documento, nuevo);
      return clienteObj_(nuevo, {});
    }
    const cambios = { TIPO_DOC: tipoDoc, DOCUMENTO: documento, NOMBRE: nombre, TELEFONO: txt_(d.telefono), DIRECCION: txt_(d.direccion),
      CONTRIBUYENTE: contrib, OBSERVACION: txt_(d.observacion), CORREO: correo };
    if (credActivo !== undefined) cambios.CREDITO_ACTIVO = credActivo;
    if (credito && d.limite !== undefined) cambios.LIMITE_CREDITO = Math.max(0, num_(d.limite));
    if (credito && d.dias !== undefined) cambios.DIAS_CREDITO = Math.max(0, Math.floor(num_(d.dias)));
    if (credito && d.activo !== undefined) cambios.ACTIVO = !!d.activo;
    const antes = {};
    Object.keys(cambios).forEach(function (k) { if (String(actual[k]) !== String(cambios[k])) antes[k] = actual[k]; else delete cambios[k]; });
    if (Object.keys(cambios).length) {
      Repo.actualizar('CLIENTES', actual._fila, cambios);
      auditar_(ses, 'CLIENTES', 'EDITAR', tipoDoc + '-' + documento, { antes: antes, despues: cambios });
      Object.keys(cambios).forEach(function (k) { actual[k] = cambios[k]; });
    }
    return clienteObj_(actual, deudasClientes_());
  });
}

/** Movimientos que impiden eliminar un cliente: notas, pagos, facturas, devoluciones o saldo a favor. */
function movimientosCliente_(id) {
  id = num_(id);
  const c = clienteFila_(id);
  const r = [];
  const n = Repo.buscarTodos('NOTAS', 'CLIENTE_ID', id).length;
  if (n) r.push(n + ' nota(s)');
  if (Repo.buscarTodos('MOV_SALDO_FAVOR', 'CLIENTE_ID', id).length || Math.abs(num_(c.SALDO_FAVOR)) > TOL_COBRO) r.push('saldo a favor');
  if (Repo.buscarTodos('FACTURAS', 'CLIENTE_ID', id).length) r.push('facturas');
  if (Repo.buscarTodos('DEVOLUCIONES', 'CLIENTE_ID', id).length) r.push('devoluciones');
  const pagos = Repo.anuales('PAGOS').some(function (h) { return Repo.buscarTodos(h, 'CLIENTE_ID', id).length > 0; });
  if (pagos) r.push('pagos');
  return r;
}

/** Activa o inactiva un cliente: el inactivo no aparece al vender, pero conserva su historial. */
function estadoCliente(token, id, activo) {
  const ses = sesion_(token);
  exigir_(ses, 'clientes');
  return conLock_(function () {
    const c = clienteFila_(id);
    if (txt_(c.ELIMINADO)) throw new Error('El cliente fue eliminado.');
    Repo.actualizar('CLIENTES', c._fila, { ACTIVO: !!activo });
    auditar_(ses, 'CLIENTES', activo ? 'ACTIVAR' : 'INACTIVAR', (txt_(c.TIPO_DOC) || 'V') + '-' + txt_(c.DOCUMENTO), { nombre: txt_(c.NOMBRE) });
    c.ACTIVO = !!activo;
    return clienteObj_(c, deudasClientes_());
  });
}

/** Elimina un cliente sin ningún movimiento (queda marcado y su documento libre). Si tiene movimientos, solo se puede inactivar. */
function eliminarCliente(token, id) {
  const ses = sesion_(token);
  exigir_(ses, 'clientes');
  return conLock_(function () {
    const c = clienteFila_(id);
    if (txt_(c.ELIMINADO)) throw new Error('El cliente ya fue eliminado.');
    const m = movimientosCliente_(id);
    if (m.length) throw new Error('No se puede eliminar: el cliente tiene ' + m.join(', ') + '. Puedes inactivarlo.');
    Repo.actualizar('CLIENTES', c._fila, { ACTIVO: false, ELIMINADO: diaISO_(new Date()) + ' ' + ses.usuario });
    auditar_(ses, 'CLIENTES', 'ELIMINAR', (txt_(c.TIPO_DOC) || 'V') + '-' + txt_(c.DOCUMENTO), { nombre: txt_(c.NOMBRE) });
    return true;
  });
}

/** Lista de vehículos para elegir en la venta: los ya escritos en las notas y en la aplicación de los artículos. */
function listarVehiculos(token) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['venta_crear', 'articulo_editar', 'articulo_crear']);
  const c = CacheService.getScriptCache();
  const g = c.get('VEHICULOS');
  if (g) return JSON.parse(g);
  const cuenta = {};
  const sumar = function (v, peso) {
    v = txt_(v).toUpperCase().replace(/\s+/g, ' ').trim();
    if (v.length < 2 || v.length > 40 || /^\d+$/.test(v)) return;
    cuenta[v] = (cuenta[v] || 0) + peso;
  };
  Repo.filas('NOTAS').forEach(function (n) { sumar(n.VEHICULO, 2); });
  Repo.filas('ARTICULOS').forEach(function (a) { txt_(a.APLICACION).split(/[,;\/]+/).forEach(function (x) { sumar(x, 1); }); });
  const l = Object.keys(cuenta).sort(function (a, b) { return cuenta[b] - cuenta[a] || a.localeCompare(b); }).slice(0, 800).sort();
  c.put('VEHICULOS', JSON.stringify(l), 1800);
  return l;
}

/** Ficha del cliente: datos, notas por cobrar, últimas compras y movimientos de saldo a favor. */
function getCliente(token, id) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['venta_crear', 'clientes', 'cxc']);
  const c = clienteFila_(id);
  const notas = Repo.buscarTodos('NOTAS', 'CLIENTE_ID', num_(id));
  const r = clienteObj_(c, deudasClientes_(notas));
  const verCostos = puede_(ses, 'ver_costos');
  r.pendientes = notas.filter(function (n) { return n.ESTADO === 'CREDITO'; }).map(function (n) { return notaResumen_(n, verCostos); });
  r.eliminable = puede_(ses, 'clientes') && !movimientosCliente_(id).length;
  r.ultimas = notas.filter(function (n) { return n.TIPO === 'VENTA'; }).sort(function (a, b) { return num_(b.ID) - num_(a.ID); })
    .slice(0, 15).map(function (n) { return notaResumen_(n, verCostos); });
  r.movimientos = Repo.buscarTodos('MOV_SALDO_FAVOR', 'CLIENTE_ID', num_(id)).sort(function (a, b) { return num_(b.ID) - num_(a.ID); }).slice(0, 50)
    .map(function (m) { return { fecha: fechaTxt_(m.FECHA), origen: txt_(m.ORIGEN), monto: num_(m.MONTO), saldo: num_(m.SALDO), documento: txt_(m.DOCUMENTO), usuario: txt_(m.USUARIO), observacion: txt_(m.OBSERVACION),
      sede: txt_(m.SEDE) || sedeDeDocumento_(m.DOCUMENTO) }; });
  const pt = saldoFavorPorSede_(id);
  r.saldoPorTienda = Object.keys(pt).filter(function (k) { return pt[k] > TOL_COBRO; }).map(function (k) { return { sede: k, monto: pt[k] }; });
  return r;
}

/** Tienda de un movimiento viejo (sin columna SEDE): la del documento, ej. AN-AV-000001 → AV. */
function sedeDeDocumento_(doc) {
  const m = /^[A-Z]{2}-([A-Z0-9]+)-\d+$/.exec(txt_(doc).toUpperCase());
  return m && sedes_().some(function (s) { return s.codigo === m[1]; }) ? m[1] : '';
}

/**
 * Saldo a favor del cliente por tienda: {sede: monto}. El saldo es de la tienda que lo generó.
 * Lo que no se puede ubicar (movimientos viejos sin documento de tienda) queda en '' y se usa en cualquier tienda.
 */
function saldoFavorPorSede_(clienteId) {
  const c = clienteFila_(clienteId);
  const r = {};
  Repo.buscarTodos('MOV_SALDO_FAVOR', 'CLIENTE_ID', num_(clienteId)).forEach(function (m) {
    const s = txt_(m.SEDE) || sedeDeDocumento_(m.DOCUMENTO);
    r[s] = (r[s] || 0) + num_(m.MONTO);
  });
  // Lo que el total del cliente no explique por tienda queda sin tienda (o se descuenta de ahí si sobra).
  const suma = Object.keys(r).reduce(function (a, k) { return a + r[k]; }, 0);
  r[''] = (r[''] || 0) + num_(c.SALDO_FAVOR) - suma;
  Object.keys(r).forEach(function (k) { r[k] = redondear_(r[k]); if (Math.abs(r[k]) < TOL_COBRO) delete r[k]; });
  return r;
}

/**
 * Suma (o resta) al saldo a favor del cliente y deja el movimiento. Usar dentro de conLock_.
 * opc: {sede: tienda del movimiento (por defecto ses.sede), autorizo: supervisor que permite usar saldo de otra tienda,
 *       libre: true para reversos del sistema, devolverUsoDe: documento cuyo uso se devuelve a las tiendas de donde salió}
 */
function moverSaldoFavor_(ses, clienteId, monto, origen, documento, obs, opc) {
  opc = opc || {};
  if (Math.abs(monto) < TOL_COBRO) return;
  const c = clienteFila_(clienteId);
  const nuevo = redondear_(num_(c.SALDO_FAVOR) + monto);
  if (nuevo < -TOL_COBRO) throw new Error(txt_(c.NOMBRE) + ' solo tiene $ ' + num_(c.SALDO_FAVOR).toFixed(2) + ' de saldo a favor.');
  const sede = txt_(opc.sede || ses.sede);
  let partes = [{ sede: sede, monto: monto }];
  if (monto > 0 && opc.devolverUsoDe) {
    // Se devuelve a cada tienda lo que se usó de ella en ese documento.
    const usos = {};
    Repo.buscarTodos('MOV_SALDO_FAVOR', 'CLIENTE_ID', num_(clienteId)).forEach(function (m) {
      if (txt_(m.DOCUMENTO) === txt_(opc.devolverUsoDe) && txt_(m.ORIGEN) === 'USO') { const s = txt_(m.SEDE) || sedeDeDocumento_(m.DOCUMENTO); usos[s] = (usos[s] || 0) - num_(m.MONTO); }
    });
    let falta = monto;
    partes = [];
    Object.keys(usos).forEach(function (s) { const x = Math.min(falta, usos[s]); if (x > TOL_COBRO) { partes.push({ sede: s, monto: x }); falta -= x; } });
    if (falta > TOL_COBRO) partes.push({ sede: sede, monto: falta });
  } else if (monto < 0) {
    // Primero el saldo de esta tienda (y el que no tiene tienda); el de otras tiendas pide autorización.
    const saldos = saldoFavorPorSede_(clienteId);
    let falta = -monto;
    partes = [];
    [sede, ''].forEach(function (s) { const x = Math.min(falta, Math.max(0, saldos[s] || 0)); if (x > TOL_COBRO) { partes.push({ sede: s, monto: -x }); falta -= x; } delete saldos[s]; });
    if (falta > TOL_COBRO) {
      const otras = Object.keys(saldos).filter(function (s) { return saldos[s] > TOL_COBRO; }).sort(function (a, b) { return saldos[b] - saldos[a]; });
      if (!opc.autorizo && !opc.libre) {
        throw new Error('SALDO_OTRA_TIENDA|De ese saldo a favor, $ ' + falta.toFixed(2) + ' es de ' + otras.join(', ') + ' y aquí (' + sede + ') solo hay $ ' + (-monto - falta).toFixed(2) +
          '. Para usarlo en esta tienda pide la autorización de un supervisor.');
      }
      otras.forEach(function (s) { const x = Math.min(falta, saldos[s]); if (x > TOL_COBRO) { partes.push({ sede: s, monto: -x }); falta -= x; } });
      if (falta > TOL_COBRO) partes.push({ sede: sede, monto: -falta });
    }
  }
  Repo.actualizar('CLIENTES', c._fila, { SALDO_FAVOR: Math.max(0, nuevo) });
  let corrido = num_(c.SALDO_FAVOR);
  const base = Repo.reservar('MOV_SALDO', partes.length);
  Repo.insertar('MOV_SALDO_FAVOR', partes.map(function (p, i) {
    corrido = redondear_(corrido + p.monto);
    const otra = p.monto < 0 && p.sede && p.sede !== sede;
    return { ID: base + 1 + i, FECHA: new Date(), CLIENTE_ID: num_(clienteId), ORIGEN: origen, MONTO: redondear_(p.monto), SALDO: Math.max(0, corrido),
      DOCUMENTO: documento || '', USUARIO: ses.usuario, OBSERVACION: (obs || '') + (otra ? (obs ? ' · ' : '') + 'Usado en ' + sede : ''), SEDE: p.sede, AUTORIZO: otra ? txt_(opc.autorizo) : '' };
  }));
  if (partes.some(function (p) { return p.monto < 0 && p.sede && p.sede !== sede; })) {
    auditar_(ses, 'CXC', 'SALDO_FAVOR_OTRA_TIENDA', documento || '', { cliente: num_(clienteId), tienda: sede, autorizo: txt_(opc.autorizo), partes: partes });
  }
}

/** Antes de escribir: si el uso de saldo a favor toma saldo de otras tiendas, exige la autorización. */
function exigirSaldoTienda_(clienteId, monto, sede, aut) {
  if (!(monto > TOL_COBRO) || aut) return;
  const s = saldoFavorPorSede_(clienteId);
  const aqui = Math.max(0, s[sede] || 0) + Math.max(0, s[''] || 0);
  if (monto > aqui + TOL_COBRO) {
    const otras = Object.keys(s).filter(function (k) { return k && k !== sede && s[k] > TOL_COBRO; });
    if (!otras.length) throw new Error('El cliente solo tiene $ ' + aqui.toFixed(2) + ' de saldo a favor.');
    throw new Error('SALDO_OTRA_TIENDA|De ese saldo a favor, $ ' + (monto - aqui).toFixed(2) + ' es de ' + otras.join(', ') + ' y aquí (' + sede + ') solo hay $ ' + aqui.toFixed(2) +
      '. Para usarlo en esta tienda pide la autorización de un supervisor.');
  }
}

/* ───────────── Autorizaciones en el momento (anticipo, saldo a favor de otra tienda) ───────────── */

const MOTIVOS_AUTORIZACION = { ANTICIPO: 'registrar un anticipo', SALDO_OTRA_TIENDA: 'usar saldo a favor de otra tienda',
  CAJA_ANTERIOR: 'cerrar la caja de un día anterior', APERTURA_DIF: 'abrir la caja con diferencia', AJUSTE_CAJA: 'registrar un ajuste de caja',
  AJUSTE_COBRO: 'ajustar la diferencia de un cobro', TRASLADO_CAJA: 'pasar efectivo de la caja mayor a la caja',
  REDONDEO: 'cambiar el total de una nota (redondeo)' };
/** Autorizaciones que solo puede dar un administrador (no basta con autorizar descuentos). */
const MOTIVOS_SOLO_ADMIN = { AJUSTE_CAJA: true };

/** Un administrador o gerente (quien puede autorizar descuentos) escribe su usuario y clave. Código de un uso, 10 min. */
function autorizarOperacion(token, usuario, clave, motivo) {
  const ses = sesion_(token);
  motivo = txt_(motivo);
  if (!MOTIVOS_AUTORIZACION[motivo]) throw new Error('Autorización no válida.');
  usuario = txt_(usuario).toLowerCase();
  const u = usuarioFila_(usuario);
  if (!u || !bool_(u.ACTIVO) || u.CLAVE_HASH !== hashClave_(usuario, clave)) {
    auditar_(ses, 'VENTAS', 'AUTORIZACION_FALLIDA', usuario, { motivo: motivo });
    throw new Error('Usuario o clave del supervisor incorrectos.');
  }
  const permisos = permisosRoles_(u.ROL);
  if (MOTIVOS_SOLO_ADMIN[motivo] ? permisos.indexOf('*') < 0 : (permisos.indexOf('*') < 0 && permisos.indexOf('descuento_autorizar') < 0)) {
    throw new Error(txt_(u.NOMBRE) + ' no puede autorizar ' + MOTIVOS_AUTORIZACION[motivo] + (MOTIVOS_SOLO_ADMIN[motivo] ? ': lo autoriza un administrador.' : '.'));
  }
  const ticket = Utilities.getUuid();
  CacheService.getScriptCache().put('auto_' + ticket, JSON.stringify({ usuario: txt_(u.USUARIO).toUpperCase(), nombre: txt_(u.NOMBRE), para: ses.usuario, motivo: motivo }), 600);
  auditar_(ses, 'VENTAS', 'AUTORIZA_' + motivo, usuario, { para: ses.usuario });
  return { ticket: ticket, nombre: txt_(u.NOMBRE) };
}

/** Quién autoriza: el mismo usuario si puede autorizar, o el supervisor del código. Devuelve {usuario, clave de caché} o null. */
function leerAutorizacion_(ses, ticket, motivo) {
  if (MOTIVOS_SOLO_ADMIN[motivo] ? esAdmin_(ses) : puede_(ses, 'descuento_autorizar')) return { usuario: ses.usuario, k: '' };
  if (!ticket) return null;
  const k = 'auto_' + txt_(ticket);
  const a = JSON.parse(CacheService.getScriptCache().get(k) || 'null');
  if (!a || a.para !== ses.usuario || a.motivo !== motivo) return null;
  return { usuario: a.usuario, k: k };
}
function gastarAutorizacion_(a) { if (a && a.k) CacheService.getScriptCache().remove(a.k); }

/* ───────────── Descuentos: autorización en el momento ───────────── */

/**
 * Un supervisor escribe su usuario y clave en la pantalla del vendedor. Devuelve un código de un solo uso,
 * válido 10 minutos, que autoriza hasta "pct" % de descuento en la siguiente nota de ese vendedor.
 */
function autorizarDescuento(token, usuario, clave, pct) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_crear');
  usuario = txt_(usuario).toLowerCase();
  pct = redondear_(num_(pct), 2);
  const u = usuarioFila_(usuario);
  if (!u || !bool_(u.ACTIVO) || u.CLAVE_HASH !== hashClave_(usuario, clave)) {
    auditar_(ses, 'VENTAS', 'AUTORIZACION_FALLIDA', usuario, { pct: pct });
    throw new Error('Usuario o clave del supervisor incorrectos.');
  }
  const permisos = permisosRoles_(u.ROL);
  if (permisos.indexOf('*') < 0 && permisos.indexOf('descuento_autorizar') < 0) throw new Error(txt_(u.NOMBRE) + ' no puede autorizar descuentos.');
  const tope = topeDescuento_(txt_(u.ROL));
  if (pct > tope + 1e-9) throw new Error(txt_(u.NOMBRE) + ' puede autorizar hasta ' + tope + ' % de descuento.');
  const ticket = Utilities.getUuid();
  CacheService.getScriptCache().put('aut_' + ticket, JSON.stringify({ usuario: usuario, nombre: txt_(u.NOMBRE), pct: pct, para: ses.usuario }), 600);
  auditar_(ses, 'VENTAS', 'AUTORIZA_DESCUENTO', usuario, { pct: pct, vendedor: ses.usuario });
  return { ticket: ticket, usuario: usuario, nombre: txt_(u.NOMBRE), pct: pct };
}

/* ───────────── Reservas de los pedidos en espera ───────────── */

function finReserva_() {
  const horas = num_(config_('RESERVA_HORAS', '0'));
  const d = new Date();
  if (horas > 0) return new Date(d.getTime() + horas * 3600000);
  d.setHours(23, 59, 59, 0);
  return d;
}

/** Unidades apartadas por pedidos en espera vigentes: {almacen: {itemId: cantidad}}. */
function reservasActivas_(excluirId) {
  const ahora = new Date(), r = {};
  Repo.filas('NOTAS').forEach(function (n) {
    if (n.ESTADO !== 'EN_ESPERA' || num_(n.ID) === num_(excluirId)) return;
    const h = fecha_(n.RESERVA_HASTA);
    if (!h || h <= ahora) return;
    const s = txt_(n.SEDE);
    r[s] = r[s] || {};
    Repo.buscarTodos('NOTAS_DET', 'NOTA_ID', num_(n.ID)).forEach(function (d) {
      const id = num_(d.ITEM_ID);
      r[s][id] = (r[s][id] || 0) + num_(d.CANTIDAD);
    });
  });
  return r;
}

/**
 * Comprueba que haya existencia para lo pedido sin usar lo apartado por otros pedidos en espera.
 * Se valida antes de numerar la nota para que la numeración no tenga huecos.
 */
function validarDisponible_(lineas, info, sede, excluirId) {
  const res = reservasActivas_(excluirId)[sede] || {};
  const permitirNeg = config_('PERMITIR_STOCK_NEGATIVO', 'NO') === 'SI';
  const pedido = {};
  lineas.forEach(function (l) { pedido[l.itemId] = (pedido[l.itemId] || 0) + l.cantidad; });
  Object.keys(pedido).forEach(function (id) {
    const apartado = res[id] || 0;
    const existencia = existencia_(id, sede);
    const disponible = existencia - apartado;
    if (pedido[id] <= disponible) return;
    if (apartado) {
      throw new Error('Del artículo ' + etiquetaItem_(info[id]) + ' hay ' + apartado + ' und apartadas en pedidos en espera; disponibles: ' + Math.max(0, disponible) + '.');
    }
    if (!permitirNeg) throw new Error('Existencia insuficiente del artículo ' + etiquetaItem_(info[id]) + ' en ' + sede + ': hay ' + existencia + '.');
  });
}

/* ───────────── Notas: venta, pedido en espera y presupuesto ───────────── */

/* ───────────── Delivery de la nota ───────────── */

const PAGA_DELIVERY = { TIENDA: 'Lo paga la tienda', CLIENTE: 'Lo paga el cliente (cobrado con la nota)', DIRECTO: 'El cliente le paga directo al motorizado' };

/** Flete que el cliente paga para traer mercancía: {monto ($), detalle}. */
function datosFlete_(f) {
  if (!f) return null;
  const monto = redondear_(num_(f.monto));
  if (!(monto > 0)) return null;
  return { monto: monto, detalle: txt_(f.detalle).toUpperCase() };
}
/** Diferencia de un cobro que se ajusta sin autorización ($). */
function ajusteCobroLibre_() { return num_(config_('AJUSTE_COBRO_LIBRE_USD', '1')); }

/** d: {paga: TIENDA | CLIENTE | DIRECTO, monto ($), motorizadoId, modo: INMEDIATO | ACUMULADO, origen: CAJA | CUENTA, moneda (caja): USD | BS, cuentaId, referencia, beneficiario} */
function datosDelivery_(d) {
  if (!d || !txt_(d.paga)) return null;
  const paga = txt_(d.paga).toUpperCase();
  if (!PAGA_DELIVERY[paga]) throw new Error('Indica quién paga el delivery.');
  const monto = redondear_(num_(d.monto));
  if (!(monto > 0)) throw new Error('Indica el monto del delivery.');
  const x = { paga: paga, monto: monto, referencia: txt_(d.referencia).toUpperCase(), beneficiario: txt_(d.beneficiario).toUpperCase() };
  // v3.5: motorizado (opcional al pagar en el momento; obligatorio si se le acumula para pagarle después).
  x.motorizado = num_(d.motorizadoId) ? motorizado_(d.motorizadoId) : null;
  if (x.motorizado && !x.beneficiario) x.beneficiario = x.motorizado.nombre;
  x.modo = paga === 'DIRECTO' ? 'DIRECTO' : txt_(d.modo).toUpperCase() === 'ACUMULADO' ? 'ACUMULADO' : 'INMEDIATO';
  if (x.modo === 'ACUMULADO' && !x.motorizado) throw new Error('Elige el motorizado al que se le acumula el delivery.');
  if (x.modo === 'ACUMULADO') return x;
  if (paga !== 'DIRECTO') {
    // Al cobrar una nota solo se acumula o se paga con el efectivo de la caja ($ o Bs); desde Delivery se puede pagar desde una cuenta.
    x.origen = txt_(d.origen).toUpperCase() === 'CUENTA' && !d.soloCaja ? 'CUENTA' : 'CAJA';
    x.moneda = txt_(d.moneda).toUpperCase() === 'BS' ? 'BS' : 'USD';
    x.cuentaId = num_(d.cuentaId);
    if (x.origen === 'CUENTA' && !x.cuentaId) throw new Error('Indica de qué cuenta se le paga al motorizado.');
  }
  return x;
}

/**
 * Registra el pago al motorizado (dentro del lock de la nota, después de sus pagos). TIENDA: gasto operativo DELIVERY de la tienda.
 * CLIENTE: salida por cuenta del cliente (no es gasto). Desde la caja: egreso en efectivo. Desde una cuenta: pago de la cuenta (salida de banco).
 */
/** Validación previa (antes de escribir): efectivo suficiente en la caja o cuenta válida. */
function validarDelivery_(dl, sede, caja, tv, pagos, vuelto) {
  if (dl.paga === 'DIRECTO' || dl.modo === 'ACUMULADO') return;
  if (dl.origen === 'CAJA') {
    const montoMon = dl.moneda === 'BS' ? redondear_(dl.monto * tv.bcv) : dl.monto;
    const recibido = pagos.filter(function (p) { return p.tipo === 'EFECTIVO' && p.moneda === dl.moneda; }).reduce(function (s, p) { return s + p.monto; }, 0);
    const hay = redondear_(estadoCaja_(caja).esperado[dl.moneda] + recibido - (vuelto && vuelto.moneda === dl.moneda ? vuelto.monto : 0));
    if (montoMon > hay + TOL_CAJA) throw new Error('En tu caja hay ' + (dl.moneda === 'USD' ? '$ ' : 'Bs ') + hay.toFixed(2) + ' en efectivo: no alcanza para pagar el delivery.');
  } else pagoDesdeCuenta_({ cuentaId: dl.cuentaId, zona: zonaDeSede_(sede), montoUsd: dl.monto, tasa: tv.bcv });
}

function registrarDelivery_(ses, dl, nota, caja, tv) {
  const r = { DELIVERY_PAGA: dl.paga, DELIVERY_USD: dl.monto, DELIVERY_ORIGEN: dl.modo === 'ACUMULADO' ? 'ACUMULADO' : dl.origen || '', DELIVERY_CUENTA: '', DELIVERY_GASTO_ID: '' };
  const fila = { sede: nota.SEDE, motorizado: dl.motorizado, beneficiario: dl.beneficiario, tipo: 'VENTA', documento: nota.NUMERO, descripcion: '', paga: dl.paga,
    monto: dl.monto, modo: dl.modo, notaId: num_(nota.ID) };
  if (dl.paga === 'DIRECTO' || dl.modo === 'ACUMULADO') {
    // Directo: solo informativo. Acumulado: se le paga después al motorizado desde «Delivery → Pagar al motorizado».
    if (dl.motorizado || dl.modo === 'ACUMULADO') insertarDelivery_(ses, Object.assign(fila, { estado: dl.modo === 'ACUMULADO' ? 'PENDIENTE' : 'INFORMATIVO' }));
    if (dl.modo === 'ACUMULADO') r.DELIVERY_CUENTA = 'POR PAGAR A ' + dl.motorizado.nombre;
    return r;
  }
  const desc = 'Delivery de la nota ' + nota.NUMERO + (dl.paga === 'CLIENTE' ? ' (cobrado al cliente)' : '') + (dl.motorizado ? ' · ' + dl.motorizado.nombre : '');
  const p = pagarDeliveryAhora_(ses, { sede: nota.SEDE, paga: dl.paga, monto: dl.monto, origen: dl.origen, moneda: dl.moneda, cuentaId: dl.cuentaId, referencia: dl.referencia,
    beneficiario: dl.beneficiario, desc: desc, documento: nota.NUMERO, caja: dl.origen === 'CAJA' ? caja : null, tasa: tv.bcv });
  r.DELIVERY_CUENTA = p.cuenta;
  r.DELIVERY_GASTO_ID = p.gastoId;
  insertarDelivery_(ses, Object.assign(fila, { estado: 'PAGADO', gastoId: p.gastoId }));
  return r;
}

/**
 * datos: {sede, tipo: VENTA | ESPERA | PRESUPUESTO, clienteId, vehiculo, observacion, descPct,
 *         items: [{itemId, cantidad, descPct}], pagos: [...], vuelto: ENTREGADO | SALDO_FAVOR, aCredito: bool,
 *         autorizacion: código de autorizarDescuento, origenId: presupuesto o pedido en espera que se retoma,
 *         delivery: {paga, monto, origen, moneda, cuentaId, referencia, beneficiario}, autorizacionFavor: código de autorizarOperacion}
 */
function registrarNota(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_crear');
  datos = datos || {};
  const tipo = TIPOS_NOTA[txt_(datos.tipo)] ? txt_(datos.tipo) : 'VENTA';
  const sede = txt_(datos.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const tv = tasasVenta_();
  if (tipo === 'VENTA' && !(tv.bcv > 0)) throw new Error('No hay tasa del día cargada. Actualízala antes de vender.');
  const caja = tipo === 'VENTA' ? exigirCaja_(ses, sede) : null;

  // Líneas: se agrupan los ítems repetidos con el mismo descuento.
  const lineas = [];
  (datos.items || []).forEach(function (i) {
    const id = num_(i.itemId), q = num_(i.cantidad), d = redondear_(num_(i.descPct), 2);
    const pm = i.precio1 === undefined || i.precio1 === '' || i.precio1 === null ? 0 : redondear_(num_(i.precio1));
    if (!id) return;
    if (!(q > 0) || Math.floor(q) !== q) throw new Error('Cantidad inválida en el ítem ' + id + '.');
    if (d < 0 || d > 100) throw new Error('Descuento inválido en el ítem ' + id + '.');
    if (pm < 0) throw new Error('Precio inválido en el ítem ' + id + '.');
    const ya = lineas.find(function (x) { return x.itemId === id && x.descPct === d && x.precio1 === pm; });
    if (ya) ya.cantidad += q; else lineas.push({ itemId: id, cantidad: q, descPct: d, precio1: pm });
  });
  // Precio elegido al cobrar. Si no se indica: Precio 1 cuando todo se paga en divisas, Precio 2 en cualquier otro caso.
  const metodosDiv = {};
  metodosPago_().forEach(function (m) { metodosDiv[m.codigo] = m.grupo !== 'BS'; });
  const conPago = (datos.pagos || []).filter(function (p) { return num_(p.monto) > 0; });
  const tipoPrecio = ['P1', 'P2'].indexOf(txt_(datos.tipoPrecio)) >= 0 ? txt_(datos.tipoPrecio)
    : (conPago.length && conPago.every(function (p) { return metodosDiv[txt_(p.metodo)]; }) ? 'P1' : 'P2');
  if (!lineas.length) throw new Error('La nota no tiene artículos.');
  const dg = redondear_(num_(datos.descPct), 2);
  if (dg < 0 || dg > 100) throw new Error('Descuento general inválido.');

  // Descuento efectivo más alto (línea combinada con el general) contra el tope del rol.
  const maxDesc = redondear_(lineas.reduce(function (m, l) { return Math.max(m, 100 - (100 - l.descPct) * (100 - dg) / 100); }, 0), 2);
  let autorizo = '';
  if (tipo !== 'PRESUPUESTO' && maxDesc > topeDescuento_(ses.rol) + 1e-9) {
    const k = 'aut_' + txt_(datos.autorizacion);
    const a = datos.autorizacion ? JSON.parse(CacheService.getScriptCache().get(k) || 'null') : null;
    if (!a || a.para !== ses.usuario) throw new Error('El descuento de ' + maxDesc + ' % supera tu tope (' + topeDescuento_(ses.rol) + ' %). Pide la autorización de un supervisor.');
    if (maxDesc > a.pct + 1e-9) throw new Error('La autorización de ' + a.nombre + ' cubre hasta ' + a.pct + ' %; el descuento es ' + maxDesc + ' %.');
    autorizo = a.usuario;
    CacheService.getScriptCache().remove(k);
  }

  if (tipo === 'VENTA' && (datos.flete || datos.ajustar)) asegurarE10_();
  return conLock_(function () {
    const info = itemsPorId_(lineas.map(function (l) { return l.itemId; }));
    let T1 = 0, T2 = 0, C1 = 0, C2 = 0;
    const bajados = [], bajoCosto = [];
    const det = lineas.map(function (l) {
      const it = info[String(l.itemId)];
      if (!it) throw new Error('No existe el ítem ' + l.itemId + '.');
      if (it.ACTIVO === false || it.art.ACTIVO === false) throw new Error('El artículo ' + etiquetaItem_(it) + ' está inactivo.');
      const lista = redondear_(num_(it.PRECIO_1));
      if (!(lista > 0) && !(l.precio1 > 0)) throw new Error('El artículo ' + etiquetaItem_(it) + ' no tiene Precio 1.');
      const p1 = l.precio1 > 0 ? l.precio1 : lista, p2 = precio2_(p1, it, tv);
      if (p1 < lista - 0.005) bajados.push(etiquetaItem_(it));
      const c1 = num_(it.COSTO_1), c2 = num_(it.COSTO_2);
      if (p1 * (1 - l.descPct / 100) < c1 - 0.005 || p2 * (1 - l.descPct / 100) < c2 - 0.005) bajoCosto.push(etiquetaItem_(it));
      const t1 = l.cantidad * p1 * (1 - l.descPct / 100), t2 = l.cantidad * p2 * (1 - l.descPct / 100);
      T1 += t1; T2 += t2; C1 += l.cantidad * c1; C2 += l.cantidad * c2;
      return { ITEM_ID: l.itemId, CANTIDAD: l.cantidad, PRECIO_1: p1, PRECIO_2: p2, COSTO_1: c1, COSTO_2: c2,
        DESC_PCT: l.descPct, TOTAL_P1: redondear_(t1), TOTAL_P2: redondear_(t2), PRECIO_LISTA: p1 !== lista ? lista : '' };
    });
    // Bajar un precio de lista lo autoriza un supervisor (o quien tenga ese permiso). Subirlo no.
    let autorizoPrecio = '', ticketPrecio = '';
    if (bajados.length && tipo !== 'PRESUPUESTO') {
      if (puede_(ses, 'descuento_autorizar')) autorizoPrecio = ses.usuario;
      else {
        const k = 'autp_' + txt_(datos.autorizacionPrecio);
        const a = datos.autorizacionPrecio ? JSON.parse(CacheService.getScriptCache().get(k) || 'null') : null;
        if (!a || a.para !== ses.usuario) throw new Error('Bajaste el precio de ' + bajados.join(', ') + ': pide la autorización de un supervisor.');
        autorizoPrecio = a.usuario;
        ticketPrecio = k;
      }
    }
    T1 = redondear_(T1 * (1 - dg / 100)); T2 = redondear_(T2 * (1 - dg / 100));
    C1 = redondear_(C1, 4); C2 = redondear_(C2, 4);

    // E17: los precios de las líneas se ajustan en % (cada tipo de precio con su factor); se revisa de nuevo si quedan bajo el costo.
    const escalar = function (f1, f2) {
      det.forEach(function (d) {
        d.PRECIO_1 = redondear_(d.PRECIO_1 * f1, 4); d.TOTAL_P1 = redondear_(d.TOTAL_P1 * f1);
        d.PRECIO_2 = redondear_(d.PRECIO_2 * f2, 4); d.TOTAL_P2 = redondear_(d.TOTAL_P2 * f2);
        const et = etiquetaItem_(info[String(d.ITEM_ID)]);
        if ((f1 < 1 || f2 < 1) && bajoCosto.indexOf(et) < 0 && (d.PRECIO_1 * (1 - d.DESC_PCT / 100) < d.COSTO_1 - 0.005 || d.PRECIO_2 * (1 - d.DESC_PCT / 100) < d.COSTO_2 - 0.005)) bajoCosto.push(et);
      });
    };
    // E17: con REDONDEO_ENTERO = SI cada total (Precio 1 y Precio 2) sube al dólar entero siguiente.
    const entero = config_('REDONDEO_ENTERO', 'NO') === 'SI';
    if (entero) {
      const a1 = Math.ceil(T1 - 0.005), a2 = Math.ceil(T2 - 0.005);
      if (a1 !== T1 || a2 !== T2) { escalar(T1 > 0 ? a1 / T1 : 1, T2 > 0 ? a2 / T2 : 1); T1 = a1; T2 = a2; }
    }
    // E17: «Cambiar total» al cobrar (redondeo). La diferencia se reparte en % entre los productos: cada precio y total de línea
    // se multiplica por el mismo factor y el total del precio cobrado queda exactamente en lo pedido. Hasta el ajuste libre no pide clave.
    let redondeo = null;
    if (tipo === 'VENTA' && num_(datos.totalObjetivo) > 0) {
      const baseT = tipoPrecio === 'P1' ? T1 : T2, obj = redondear_(num_(datos.totalObjetivo));
      if (Math.abs(obj - baseT) >= 0.005) {
        if (!(baseT > 0) || obj < baseT * 0.5 || obj > baseT * 1.5) throw new Error('El nuevo total ($ ' + obj.toFixed(2) + ') se aleja demasiado del total de la nota ($ ' + baseT.toFixed(2) + ').');
        const dif = redondear_(obj - baseT), f = obj / baseT;
        let autR = null;
        if (Math.abs(dif) > ajusteCobroLibre_() + 1e-9) {
          autR = leerAutorizacion_(ses, datos.autorizacionRedondeo, 'REDONDEO');
          if (!autR) throw new Error('REDONDEO|Cambiar el total en $ ' + Math.abs(dif).toFixed(2) + ' supera $ ' + ajusteCobroLibre_().toFixed(2) + ': un gerente o administración debe autorizarlo.');
        }
        // Con el redondeo al entero, el otro precio conserva su total entero; si no, baja o sube en la misma proporción.
        const fo = entero ? 1 : f;
        if (tipoPrecio === 'P1') { escalar(f, fo); T1 = obj; T2 = redondear_(T2 * fo); } else { escalar(fo, f); T2 = obj; T1 = redondear_(T1 * fo); }
        redondeo = { antes: baseT, total: obj, diferencia: dif, aut: autR };
      }
    }

    let cli = null;
    if (num_(datos.clienteId)) {
      cli = clienteFila_(datos.clienteId);
      if (cli.ACTIVO === false) throw new Error('El cliente ' + cli.NOMBRE + ' está inactivo.');
    }

    // Presupuesto o pedido que se retoma: se marca como convertido en esta nota.
    let origen = null;
    if (num_(datos.origenId)) {
      origen = Repo.buscar('NOTAS', 'ID', num_(datos.origenId));
      if (!origen || ['PRESUPUESTO', 'EN_ESPERA'].indexOf(origen.ESTADO) < 0) throw new Error('El presupuesto o pedido que se retoma ya no está disponible.');
      if (txt_(origen.SEDE) !== sede) throw new Error('El pedido ' + origen.NUMERO + ' es de la tienda ' + origen.SEDE + '.');
    }
    if (tipo !== 'PRESUPUESTO') validarDisponible_(lineas, info, sede, origen ? origen.ID : 0);
    // Vendedor de la nota: el que armó el pedido que se retoma; si la arma quien cobra (Asistente), el que elige de su tienda.
    let vendedor = ses.usuario;
    if (origen && txt_(origen.VENDEDOR)) vendedor = txt_(origen.VENDEDOR);
    else if (txt_(datos.vendedor) && !mismoUsuario_(datos.vendedor, ses.usuario)) {
      if (!puede_(ses, 'caja')) throw new Error('Solo quien cobra puede asignar la venta a otro vendedor.');
      const v = vendedoresSede_(sede).find(function (x) { return mismoUsuario_(x.usuario, datos.vendedor); });
      if (!v) throw new Error('El vendedor ' + txt_(datos.vendedor) + ' no está activo en ' + sede + '.');
      vendedor = v.usuario;
    }

    const ahora = new Date();
    const nota = {
      TIPO: tipo, SEDE: sede, FECHA: ahora, CLIENTE_ID: cli ? num_(cli.ID) : '',
      CLIENTE_DOC: cli ? txt_(cli.TIPO_DOC) + '-' + txt_(cli.DOCUMENTO) : '', CLIENTE_NOMBRE: cli ? txt_(cli.NOMBRE) : 'CONSUMIDOR FINAL',
      VEHICULO: txt_(datos.vehiculo).toUpperCase(), TASA: tv.bcv, DESC_PCT: dg, TOTAL_P1: T1, TOTAL_P2: T2, COSTO_C1: C1, COSTO_C2: C2,
      TOTAL_BS: redondear_(T2 * tv.bcv), AUTORIZO_DESCUENTO: autorizo, ORIGEN_ID: origen ? num_(origen.ID) : '', VENDEDOR: vendedor,
      OBSERVACION: txt_(datos.observacion), TRAZA: 'ORIGINAL', TASA_BCV: tv.bcv, TASA_IMPLICITA: tv.impl || '', OBS_INTERNA: txt_(datos.obsInterna),
      PRECIO_BAJO_COSTO: bajoCosto.length ? 'SI' : '', AUTORIZO_PRECIO: autorizoPrecio,
    };
    const res = { tipo: tipo, totalP1: T1, totalP2: T2, bajoCosto: bajoCosto };
    // El número se asigna cuando todo está validado: así no quedan huecos en la numeración.
    const numerar = function () {
      nota.ID = res.id = Repo.siguiente('NOTA');
      nota.NUMERO = res.numero = correlativo_(TIPOS_NOTA[tipo], sede);
      return nota.NUMERO;
    };

    if (tipo === 'PRESUPUESTO' || tipo === 'ESPERA') {
      nota.ESTADO = tipo === 'ESPERA' ? 'EN_ESPERA' : 'PRESUPUESTO';
      if (tipo === 'ESPERA') nota.RESERVA_HASTA = res.reservaHasta = finReserva_();
      // «Enviar a caja»: el vendedor arma la nota y el Asistente la cobra.
      if (tipo === 'ESPERA' && datos.enviarCaja) nota.ENVIADA_CAJA = 'SI';
      // E17: el precio elegido en el pedido (clic en el total) se guarda para imprimir, copiar y cobrar con él.
      if (['P1', 'P2'].indexOf(txt_(datos.tipoPrecio)) >= 0) nota.TIPO_PRECIO = tipoPrecio;
      if (res.reservaHasta) res.reservaHasta = fechaTxt_(res.reservaHasta);
      numerar();
    } else {
      const tasa = tasaCobro_(tipoPrecio, tv);
      const pagos = normalizarPagos_(datos.pagos, tasa, true);
      const usoFavor = pagos.filter(function (p) { return p.tipo === 'SALDO_FAVOR'; }).reduce(function (s, p) { return s + p.usd; }, 0);
      if (usoFavor > 0 && !cli) throw new Error('Para usar saldo a favor identifica al cliente.');
      if (usoFavor > num_(cli && cli.SALDO_FAVOR) + TOL_COBRO) throw new Error(cli.NOMBRE + ' tiene $ ' + num_(cli.SALDO_FAVOR).toFixed(2) + ' de saldo a favor.');
      // Delivery: lo paga la tienda (gasto), el cliente a nosotros (se cobra aparte de la venta) o el cliente directo al motorizado (solo dato).
      const dl = datosDelivery_(datos.delivery ? Object.assign({}, datos.delivery, { soloCaja: true }) : null);
      // Flete que paga el cliente para traer mercancía: se cobra con la nota, entra a la caja o al banco y no es venta ni utilidad.
      const flete = datosFlete_(datos.flete);
      const D = (dl && dl.paga === 'CLIENTE' ? dl.monto : 0) + (flete ? flete.monto : 0);
      const autF = usoFavor > 0 ? leerAutorizacion_(ses, datos.autorizacionFavor, 'SALDO_OTRA_TIENDA') : null;
      if (usoFavor > 0) exigirSaldoTienda_(cli.ID, usoFavor, sede, autF);
      validarRetencionCobro_(pagos, cli, tipoPrecio === 'P1' ? T1 : T2);
      validarBancoRecibe_(pagos, sede);
      const c = tipoPrecio === 'P1' ? cobroUnico_(T1 + D, C1 + D, pagos) : cobroUnico_(T2 + D, C2 + D, pagos);
      // «Cuadrar» con un pago sin notificar: la nota se cierra con lo recibido si la diferencia es pequeña.
      let ajusteCuadre = 0, ajusteTipo = '', autAjuste = null;
      if (datos.cuadrar && (c.saldo > 0 || c.exceso > 0)) {
        ajusteCuadre = ajusteCuadre_(pagos, c.total, c.saldo > 0 ? c.saldo : -c.exceso);
        ajusteTipo = 'CUADRE';
      } else if (datos.ajustar && (c.saldo > 0 || c.exceso > 0)) {
        // Ajustar la diferencia: la nota se cierra con lo pagado. Hasta AJUSTE_COBRO_LIBRE_USD no pide autorización.
        ajusteCuadre = c.saldo > 0 ? c.saldo : -c.exceso;
        ajusteTipo = 'DIFERENCIA';
        if (Math.abs(ajusteCuadre) > ajusteCobroLibre_() + 1e-9) {
          autAjuste = leerAutorizacion_(ses, datos.autorizacionAjuste, 'AJUSTE_COBRO');
          if (!autAjuste) throw new Error('AJUSTE_COBRO|Ajustar $ ' + Math.abs(ajusteCuadre).toFixed(2) + ' supera $ ' + ajusteCobroLibre_().toFixed(2) + ': un gerente o administración debe autorizarlo.');
        }
      }
      if (ajusteCuadre) {
        c.total = redondear_(c.total - ajusteCuadre); c.utilidad = redondear_(c.utilidad - ajusteCuadre);
        if (ajusteCuadre < 0) c.pagado = redondear_(c.pagado - ajusteCuadre);
        c.saldo = 0; c.exceso = 0;
      }
      if (D > 0) {
        if (c.pagado < D - TOL_COBRO) throw new Error((flete && !(dl && dl.paga === 'CLIENTE') ? 'El flete' : flete ? 'El delivery y el flete' : 'El delivery') + ' ($ ' + D.toFixed(2) + ') se cobra completo con la nota.');
        c.total = redondear_(c.total - D); c.costo = redondear_(c.costo - D, 4); c.pagado = redondear_(c.pagado - D);
      }
      let destino = '';
      if (c.exceso > 0) {
        destino = txt_(datos.vuelto) === 'SALDO_FAVOR' ? 'SALDO_FAVOR' : 'ENTREGADO';
        if (destino === 'SALDO_FAVOR' && !cli) throw new Error('Para dejar el vuelto como saldo a favor identifica al cliente.');
        if (destino === 'ENTREGADO') {
          // El vuelto sale del efectivo de la caja: no puede ser mayor que lo que hay (contando lo recibido en esta venta).
          const mon = txt_(datos.vueltoMoneda) === 'BS' ? 'BS' : 'USD';
          const vuelto = redondear_(mon === 'BS' ? c.exceso * tasa : c.exceso);
          const recibido = pagos.filter(function (p) { return p.tipo === 'EFECTIVO' && p.moneda === mon; }).reduce(function (s, p) { return s + p.monto; }, 0);
          const hay = redondear_(estadoCaja_(caja).esperado[mon] + recibido);
          if (vuelto > hay + TOL_CAJA) {
            throw new Error('En tu caja hay ' + (mon === 'BS' ? 'Bs ' : '$ ') + hay.toFixed(2) + ' en efectivo: no alcanza para dar ' + (mon === 'BS' ? 'Bs ' : '$ ') + vuelto.toFixed(2) +
              ' de vuelto. Dalo en ' + (mon === 'BS' ? 'dólares' : 'bolívares') + ' o déjalo como saldo a favor.');
          }
        }
      }
      if (dl) validarDelivery_(dl, sede, caja, tv, pagos, destino === 'ENTREGADO' ? { moneda: txt_(datos.vueltoMoneda) === 'BS' ? 'BS' : 'USD', monto: txt_(datos.vueltoMoneda) === 'BS' ? redondear_(c.exceso * tasa) : c.exceso } : null);
      if (c.saldo > 0) {
        if (!datos.aCredito) throw new Error('Falta cobrar $ ' + c.saldo.toFixed(2) + ' (Bs ' + (c.saldo * tasa).toFixed(2) + ').');
        if (!cli) throw new Error('Para vender a crédito identifica al cliente.');
        const cl = clienteObj_(cli, deudasClientes_());
        if (!cl.creditoActivo || !(cl.limite > 0)) throw new Error(cl.nombre + ' no tiene crédito activo. Falta cobrar $ ' + c.saldo.toFixed(2) + '.');
        if (cl.deuda + c.saldo > cl.limite + TOL_COBRO) {
          throw new Error('Supera el límite de crédito de ' + cl.nombre + ': límite $ ' + cl.limite.toFixed(2) + ', debe $ ' + cl.deuda.toFixed(2) + ', disponible $ ' + cl.disponible.toFixed(2) + '.');
        }
        if (cl.vencido > TOL_COBRO && !puede_(ses, 'credito')) throw new Error(cl.nombre + ' tiene $ ' + cl.vencido.toFixed(2) + ' vencidos. Debe ponerse al día antes de comprar a crédito.');
        nota.VENCE = sumarDias_(ahora, cl.dias || num_(config_('DIAS_CREDITO_CLIENTE', '15')));
      }
      Object.assign(nota, {
        TIPO_PRECIO: tipoPrecio, TASA: tasa, TOTAL_BS: redondear_(c.total * tasa),
        ESTADO: c.saldo > 0 ? 'CREDITO' : 'PAGADA', CONDICION: c.saldo > 0 ? 'CREDITO' : 'CONTADO', FRACCION_DIVISA: tipoPrecio === 'P1' ? 1 : 0,
        TOTAL_USD: c.total, PAGADO_USD: c.pagado, VUELTO_USD: c.exceso, VUELTO_DESTINO: destino, SALDO_USD: c.saldo,
        COSTO_REAL: c.costo, UTILIDAD_REAL: c.utilidad, FECHA_COBRO: c.saldo > 0 ? '' : ahora,
        CAJA_ID: num_(caja.ID), VUELTO_MONEDA: destino === 'ENTREGADO' ? (txt_(datos.vueltoMoneda) === 'BS' ? 'BS' : 'USD') : '',
        AJUSTE_CUADRE_USD: ajusteCuadre || '', AJUSTE_TIPO: ajusteTipo, AUTORIZO_AJUSTE: autAjuste && autAjuste.usuario !== ses.usuario ? autAjuste.usuario : '',
        FLETE_USD: flete ? flete.monto : '', FLETE_DETALLE: flete ? flete.detalle : '',
      });
      // Cuadrada solo con bolívares: el total en Bs es exactamente lo recibido (sin el redondeo de pasar por $).
      if (ajusteTipo === 'CUADRE' && pagos.every(function (p) { return p.moneda === 'BS'; })) nota.TOTAL_BS = redondear_(pagos.reduce(function (s, p) { return s + p.monto; }, 0));
      const numero = numerar();
      moverStock_(det.map(function (d) {
        return { itemId: d.ITEM_ID, almacen: sede, cantidad: -d.CANTIDAD, tipo: 'VENTA', documento: numero, costo: d.COSTO_1,
          obs: nota.CLIENTE_NOMBRE, etiqueta: etiquetaItem_(info[String(d.ITEM_ID)]) };
      }), ses);
      insertarPagos_(ses, pagos, nota, 'VENTA');
      if (usoFavor > 0) moverSaldoFavor_(ses, cli.ID, -usoFavor, 'USO', numero, '', { sede: sede, autorizo: autF && autF.usuario });
      if (usoFavor > 0) { nota.AUTORIZO_FAVOR = autF && autF.usuario !== ses.usuario ? autF.usuario : ''; gastarAutorizacion_(autF); }
      if (dl) Object.assign(nota, registrarDelivery_(ses, dl, nota, caja, tv));
      if (destino === 'SALDO_FAVOR') moverSaldoFavor_(ses, cli.ID, c.exceso, 'VUELTO', numero, 'Vuelto no entregado', { sede: sede });
      if (dl) res.delivery = { paga: dl.paga, monto: dl.monto };
      if (flete) res.flete = flete.monto;
      gastarAutorizacion_(autAjuste);
      if (redondeo) { gastarAutorizacion_(redondeo.aut); res.redondeo = redondeo.diferencia; }
      Object.assign(res, { total: c.total, totalBs: num_(nota.TOTAL_BS), tipoPrecio: tipoPrecio, tasa: tasa, fraccion: tipoPrecio === 'P1' ? 1 : 0, pagado: c.pagado, vuelto: c.exceso,
        vueltoBs: redondear_(c.exceso * tasa), vueltoDestino: destino, vueltoMoneda: nota.VUELTO_MONEDA, saldo: c.saldo, estado: nota.ESTADO, caja: caja.NUMERO,
        ajusteCuadre: ajusteCuadre, ajusteTipo: ajusteTipo });
      if (puede_(ses, 'ver_costos')) res.utilidad = c.utilidad;
    }
    Repo.insertar('NOTAS', [nota]);
    Repo.insertar('NOTAS_DET', det.map(function (d) { d.NOTA_ID = nota.ID; return d; }));
    if (origen) Repo.actualizar('NOTAS', origen._fila, { ESTADO: 'CONVERTIDA', CONVERTIDA_EN: nota.NUMERO });
    auditar_(ses, 'VENTAS', 'NOTA_' + tipo, nota.NUMERO, { totalP1: T1, totalP2: T2, total: nota.TOTAL_USD, saldo: nota.SALDO_USD, cliente: nota.CLIENTE_DOC,
      descuento: maxDesc, autorizo: autorizo, origen: origen ? origen.NUMERO : '', tipoPrecio: nota.TIPO_PRECIO || '', precioBajado: bajados, autorizoPrecio: autorizoPrecio,
      ajuste: nota.AJUSTE_CUADRE_USD || '', ajusteTipo: nota.AJUSTE_TIPO || '', autorizoAjuste: nota.AUTORIZO_AJUSTE || '', flete: nota.FLETE_USD || '',
      redondeo: redondeo ? { antes: redondeo.antes, total: redondeo.total, diferencia: redondeo.diferencia, autorizo: redondeo.aut && redondeo.aut.usuario !== ses.usuario ? redondeo.aut.usuario : '' } : '' });
    if (bajoCosto.length && tipo !== 'PRESUPUESTO') auditar_(ses, 'VENTAS', 'PRECIO_BAJO_COSTO', nota.NUMERO, { articulos: bajoCosto, autorizo: autorizoPrecio });
    if (ticketPrecio) CacheService.getScriptCache().remove(ticketPrecio); // la autorización se gasta solo si la nota se registró
    return res;
  });
}

function insertarPagos_(ses, pagos, nota, tipo) {
  if (!pagos.length) return;
  const base = Repo.reservar('PAGO', pagos.length);
  const ahora = new Date(), hoja = Repo.anual('PAGOS', ahora);
  const filas = pagos.map(function (p, i) {
    return {
      ID: base + i + 1, FECHA: ahora, NOTA_ID: nota.ID || '', NUMERO: nota.NUMERO, SEDE: nota.SEDE, TIPO: tipo, CLIENTE_ID: nota.CLIENTE_ID || '',
      METODO: p.metodo, GRUPO: p.grupo, MONEDA: p.moneda, MONTO: p.monto, TASA: p.tasa, MONTO_USD: redondear_(p.usd, 4),
      REFERENCIA: p.referencia, BANCO: p.banco, TERMINAL: p.terminal, REMITENTE: p.remitente, PROVEEDOR: p.proveedor,
      ESTADO: 'ACTIVO', USUARIO: ses.usuario, CUENTA: p.cuenta || '', CAJA_ID: p.sinCaja ? '' : nota.CAJA_ID || '',
    };
  });
  Repo.insertar(hoja, filas);
  retencionesEntregadasCobro_(ses, pagos, filas, hoja);
  // Pagos sin notificar: el dinero ya estaba en el banco (no pasa por la caja); se descuenta de su saldo pendiente.
  consumirPagosSN_(ses, pagos, nota);
}

/** Pagos de un documento en todas las hojas anuales. */
function pagosDe_(campo, valor) {
  const r = [];
  Repo.anuales('PAGOS').forEach(function (h) { Repo.buscarTodos(h, campo, valor).forEach(function (p) { p._hoja = h; r.push(p); }); });
  return r;
}

/* ───────────── Consultas ───────────── */

function notaResumen_(n, verCostos) {
  const r = {
    id: num_(n.ID), numero: txt_(n.NUMERO), tipo: txt_(n.TIPO), sede: txt_(n.SEDE), fecha: fechaTxt_(n.FECHA), estado: txt_(n.ESTADO),
    clienteId: num_(n.CLIENTE_ID), clienteDoc: txt_(n.CLIENTE_DOC), clienteNombre: txt_(n.CLIENTE_NOMBRE), vehiculo: txt_(n.VEHICULO),
    tasa: num_(n.TASA), descPct: num_(n.DESC_PCT), totalP1: num_(n.TOTAL_P1), totalP2: num_(n.TOTAL_P2), totalBs: num_(n.TOTAL_BS),
    fraccion: num_(n.FRACCION_DIVISA), total: num_(n.TOTAL_USD), pagado: num_(n.PAGADO_USD), vuelto: num_(n.VUELTO_USD),
    vueltoDestino: txt_(n.VUELTO_DESTINO), saldo: num_(n.SALDO_USD), condicion: txt_(n.CONDICION), vence: diaTxt_(n.VENCE),
    autorizo: txt_(n.AUTORIZO_DESCUENTO), vendedor: txt_(n.VENDEDOR), observacion: txt_(n.OBSERVACION), convertidaEn: txt_(n.CONVERTIDA_EN),
    factura: txt_(n.FACTURA), control: txt_(n.CONTROL_FISCAL), vueltoMoneda: txt_(n.VUELTO_MONEDA), cajaId: num_(n.CAJA_ID), ajuste: num_(n.AJUSTE_USD), neto: redondear_(num_(n.TOTAL_USD) + num_(n.AJUSTE_USD)),
    reservaHasta: fechaTxt_(n.RESERVA_HASTA), traza: txt_(n.TRAZA), anuladaPor: txt_(n.ANULADA_POR), motivoAnulacion: txt_(n.MOTIVO_ANULACION),
    tipoPrecio: txt_(n.TIPO_PRECIO), tasaBcv: num_(n.TASA_BCV), tasaImplicita: num_(n.TASA_IMPLICITA), obsInterna: txt_(n.OBS_INTERNA),
    bajoCosto: txt_(n.PRECIO_BAJO_COSTO) === 'SI', autorizoPrecio: txt_(n.AUTORIZO_PRECIO), iva: num_(n.IVA_USD),
    deliveryPaga: txt_(n.DELIVERY_PAGA), delivery: num_(n.DELIVERY_USD), deliveryCuenta: txt_(n.DELIVERY_CUENTA), autorizoFavor: txt_(n.AUTORIZO_FAVOR),
    enviadaCaja: txt_(n.ENVIADA_CAJA) === 'SI', flete: num_(n.FLETE_USD), fleteDetalle: txt_(n.FLETE_DETALLE),
    ajusteCobro: num_(n.AJUSTE_CUADRE_USD), ajusteTipo: txt_(n.AJUSTE_TIPO), autorizoAjuste: txt_(n.AUTORIZO_AJUSTE),
  };
  const v = fecha_(n.VENCE);
  r.diasVencida = n.ESTADO === 'CREDITO' && v ? Math.floor((new Date() - v) / 86400000) : null;
  const h = fecha_(n.RESERVA_HASTA);
  r.reservaVigente = n.ESTADO === 'EN_ESPERA' && !!h && h > new Date();
  if (verCostos) { r.costo = num_(n.COSTO_REAL); r.utilidad = utilidadNota_(n); }
  return r;
}

/** Utilidad real de una nota: venta − costo, más devoluciones y cambios, menos el IVA si se facturó. */
function utilidadNota_(n) { return redondear_(num_(n.UTILIDAD_REAL) + num_(n.AJUSTE_UTILIDAD) - num_(n.IVA_USD)); }

/** filtro: {sede, tipo: VENTA | ESPERA | PRESUPUESTO, estado, desde, hasta (yyyy-mm-dd), q, clienteId} */
function listarNotas(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['venta_crear', 'venta_ver', 'cxc']);
  filtro = filtro || {};
  const desde = filtro.desde ? new Date(filtro.desde + 'T00:00:00') : null;
  const hasta = filtro.hasta ? new Date(filtro.hasta + 'T23:59:59') : null;
  const todas = puede_(ses, 'venta_ver');
  const cobranza = puede_(ses, 'cxc');
  const t = normBusqueda_(filtro.q).split('*').map(function (s) { return s.trim(); }).filter(String);
  const verCostos = puede_(ses, 'ver_costos');
  const todasNotas = Repo.filas('NOTAS');
  const porNumero = {};
  if (filtro.tipo === 'PRESUPUESTO') todasNotas.forEach(function (n) { porNumero[txt_(n.NUMERO)] = n; });
  /** Sigue la cadena presupuesto → pedido en espera → nota de entrega hasta la venta final. */
  const ventaDe = function (n) {
    for (let k = 0, x = n; k < 4 && x; k++) {
      if (x.TIPO === 'VENTA') return { numero: txt_(x.NUMERO), estado: txt_(x.ESTADO), total: num_(x.TOTAL_USD) };
      x = txt_(x.CONVERTIDA_EN) ? porNumero[txt_(x.CONVERTIDA_EN)] : null;
    }
    return null;
  };
  const conPagos = filtro.tipo === 'VENTA';
  const lista = todasNotas.filter(function (n) {
    if (!visibleSede_(ses, txt_(n.SEDE)) || (filtro.sede && n.SEDE !== filtro.sede)) return false;
    if (!todas && !notaVisible_(ses, n, cobranza)) return false;
    if (filtro.tipo && n.TIPO !== filtro.tipo) return false;
    if (filtro.estado && n.ESTADO !== filtro.estado) return false;
    if (filtro.clienteId && num_(n.CLIENTE_ID) !== num_(filtro.clienteId)) return false;
    const f = fecha_(n.FECHA);
    if (desde && f < desde) return false;
    if (hasta && f > hasta) return false;
    if (filtro.verificada === 'SI' && !txt_(n.VERIFICADA_POR)) return false;
    if (filtro.verificada === 'NO' && txt_(n.VERIFICADA_POR)) return false;
    if (!conPagos && t.length) {
      const texto = normBusqueda_(txt_(n.NUMERO) + ' ' + txt_(n.CLIENTE_DOC) + ' ' + txt_(n.CLIENTE_NOMBRE) + ' ' + txt_(n.VEHICULO) + ' ' + txt_(n.VENDEDOR));
      if (!t.every(function (x) { return texto.indexOf(x) >= 0; })) return false;
    }
    return true;
  });
  if (!conPagos) {
    return lista.sort(function (a, b) { return num_(b.ID) - num_(a.ID); }).slice(0, 400).map(function (n) {
      const r = notaResumen_(n, verCostos);
      if (filtro.tipo === 'PRESUPUESTO') r.venta = ventaDe(n);
      return r;
    });
  }
  // Notas de entrega: con sus pagos (método, banco, referencia), montos en $ y en Bs, y la marca de conciliación verificada.
  // La búsqueda mira cualquier campo: número, cliente, vehículo, vendedor, estado, tipo de precio, métodos, bancos, referencias y montos.
  const pagos = pagosDeNotas_(lista);
  const r = [];
  lista.sort(function (a, b) { return num_(b.ID) - num_(a.ID); }).some(function (n) {
    const x = notaResumen_(n, verCostos);
    resumenCobro_(x, n, pagos[num_(n.ID)] || []);
    if (filtro.metodo && !x.pagos.some(function (p) { return p.metodo === filtro.metodo; })) return false;
    if (t.length) {
      const texto = normBusqueda_([x.numero, x.fecha, x.clienteDoc, x.clienteNombre, x.vehiculo, x.vendedor, ESTADOS_NOTA_TXT[x.estado] || x.estado, x.tipoPrecio === 'P1' ? 'precio 1 divisas' : 'precio 2 bolivares',
        x.factura, x.verificadaPor].concat(x.pagos.map(function (p) { return p.nombre + ' ' + p.banco + ' ' + p.referencia + ' ' + montoBusqueda_(p.monto); }),
        [x.total, x.totalBs, x.cobrado, x.cobradoBs, x.saldo].map(montoBusqueda_)).join(' '));
      if (!t.every(function (y) { return texto.indexOf(y) >= 0; })) return false;
    }
    r.push(x);
    return r.length >= 400;
  });
  return r;
}

const ESTADOS_NOTA_TXT = { PAGADA: 'Pagada', CREDITO: 'A crédito', ANULADA: 'Anulada' };
/** Un monto como se escribe al buscar: 1234.5 → «1234.50 1234,50 1.234,50». */
function montoBusqueda_(v) {
  const s = num_(v).toFixed(2);
  const ent = s.split('.')[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return s + ' ' + s.replace('.', ',') + ' ' + ent + ',' + s.split('.')[1];
}

/** Pagos activos de un grupo de notas, en una sola pasada por las hojas de pagos: {notaId: [filas]}. */
function pagosDeNotas_(notas) {
  const ids = {};
  notas.forEach(function (n) { ids[num_(n.ID)] = true; });
  const r = {};
  Repo.anuales('PAGOS').forEach(function (h) {
    Repo.filas(h).forEach(function (p) {
      const id = num_(p.NOTA_ID);
      if (!ids[id] || txt_(p.ESTADO) !== 'ACTIVO') return;
      (r[id] = r[id] || []).push(p);
    });
  });
  return r;
}

/** Agrega a la nota lo cobrado en $ y en Bs, el saldo en Bs y sus pagos (método, banco y referencia). */
function resumenCobro_(x, n, pagos) {
  const metodos = {};
  metodosPago_().forEach(function (m) { metodos[m.codigo] = m; });
  const tasa = num_(n.TASA) || num_(n.TASA_BCV);
  x.totalBs = num_(n.TOTAL_BS) || redondear_(x.total * tasa);
  x.pagos = pagos.map(function (p) {
    const m = metodos[txt_(p.METODO)] || { nombre: txt_(p.METODO) };
    const bs = txt_(p.MONEDA) === 'BS';
    return { metodo: txt_(p.METODO), nombre: m.nombre, moneda: bs ? 'BS' : 'USD', monto: num_(p.MONTO), usd: num_(p.MONTO_USD), tipo: txt_(p.TIPO),
      montoBs: bs ? num_(p.MONTO) : redondear_(num_(p.MONTO_USD) * tasa), banco: txt_(p.BANCO) || txt_(p.CUENTA) || txt_(p.TERMINAL), referencia: txt_(p.REFERENCIA), fecha: fechaTxt_(p.FECHA) };
  });
  const anulada = x.estado === 'ANULADA';
  x.cobrado = anulada ? 0 : redondear_(x.total - x.saldo);
  // En Bs: lo que de verdad entró en bolívares, y lo pagado en divisas a la tasa de la nota; sin el vuelto ni el flete o delivery cobrados aparte.
  const recibidoBs = x.pagos.reduce(function (s, p) { return s + p.montoBs; }, 0), recibido = x.pagos.reduce(function (s, p) { return s + p.usd; }, 0);
  x.cobradoBs = anulada ? 0 : recibido > 0 ? redondear_(recibidoBs * Math.min(1, x.cobrado / recibido)) : 0;
  x.saldoBs = redondear_(x.saldo * tasa);
  x.verificadaPor = txt_(n.VERIFICADA_POR);
  x.verificadaEl = fechaTxt_(n.VERIFICADA_EL);
  return x;
}

/** Marca (o desmarca) notas de entrega como «conciliación verificada»: quien revisa que el cobro llegó al banco o a la caja. */
function marcarNotasVerificadas(token, ids, valor) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['conciliar', 'bancos', 'caja_supervisar']);
  asegurarE11_();
  ids = (ids || []).map(num_).filter(Boolean);
  if (!ids.length) throw new Error('Elige las notas.');
  return conLock_(function () {
    let n = 0;
    ids.forEach(function (id) {
      const x = Repo.buscar('NOTAS', 'ID', id);
      if (!x || x.TIPO !== 'VENTA' || !visibleSede_(ses, txt_(x.SEDE))) return;
      if (valor && !txt_(x.VERIFICADA_POR)) { Repo.actualizar('NOTAS', x._fila, { VERIFICADA_POR: ses.usuario, VERIFICADA_EL: new Date() }); n++; }
      if (!valor && txt_(x.VERIFICADA_POR)) { Repo.actualizar('NOTAS', x._fila, { VERIFICADA_POR: '', VERIFICADA_EL: '' }); n++; }
    });
    auditar_(ses, 'VENTAS', valor ? 'NOTAS_VERIFICADAS' : 'NOTAS_SIN_VERIFICAR', '', { notas: ids, cambiadas: n });
    return { cambiadas: n };
  });
}

/**
 * Sin "venta_ver": pedidos en espera y presupuestos de sus tiendas (de cualquier vendedor), las ventas del día de sus tiendas
 * y, con cobranza, las notas a crédito.
 */
function notaVisible_(ses, n, cobranza) {
  if (!tieneSede_(ses, txt_(n.SEDE))) return false;
  if (n.TIPO !== 'VENTA') return true;
  if (cobranza && n.ESTADO === 'CREDITO') return true;
  return diaISO_(fecha_(n.FECHA)) === diaISO_(new Date());
}

function nota_(id) {
  const n = Repo.buscar('NOTAS', 'ID', num_(id));
  if (!n) throw new Error('La nota no existe.');
  return n;
}

function getNota(token, id) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['venta_crear', 'venta_ver', 'cxc']);
  const n = nota_(id);
  if (!visibleSede_(ses, txt_(n.SEDE))) throw new Error('No tienes acceso a la tienda ' + n.SEDE + '.');
  if (!puede_(ses, 'venta_ver') && !notaVisible_(ses, n, puede_(ses, 'cxc')) && txt_(n.VENDEDOR) !== ses.usuario) throw new Error('Solo puedes ver las notas de hoy de tu tienda.');
  const verCostos = puede_(ses, 'ver_costos');
  const r = notaResumen_(n, verCostos);
  const det = Repo.buscarTodos('NOTAS_DET', 'NOTA_ID', num_(id));
  const info = itemsPorId_(det.map(function (d) { return d.ITEM_ID; }));
  r.items = det.map(function (d) {
    const it = info[String(num_(d.ITEM_ID))] || { art: {} };
    const o = { itemId: num_(d.ITEM_ID), codigoInterno: txt_(it.CODIGO_INTERNO), proveedor: txt_(it.PROVEEDOR), codigoProveedor: txt_(it.CODIGO_PROVEEDOR),
      descripcion: txt_(it.art.DESCRIPCION), aplicacion: txt_(it.art.APLICACION), cantidad: num_(d.CANTIDAD), precio1: num_(d.PRECIO_1),
      precio2: num_(d.PRECIO_2), descPct: num_(d.DESC_PCT), totalP1: num_(d.TOTAL_P1), totalP2: num_(d.TOTAL_P2), precioLista: num_(d.PRECIO_LISTA),
      devuelta: num_(d.DEVUELTA), origen: txt_(d.ORIGEN), valorUnit: redondear_(valorLinea_(d, n).valor, 4) };
    if (verCostos) { o.costo1 = num_(d.COSTO_1); o.costo2 = num_(d.COSTO_2); }
    return o;
  });
  r.pagos = pagosDe_('NOTA_ID', num_(id)).map(function (p) {
    return { id: num_(p.ID), fecha: fechaTxt_(p.FECHA), tipo: txt_(p.TIPO), metodo: txt_(p.METODO), grupo: txt_(p.GRUPO), moneda: txt_(p.MONEDA),
      monto: num_(p.MONTO), tasa: num_(p.TASA), usd: num_(p.MONTO_USD), referencia: txt_(p.REFERENCIA), banco: txt_(p.BANCO), terminal: txt_(p.TERMINAL),
      remitente: txt_(p.REMITENTE), proveedor: txt_(p.PROVEEDOR), cuenta: txt_(p.CUENTA), estado: txt_(p.ESTADO), usuario: txt_(p.USUARIO) };
  }).sort(function (a, b) { return a.id - b.id; });
  const s = sedes_().find(function (x) { return x.codigo === txt_(n.SEDE); }) || {};
  r.sedeNombre = s.nombre || ''; r.sedeRazon = s.razon || ''; r.sedeRif = s.rif || ''; r.sedeDireccion = s.direccion || '';
  r.empresa = config_('EMPRESA_NOMBRE', 'Repuestos Chinos');
  const fac = facturaDeNota_(n.ID);
  r.facturaDet = fac ? facturaObj_(fac) : null;
  r.postventa = Repo.buscarTodos('DEVOLUCIONES', 'NOTA_ID', num_(id)).map(postventaObj_);
  if (r.clienteId) { const c = Repo.buscar('CLIENTES', 'ID', r.clienteId); if (c) r.cliente = clienteObj_(c, deudasClientes_()); }
  return r;
}

/* ───────────── Cobranza: abonos, anticipos y anulación ───────────── */

/** Abono a una nota a crédito. La deuda está en $ a Precio 2: un abono en Bs se convierte a la tasa del día. */
function abonarNota(token, id, pagos, autorizacionFavor, opc) {
  opc = opc || {};
  const ses = sesion_(token);
  exigir_(ses, 'cxc');
  const autF = leerAutorizacion_(ses, autorizacionFavor, 'SALDO_OTRA_TIENDA');
  return conLock_(function () {
    const n = nota_(id);
    const lista = normalizarPagos_(pagos, tasaNota_(n));
    if (!lista.length) throw new Error('Indica el monto del abono.');
    if (n.ESTADO !== 'CREDITO') throw new Error('La nota ' + n.NUMERO + ' no tiene saldo por cobrar.');
    exigirSede_(ses, txt_(n.SEDE));
    ses.sede = txt_(n.SEDE);
    // Un abono solo con pagos sin notificar no pasa por la caja (el dinero ya está en el banco).
    const caja = lista.every(function (p) { return p.psnId; }) ? null : exigirCaja_(ses, txt_(n.SEDE));
    const monto = lista.reduce(function (s, p) { return s + p.usd; }, 0);
    const saldo = num_(n.SALDO_USD);
    // «Cuadrar» con un pago sin notificar: la nota se cierra con lo recibido si la diferencia es pequeña (+ se cobró menos, − se cobró más).
    const ajuste = opc.cuadrar ? ajusteCuadre_(lista, num_(n.TOTAL_USD), redondear_(saldo - monto)) : 0;
    if (monto > saldo + TOL_COBRO && !(ajuste < 0)) throw new Error('El abono ($ ' + monto.toFixed(2) + ') supera el saldo ($ ' + saldo.toFixed(2) + ').');
    const usoFavor = lista.filter(function (p) { return p.tipo === 'SALDO_FAVOR'; }).reduce(function (s, p) { return s + p.usd; }, 0);
    if (usoFavor > 0) exigirSaldoTienda_(n.CLIENTE_ID, usoFavor, txt_(n.SEDE), autF);
    insertarPagos_(ses, lista, { ID: num_(n.ID), NUMERO: n.NUMERO, SEDE: n.SEDE, CLIENTE_ID: n.CLIENTE_ID, CAJA_ID: caja ? num_(caja.ID) : '' }, 'ABONO');
    if (usoFavor > 0) moverSaldoFavor_(ses, n.CLIENTE_ID, -usoFavor, 'USO', n.NUMERO, 'Abono', { sede: txt_(n.SEDE), autorizo: autF && autF.usuario });
    if (usoFavor > 0) gastarAutorizacion_(autF);
    let nuevo = redondear_(saldo - monto - ajuste);
    if (nuevo < TOL_COBRO) nuevo = 0;
    const cambios = { SALDO_USD: nuevo, PAGADO_USD: redondear_(num_(n.PAGADO_USD) + monto), ESTADO: nuevo > 0 ? 'CREDITO' : 'PAGADA', FECHA_COBRO: nuevo > 0 ? '' : new Date() };
    if (ajuste) {
      const total = redondear_(num_(n.TOTAL_USD) - ajuste);
      Object.assign(cambios, { TOTAL_USD: total, TOTAL_BS: redondear_(total * num_(n.TASA)), UTILIDAD_REAL: redondear_(num_(n.UTILIDAD_REAL) - ajuste),
        AJUSTE_CUADRE_USD: redondear_(num_(n.AJUSTE_CUADRE_USD) + ajuste) });
    }
    Repo.actualizar('NOTAS', n._fila, cambios);
    auditar_(ses, 'CXC', 'ABONO', n.NUMERO, { monto: redondear_(monto), saldo: nuevo, ajusteCuadre: ajuste });
    return { numero: n.NUMERO, abono: redondear_(monto), saldo: nuevo, ajusteCuadre: ajuste };
  });
}

/** Anticipo de un cliente: el dinero queda como saldo a favor para usarlo en otra compra. */
function registrarAnticipo(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'cxc');
  datos = datos || {};
  const sede = txt_(datos.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const lista = normalizarPagos_(datos.pagos, num_(tasaActual_().usada));
  if (!lista.length) throw new Error('Indica el monto del anticipo.');
  if (lista.some(function (p) { return p.tipo === 'SALDO_FAVOR'; })) throw new Error('Un anticipo no se paga con saldo a favor.');
  if (lista.some(function (p) { return p.psnId; })) throw new Error('Para dejar un pago sin notificar como saldo a favor usa «Pasar a saldo a favor» en Pagos sin notificar.');
  const obs = txt_(datos.observacion);
  if (obs.length < 5) throw new Error('Escribe en la observación para qué es el anticipo.');
  const aut = leerAutorizacion_(ses, datos.autorizacion, 'ANTICIPO');
  if (!aut) throw new Error('El anticipo requiere la aprobación de un administrador o gerente: pide su usuario y clave.');
  const caja = exigirCaja_(ses, sede);
  return conLock_(function () {
    const c = clienteFila_(datos.clienteId);
    const numero = correlativo_('AN', sede);
    const monto = redondear_(lista.reduce(function (s, p) { return s + p.usd; }, 0));
    insertarPagos_(ses, lista, { NUMERO: numero, SEDE: sede, CLIENTE_ID: num_(c.ID), CAJA_ID: num_(caja.ID) }, 'ANTICIPO');
    moverSaldoFavor_(ses, c.ID, monto, 'ANTICIPO', numero, obs + ' · aprobó ' + aut.usuario, { sede: sede });
    auditar_(ses, 'CXC', 'ANTICIPO', numero, { cliente: c.TIPO_DOC + '-' + c.DOCUMENTO, monto: monto, aprobo: aut.usuario, observacion: obs });
    gastarAutorizacion_(aut);
    return { numero: numero, monto: monto, saldoFavor: redondear_(num_(c.SALDO_FAVOR) + monto), aprobo: aut.usuario };
  });
}

/**
 * Anula una nota. Venta: devuelve la mercancía, anula sus pagos y revierte el saldo a favor usado o generado.
 * Presupuesto o pedido en espera: lo descarta (libera lo apartado).
 */
function anularNota(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_crear');
  motivo = txt_(motivo);
  return conLock_(function () {
    const n = nota_(id);
    exigirSede_(ses, txt_(n.SEDE));
    ses.sede = txt_(n.SEDE);
    const venta = n.ESTADO === 'PAGADA' || n.ESTADO === 'CREDITO';
    if (!venta && ['PRESUPUESTO', 'EN_ESPERA'].indexOf(n.ESTADO) < 0) throw new Error('La nota ' + n.NUMERO + ' no se puede anular (' + n.ESTADO + ').');
    if (venta || txt_(n.VENDEDOR) !== ses.usuario) exigir_(ses, 'venta_anular');
    if (venta && motivo.length < 5) throw new Error('Explica el motivo de la anulación.');
    if (venta && txt_(n.FACTURA)) throw new Error('La nota ' + n.NUMERO + ' tiene la factura ' + n.FACTURA + ': anula primero la factura.');
    if (venta && Repo.buscarTodos('DEVOLUCIONES', 'NOTA_ID', num_(n.ID)).length) throw new Error('La nota ' + n.NUMERO + ' tiene devoluciones o cambios: ya no se puede anular. Usa una devolución.');
    let devolucion = null, cajaDev = null;
    if (venta) {
      // Primero se valida todo; después se escribe (las hojas no deshacen cambios a medias).
      const pagos = pagosDe_('NOTA_ID', num_(n.ID)).filter(function (p) { return p.ESTADO === 'ACTIVO'; });
      const usado = pagos.filter(function (p) { return txt_(p.METODO) === 'SALDO_FAVOR'; }).reduce(function (s, p) { return s + num_(p.MONTO_USD); }, 0);
      const vueltoFavor = n.VUELTO_DESTINO === 'SALDO_FAVOR' ? num_(n.VUELTO_USD) : 0;
      if (num_(n.CLIENTE_ID) && vueltoFavor > usado + TOL_COBRO) {
        const c = clienteFila_(n.CLIENTE_ID);
        if (num_(c.SALDO_FAVOR) + usado < vueltoFavor - TOL_COBRO) {
          throw new Error('No se puede anular: el vuelto de $ ' + vueltoFavor.toFixed(2) + ' que quedó a favor de ' + c.NOMBRE + ' ya se usó (le quedan $ ' + num_(c.SALDO_FAVOR).toFixed(2) + ').');
        }
      }
      const idsPago = pagos.map(function (p) { return num_(p.ID); });
      const aplicado = Repo.filas('CXP_ABONOS').find(function (x) { return num_(x.PAGO_ID) && txt_(x.ESTADO) === 'ACTIVO' && idsPago.indexOf(num_(x.PAGO_ID)) >= 0; });
      if (aplicado) throw new Error('El Zelle de esta venta ya se abonó a la compra ' + aplicado.DOCUMENTO + ' del proveedor (' + aplicado.NUMERO + '): no se puede anular.');
      devolucion = devolucionEfectivo_(n, pagos);
      if (devolucion.USD > 0 || devolucion.BS > 0) {
        cajaDev = exigirCaja_(ses, txt_(n.SEDE));
        const e = estadoCaja_(cajaDev);
        MONEDAS_CAJA.forEach(function (k) {
          if (devolucion[k] > e.esperado[k] + TOL_CAJA) throw new Error('Hay que devolver ' + (k === 'USD' ? '$ ' : 'Bs ') + devolucion[k].toFixed(2) + ' en efectivo y en tu caja hay ' + e.esperado[k].toFixed(2) + '.');
        });
      }
      exigirNoConciliado_(pagos.map(function (p) { return 'PG:' + num_(p.ID); }));
      const det = Repo.buscarTodos('NOTAS_DET', 'NOTA_ID', num_(n.ID));
      moverStock_(det.map(function (d) {
        return { itemId: num_(d.ITEM_ID), almacen: txt_(n.SEDE), cantidad: num_(d.CANTIDAD), tipo: 'VENTA_ANULADA', documento: n.NUMERO, costo: num_(d.COSTO_1), obs: motivo };
      }), ses);
      pagos.forEach(function (p) { Repo.actualizar(p._hoja, p._fila, { ESTADO: 'ANULADO' }); });
      revertirPagosSN_(ses, n.NUMERO);
      if (cajaDev) {
        const movs = MONEDAS_CAJA.filter(function (k) { return devolucion[k] > 0; });
        const base = Repo.reservar('CAJA_MOV', movs.length);
        Repo.insertar('CAJA_MOV', movs.map(function (k, i) {
          return { ID: base + i + 1, CAJA_ID: num_(cajaDev.ID), FECHA: new Date(), SEDE: n.SEDE, TIPO: 'DEVOLUCION', MONEDA: k, MONTO: devolucion[k],
            MOTIVO: 'Anulación: ' + motivo, DOCUMENTO: n.NUMERO, USUARIO: ses.usuario, ESTADO: 'ACTIVO' };
        }));
      }
      if (num_(n.CLIENTE_ID)) {
        if (usado > 0) moverSaldoFavor_(ses, n.CLIENTE_ID, usado, 'ANULACION', n.NUMERO, 'Se devuelve el saldo a favor usado', { sede: txt_(n.SEDE), devolverUsoDe: n.NUMERO });
        if (vueltoFavor > 0) moverSaldoFavor_(ses, n.CLIENTE_ID, -vueltoFavor, 'ANULACION', n.NUMERO, 'Se revierte el vuelto dejado a favor', { sede: txt_(n.SEDE), libre: true });
      }
    }
    Repo.actualizar('NOTAS', n._fila, { ESTADO: 'ANULADA', SALDO_USD: 0, ANULADA_POR: ses.usuario, MOTIVO_ANULACION: motivo });
    auditar_(ses, 'VENTAS', 'ANULAR', n.NUMERO, { estadoAnterior: n.ESTADO, motivo: motivo });
    return { numero: n.NUMERO, devolverUsd: venta ? redondear_(num_(n.PAGADO_USD)) : 0, devolucionCaja: devolucion, caja: cajaDev ? cajaDev.NUMERO : '' };
  });
}

/** Cuentas por cobrar: notas a crédito con saldo, de la más vencida a la más reciente. */
function listarCxc(token, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'cxc');
  return Repo.filas('NOTAS').filter(function (n) {
    return n.ESTADO === 'CREDITO' && visibleSede_(ses, txt_(n.SEDE)) && (!sede || n.SEDE === sede);
  }).map(function (n) { return notaResumen_(n, false); })
    .sort(function (a, b) { return (b.diasVencida === null ? -9999 : b.diasVencida) - (a.diasVencida === null ? -9999 : a.diasVencida); });
}

/** Usuarios activos que venden en una tienda (para asignar la venta al cobrarla). */
function vendedoresSede_(sede) {
  const roles = roles_();
  return Repo.filas('USUARIOS').filter(function (u) {
    if (!bool_(u.ACTIVO)) return false;
    const p = permisosRoles_(u.ROL);
    if (p.indexOf('*') < 0 && p.indexOf('venta_crear') < 0) return false;
    const s = txt_(u.SEDES);
    return s === '*' || !s || s.split(',').map(function (x) { return x.trim(); }).indexOf(sede) >= 0;
  }).map(function (u) { return { usuario: txt_(u.USUARIO).toUpperCase(), nombre: txt_(u.NOMBRE) }; })
    .sort(function (a, b) { return a.nombre.localeCompare(b.nombre); });
}

function listarVendedores(token, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_crear');
  sede = txt_(sede);
  exigirSede_(ses, sede);
  return vendedoresSede_(sede);
}
