/**
 * ERP Repuestos Chinos v2 — Reportes (Fase 4): ventas por día, mes y año; métodos de pago;
 * utilidad por artículo, proveedor y vendedor; devoluciones, cambios, pérdidas y garantías.
 *
 * Venta neta = total de las notas (fecha de la venta) + diferencias de devoluciones y cambios (fecha del documento).
 * Los montos van en dólares; la utilidad solo se envía a quien tiene "ver_costos".
 */

function rangoReporte_(filtro) {
  const hoy = diaISO_(new Date());
  const desde = txt_(filtro.desde) || hoy.slice(0, 8) + '01';
  const hasta = txt_(filtro.hasta) || hoy;
  if (desde > hasta) throw new Error('La fecha "desde" es posterior a "hasta".');
  return { desde: desde, hasta: hasta, dentro: function (f) { const d = diaISO_(f); return d >= desde && d <= hasta; } };
}

function claveSede_(ses, filtro) {
  const sede = txt_(filtro.sede);
  if (sede && !visibleSede_(ses, sede)) throw new Error('No tienes acceso a ' + sede + '.');
  return function (s) { s = txt_(s); return sede ? s === sede : visibleSede_(ses, s); };
}

const notaVendida_ = function (n) { return n.TIPO === 'VENTA' && (n.ESTADO === 'PAGADA' || n.ESTADO === 'CREDITO'); };

/** filtro {sede, desde, hasta, agrupar: DIA | MES | ANIO} */
function reporteVentas(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'reportes');
  filtro = filtro || {};
  const R = rangoReporte_(filtro), enSede = claveSede_(ses, filtro);
  const largo = { DIA: 10, MES: 7, ANIO: 4 }[txt_(filtro.agrupar)] || 10;
  const semana = txt_(filtro.agrupar) === 'SEMANA';
  const verU = puede_(ses, 'ver_costos');
  const filas = {}, sedes = {};
  const fila = function (f) {
    const k = semana ? lunesDe_(f) : diaISO_(f).slice(0, largo);
    return filas[k] = filas[k] || { periodo: k, notas: 0, bruto: 0, ajustes: 0, divisas: 0, utilidad: 0, devoluciones: 0, credito: 0, porCobrar: 0, fletes: 0, porSede: {} };
  };
  Repo.filas('NOTAS').forEach(function (n) {
    if (!notaVendida_(n) || !enSede(n.SEDE) || !R.dentro(n.FECHA)) return;
    const x = fila(n.FECHA), s = txt_(n.SEDE);
    x.fletes += num_(n.FLETE_USD); // flete cobrado al cliente: ingreso de la tienda, fuera de la venta
    x.notas++; x.bruto += num_(n.TOTAL_USD); x.divisas += num_(n.FRACCION_DIVISA) * num_(n.TOTAL_P1); x.utilidad += num_(n.UTILIDAD_REAL) - num_(n.IVA_USD);
    // Las ventas a crédito entran como venta el día de la nota; lo que falta cobrar alimenta la caja o los bancos al abonarse.
    if (txt_(n.CONDICION) === 'CREDITO') { x.credito += num_(n.TOTAL_USD); x.porCobrar += num_(n.SALDO_USD); }
    x.porSede[s] = (x.porSede[s] || 0) + num_(n.TOTAL_USD); sedes[s] = true;
  });
  Repo.filas('DEVOLUCIONES').forEach(function (d) {
    if (!num_(d.ID) || !enSede(d.SEDE) || !R.dentro(d.FECHA)) return;
    const x = fila(d.FECHA), s = txt_(d.SEDE);
    x.ajustes += num_(d.DIFERENCIA); x.utilidad += num_(d.UTILIDAD_DELTA); x.devoluciones++;
    x.porSede[s] = (x.porSede[s] || 0) + num_(d.DIFERENCIA); sedes[s] = true;
  });
  const tot = { notas: 0, bruto: 0, ajustes: 0, neto: 0, divisas: 0, utilidad: 0, devoluciones: 0, credito: 0, porCobrar: 0, fletes: 0, porSede: {} };
  const lista = Object.keys(filas).sort().map(function (k) {
    const x = filas[k];
    x.neto = redondear_(x.bruto + x.ajustes);
    ['bruto', 'ajustes', 'divisas', 'utilidad', 'credito', 'porCobrar', 'fletes'].forEach(function (c) { x[c] = redondear_(x[c]); });
    x.pctDivisas = x.bruto ? redondear_(x.divisas / x.bruto * 100, 1) : 0;
    Object.keys(x.porSede).forEach(function (s) { x.porSede[s] = redondear_(x.porSede[s]); tot.porSede[s] = redondear_((tot.porSede[s] || 0) + x.porSede[s]); });
    ['notas', 'bruto', 'ajustes', 'neto', 'divisas', 'utilidad', 'devoluciones', 'credito', 'porCobrar', 'fletes'].forEach(function (c) { tot[c] += x[c]; });
    if (!verU) delete x.utilidad;
    return x;
  });
  ['bruto', 'ajustes', 'neto', 'divisas', 'utilidad', 'credito', 'porCobrar', 'fletes'].forEach(function (c) { tot[c] = redondear_(tot[c]); });
  tot.pctDivisas = tot.bruto ? redondear_(tot.divisas / tot.bruto * 100, 1) : 0;
  tot.margen = tot.neto ? redondear_(tot.utilidad / tot.neto * 100, 1) : 0;
  if (!verU) { delete tot.utilidad; delete tot.margen; }
  return { desde: R.desde, hasta: R.hasta, filas: lista, totales: tot, sedes: Object.keys(sedes).sort(), verUtilidad: verU };
}

/** Lo que entró por cada método de pago y lo que salió de las cajas. filtro {sede, desde, hasta} */
function reporteMetodos(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'reportes');
  filtro = filtro || {};
  const R = rangoReporte_(filtro), enSede = claveSede_(ses, filtro);
  const nombres = {};
  metodosPago_().forEach(function (m) { nombres[m.codigo] = m; });
  const met = {};
  Repo.anuales('PAGOS').forEach(function (h) {
    Repo.filas(h).forEach(function (p) {
      if (p.ESTADO !== 'ACTIVO' || !enSede(p.SEDE) || !R.dentro(p.FECHA)) return;
      const k = txt_(p.METODO), m = nombres[k] || { nombre: k, grupo: txt_(p.GRUPO) };
      const x = met[k] = met[k] || { metodo: k, nombre: m.nombre, grupo: m.grupo, moneda: txt_(p.MONEDA) === 'BS' ? 'BS' : 'USD', n: 0, monto: 0, usd: 0, porTipo: {} };
      x.n++; x.monto += num_(p.MONTO); x.usd += num_(p.MONTO_USD);
      const t = txt_(p.TIPO) || 'VENTA';
      x.porTipo[t] = (x.porTipo[t] || 0) + num_(p.MONTO_USD);
    });
  });
  const salidas = { egresos: { USD: 0, BS: 0 }, devoluciones: { USD: 0, BS: 0 }, vueltos: { USD: 0, BS: 0 } };
  Repo.filas('CAJA_MOV').forEach(function (m) {
    if (m.ESTADO !== 'ACTIVO' || !enSede(m.SEDE) || !R.dentro(m.FECHA)) return;
    salidas[m.TIPO === 'DEVOLUCION' ? 'devoluciones' : 'egresos'][txt_(m.MONEDA) === 'BS' ? 'BS' : 'USD'] += num_(m.MONTO);
  });
  Repo.filas('NOTAS').forEach(function (n) {
    if (!notaVendida_(n) || !enSede(n.SEDE) || !R.dentro(n.FECHA) || txt_(n.VUELTO_DESTINO) !== 'ENTREGADO' || !(num_(n.VUELTO_USD) > 0)) return;
    if (txt_(n.VUELTO_MONEDA) === 'BS') salidas.vueltos.BS += num_(n.VUELTO_USD) * num_(n.TASA); else salidas.vueltos.USD += num_(n.VUELTO_USD);
  });
  Object.keys(salidas).forEach(function (k) { salidas[k].USD = redondear_(salidas[k].USD); salidas[k].BS = redondear_(salidas[k].BS); });
  const lista = Object.keys(met).map(function (k) {
    const x = met[k];
    x.monto = redondear_(x.monto); x.usd = redondear_(x.usd);
    Object.keys(x.porTipo).forEach(function (t) { x.porTipo[t] = redondear_(x.porTipo[t]); });
    return x;
  }).sort(function (a, b) { return b.usd - a.usd; });
  const total = redondear_(lista.reduce(function (s, x) { return s + x.usd; }, 0));
  lista.forEach(function (x) { x.pct = total ? redondear_(x.usd / total * 100, 1) : 0; });
  return { desde: R.desde, hasta: R.hasta, metodos: lista, total: total, salidas: salidas };
}

/** Utilidad real por artículo, proveedor o vendedor (unidades netas de devoluciones). filtro {sede, desde, hasta, por} */
function reporteUtilidad(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'reportes');
  exigir_(ses, 'ver_costos');
  filtro = filtro || {};
  const R = rangoReporte_(filtro), enSede = claveSede_(ses, filtro);
  const por = ['ARTICULO', 'PROVEEDOR', 'VENDEDOR'].indexOf(txt_(filtro.por)) >= 0 ? txt_(filtro.por) : 'ARTICULO';
  const notas = {};
  Repo.filas('NOTAS').forEach(function (n) { if (notaVendida_(n) && enSede(n.SEDE) && R.dentro(n.FECHA)) notas[num_(n.ID)] = n; });
  const det = Repo.filas('NOTAS_DET').filter(function (d) { return notas[num_(d.NOTA_ID)]; });
  const info = itemsPorId_(det.map(function (d) { return d.ITEM_ID; }));
  const g = {};
  det.forEach(function (d) {
    const n = notas[num_(d.NOTA_ID)], q = num_(d.CANTIDAD) - num_(d.DEVUELTA);
    if (q <= 0) return;
    const it = info[String(num_(d.ITEM_ID))] || { art: {} };
    const k = por === 'ARTICULO' ? String(num_(d.ITEM_ID)) : por === 'PROVEEDOR' ? txt_(it.PROVEEDOR) || '—' : txt_(n.VENDEDOR) || '—';
    const x = g[k] = g[k] || { clave: k, unidades: 0, venta: 0, costo: 0, notas: {} };
    if (por === 'ARTICULO') Object.assign(x, { codigoInterno: txt_(it.CODIGO_INTERNO), proveedor: txt_(it.PROVEEDOR), codigoProveedor: txt_(it.CODIGO_PROVEEDOR), descripcion: txt_(it.art.DESCRIPCION) });
    const v = valorLinea_(d, n);
    const sinIva = num_(n.IVA_USD) > 0 && num_(n.TOTAL_USD) > 0 ? 1 - num_(n.IVA_USD) / num_(n.TOTAL_USD) : 1;
    v.valor *= sinIva;
    x.unidades += q; x.venta += q * v.valor; x.costo += q * v.costo; x.notas[num_(n.ID)] = true;
  });
  const lista = Object.keys(g).map(function (k) {
    const x = g[k];
    x.venta = redondear_(x.venta); x.costo = redondear_(x.costo); x.utilidad = redondear_(x.venta - x.costo);
    x.margen = x.venta ? redondear_(x.utilidad / x.venta * 100, 1) : 0;
    x.notas = Object.keys(x.notas).length;
    return x;
  }).sort(function (a, b) { return b.utilidad - a.utilidad; });
  const tot = { unidades: 0, venta: 0, costo: 0 };
  lista.forEach(function (x) { tot.unidades += x.unidades; tot.venta += x.venta; tot.costo += x.costo; });
  tot.venta = redondear_(tot.venta); tot.costo = redondear_(tot.costo); tot.utilidad = redondear_(tot.venta - tot.costo);
  tot.margen = tot.venta ? redondear_(tot.utilidad / tot.venta * 100, 1) : 0;
  return { desde: R.desde, hasta: R.hasta, por: por, filas: lista.slice(0, 500), total: lista.length, totales: tot };
}

/** Devoluciones, cambios y modificaciones; pérdidas (piezas dañadas, ajustes y garantías rechazadas) y garantías. */
function reportePostventa(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'reportes');
  filtro = filtro || {};
  const R = rangoReporte_(filtro), enSede = claveSede_(ses, filtro);
  const verC = puede_(ses, 'ver_costos');
  const docs = Repo.filas('DEVOLUCIONES').filter(function (d) { return num_(d.ID) && enSede(d.SEDE) && R.dentro(d.FECHA); });
  const porTipo = {};
  docs.forEach(function (d) {
    const t = txt_(d.TIPO);
    const x = porTipo[t] = porTipo[t] || { tipo: t, nombre: TIPOS_POSTVENTA[t] || t, n: 0, devuelto: 0, entregado: 0, favor: 0, reintegro: 0, rebaja: 0 };
    x.n++; x.devuelto += num_(d.VALOR_DEVUELTO); x.entregado += num_(d.VALOR_ENTREGADO); x.favor += num_(d.SALDO_FAVOR); x.reintegro += num_(d.REINTEGRO_USD); x.rebaja += num_(d.REBAJA_DEUDA);
  });
  Object.keys(porTipo).forEach(function (k) { ['devuelto', 'entregado', 'favor', 'reintegro', 'rebaja'].forEach(function (c) { porTipo[k][c] = redondear_(porTipo[k][c]); }); });

  // Pérdidas: piezas dañadas de clientes, ajustes aprobados de clase PERDIDA y garantías rechazadas.
  const perdidas = [];
  const ids = {};
  docs.forEach(function (d) { ids[num_(d.ID)] = d; });
  const detPer = Repo.filas('DEVOLUCIONES_DET').filter(function (x) { return ids[num_(x.DEVOLUCION_ID)] && x.SENTIDO === 'DEVUELTO'; });
  const info = itemsPorId_(detPer.map(function (x) { return x.ITEM_ID; }));
  const destinos = { INVENTARIO: 0, PERDIDA: 0, GARANTIA: 0 };
  detPer.forEach(function (x) {
    destinos[txt_(x.DESTINO)] = (destinos[txt_(x.DESTINO)] || 0) + num_(x.CANTIDAD);
    if (x.DESTINO !== 'PERDIDA') return;
    const d = ids[num_(x.DEVOLUCION_ID)], it = info[String(num_(x.ITEM_ID))] || { art: {} };
    perdidas.push({ fecha: fechaTxt_(d.FECHA), sede: txt_(d.SEDE), origen: 'Pieza dañada de cliente', documento: txt_(d.NUMERO), detalle: txt_(it.CODIGO_INTERNO) + ' · ' + txt_(it.art.DESCRIPCION),
      cantidad: num_(x.CANTIDAD), costo: num_(x.CANTIDAD) * num_(x.COSTO_UNIT) });
  });
  Repo.filas('AJUSTES').forEach(function (a) {
    if (a.ESTADO !== 'APROBADO' || txt_(a.CLASE) !== 'PERDIDA' || !enSede(a.SEDE) || !R.dentro(a.FECHA_RESUELTO || a.FECHA)) return;
    perdidas.push({ fecha: fechaTxt_(a.FECHA_RESUELTO || a.FECHA), sede: txt_(a.SEDE), origen: 'Ajuste: ' + txt_(a.MOTIVO), documento: 'AJ-' + num_(a.ID), detalle: txt_(a.JUSTIFICACION),
      cantidad: null, costo: Math.abs(num_(a.TOTAL_COSTO)) });
  });
  const gars = Repo.filas('GARANTIAS').filter(function (g) { return num_(g.ID) && enSede(g.SEDE); });
  gars.forEach(function (g) {
    if (g.ESTADO !== 'RECHAZADA' || !R.dentro(g.FECHA_RESUELTO)) return;
    perdidas.push({ fecha: fechaTxt_(g.FECHA_RESUELTO), sede: txt_(g.SEDE), origen: 'Garantía rechazada · ' + txt_(g.PROVEEDOR), documento: txt_(g.DOCUMENTO), detalle: txt_(g.OBSERVACION),
      cantidad: num_(g.CANTIDAD), costo: num_(g.CANTIDAD) * num_(g.COSTO) });
  });
  const abiertas = gars.filter(function (g) { return ['PENDIENTE', 'ENVIADA'].indexOf(g.ESTADO) >= 0; });
  const garantias = {
    abiertas: abiertas.length, unidadesAbiertas: abiertas.reduce(function (s, g) { return s + num_(g.CANTIDAD); }, 0),
    costoAbiertas: redondear_(abiertas.reduce(function (s, g) { return s + num_(g.CANTIDAD) * num_(g.COSTO); }, 0)),
    repuestas: gars.filter(function (g) { return g.ESTADO === 'REPUESTA' && R.dentro(g.FECHA_RESUELTO); }).length,
    reconocido: redondear_(gars.filter(function (g) { return g.ESTADO === 'NOTA_CREDITO' && R.dentro(g.FECHA_RESUELTO); }).reduce(function (s, g) { return s + num_(g.MONTO_RECONOCIDO); }, 0)),
  };
  perdidas.forEach(function (p) { p.costo = redondear_(p.costo); if (!verC) delete p.costo; });
  if (!verC) delete garantias.costoAbiertas;
  return {
    desde: R.desde, hasta: R.hasta, documentos: docs.map(postventaObj_).sort(function (a, b) { return b.id - a.id; }),
    porTipo: Object.keys(porTipo).map(function (k) { return porTipo[k]; }), destinos: destinos,
    perdidas: perdidas, totalPerdidas: verC ? redondear_(perdidas.reduce(function (s, p) { return s + p.costo; }, 0)) : undefined,
    garantias: garantias, verCostos: verC,
  };
}

/* ───────────── Ventas perdidas (artículos agotados que pidieron los clientes) ───────────── */

/** Clave para agrupar las ventas perdidas de productos que no están en el catálogo (texto libre). */
function clavePerdida_(v) {
  const n = function (x) { return txt_(x).toUpperCase().replace(/[^A-Z0-9Ñ]+/g, ' ').trim(); };
  return num_(v.ITEM_ID) ? 'I:' + num_(v.ITEM_ID) : 'T:' + (n(v.REFERENCIA) || (n(v.DESCRIPCION) + '|' + n(v.VEHICULO)));
}

/**
 * datos {sede, itemId, cantidad, cliente, observacion}. v3.7: si el producto no está en el catálogo, itemId = 0 y se
 * envían descripcion (obligatoria), vehiculo y referencia (código o número de parte, si el cliente lo trae).
 */
function registrarVentaPerdida(token, datos) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['venta_crear', 'buscar']);
  datos = datos || {};
  const sede = txt_(datos.sede);
  exigirSede_(ses, sede);
  const id = num_(datos.itemId), q = Math.max(1, Math.floor(num_(datos.cantidad) || 1));
  const fila = { ID: 0, FECHA: new Date(), SEDE: sede, ITEM_ID: id, CANTIDAD: q, CLIENTE: txt_(datos.cliente).toUpperCase(),
    USUARIO: ses.usuario, OBSERVACION: txt_(datos.observacion) };
  if (id) {
    if (!itemsPorId_([id])[String(id)]) throw new Error('El artículo no existe.');
  } else {
    asegurarWhatsapp_();
    fila.DESCRIPCION = txt_(datos.descripcion).toUpperCase();
    fila.VEHICULO = txt_(datos.vehiculo).toUpperCase();
    fila.REFERENCIA = txt_(datos.referencia).toUpperCase();
    if (fila.DESCRIPCION.length < 3) throw new Error('Describe el repuesto que pidió el cliente.');
  }
  fila.ID = Repo.siguiente('VENTA_PERDIDA');
  Repo.insertar('VENTAS_PERDIDAS', [fila]);
  const clave = clavePerdida_(fila);
  const veces = Repo.filas('VENTAS_PERDIDAS').filter(function (v) { return num_(v.ID) && clavePerdida_(v) === clave; }).length;
  return { id: fila.ID, veces: veces, existencia: id ? existencia_(id, sede) : 0 };
}

/** Artículos pedidos y no vendidos: veces, unidades, tiendas y existencia actual. filtro {sede, desde, hasta} */
function reporteVentasPerdidas(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['reportes', 'compra_registrar', 'compra_ver']);
  filtro = filtro || {};
  const R = rangoReporte_(filtro), enSede = claveSede_(ses, filtro);
  const g = {};
  Repo.filas('VENTAS_PERDIDAS').forEach(function (v) {
    if (!num_(v.ID) || !enSede(v.SEDE) || !R.dentro(v.FECHA)) return;
    const k = clavePerdida_(v), s = txt_(v.SEDE), f = fecha_(v.FECHA);
    const x = g[k] = g[k] || { itemId: num_(v.ITEM_ID), veces: 0, unidades: 0, sedes: {}, porSede: {}, ultima: null, clientes: {},
      descripcion: txt_(v.DESCRIPCION), vehiculo: txt_(v.VEHICULO), referencia: txt_(v.REFERENCIA) };
    x.veces++; x.unidades += num_(v.CANTIDAD); x.sedes[s] = (x.sedes[s] || 0) + num_(v.CANTIDAD);
    const ps = x.porSede[s] = x.porSede[s] || { veces: 0, unidades: 0, ultima: null };
    ps.veces++; ps.unidades += num_(v.CANTIDAD);
    if (!ps.ultima || f > ps.ultima) ps.ultima = f;
    if (!x.ultima || f > x.ultima) x.ultima = f;
    if (!x.itemId) { if (!x.vehiculo && txt_(v.VEHICULO)) x.vehiculo = txt_(v.VEHICULO); if (!x.referencia && txt_(v.REFERENCIA)) x.referencia = txt_(v.REFERENCIA); }
    if (txt_(v.CLIENTE)) x.clientes[txt_(v.CLIENTE)] = true;
  });
  const lista = Object.keys(g).map(function (k) { return g[k]; });
  const info = itemsPorId_(lista.filter(function (x) { return x.itemId; }).map(function (x) { return x.itemId; }));
  const verProv = puede_(ses, 'ver_proveedor');
  return { desde: R.desde, hasta: R.hasta, filas: lista.map(function (x) {
    const it = x.itemId ? (info[String(x.itemId)] || { art: {} }) : null;
    const ex = {}, porSede = {};
    Object.keys(x.porSede).forEach(function (s) {
      if (it) ex[s] = existencia_(x.itemId, s);
      porSede[s] = { veces: x.porSede[s].veces, unidades: x.porSede[s].unidades, ultima: fechaTxt_(x.porSede[s].ultima) };
    });
    return { itemId: x.itemId, registrado: !!it, codigoInterno: it ? txt_(it.CODIGO_INTERNO) : '', proveedor: it && verProv ? txt_(it.PROVEEDOR) : '',
      codigoProveedor: it && verProv ? txt_(it.CODIGO_PROVEEDOR) : '', descripcion: it ? txt_(it.art.DESCRIPCION) : x.descripcion,
      vehiculo: it ? txt_(it.art.APLICACION) : x.vehiculo, referencia: it ? '' : x.referencia,
      veces: x.veces, unidades: x.unidades, sedes: x.sedes, porSede: porSede, existencia: ex, ultima: fechaTxt_(x.ultima), clientes: Object.keys(x.clientes) };
  }).sort(function (a, b) { return b.veces - a.veces || b.unidades - a.unidades; }) };
}
