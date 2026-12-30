/**
 * ERP Repuestos Chinos v2 — Inventario: existencias por almacén, movimientos y kárdex.
 * Almacenes: cada tienda (AV, SJ, BQ, BQO…) y TRANSITO, donde queda la mercancía de un traslado
 * desde que sale del origen hasta que el destino la recibe. TRANSITO no se puede vender.
 */

/** Existencias visibles: {almacenes, tiendas, datos:{itemId:[...por almacén]}, transito:{itemId:{destino:n}}}. */
function getExistencias(token) {
  const ses = sesion_(token);
  exigir_(ses, 'buscar');
  const sh = Repo.hoja('EXISTENCIAS');
  const v = sh.getDataRange().getValues();
  const h = v.shift().map(String);
  let tiendas = h.slice(1).filter(function (a) { return a && a !== ALMACEN_TRANSITO; });
  if (!ses.verOtras && ses.sedes[0] !== '*') tiendas = tiendas.filter(function (s) { return ses.sedes.indexOf(s) >= 0; });
  const almacenes = tiendas.concat([ALMACEN_TRANSITO]);
  const cols = almacenes.map(function (s) { return h.indexOf(s); });
  const datos = {};
  v.forEach(function (r) {
    const id = num_(r[0]);
    if (id) datos[id] = cols.map(function (i) { return i >= 0 ? num_(r[i]) : 0; });
  });
  // Unidades apartadas por pedidos en espera vigentes, por tienda visible: {itemId: {sede: cantidad}}.
  const reservas = {}, res = reservasActivas_(0);
  tiendas.forEach(function (s) { Object.keys(res[s] || {}).forEach(function (id) { (reservas[id] = reservas[id] || {})[s] = res[s][id]; }); });
  return { almacenes: almacenes, tiendas: tiendas, datos: datos, transito: enTransitoPorDestino_(tiendas), reservas: reservas };
}

/** Unidades en tránsito hacia cada tienda (traslados emitidos aún no recibidos y diferencias sin resolver). */
function enTransitoPorDestino_(tiendas) {
  const abiertos = {};
  Repo.filas('TRASLADOS').forEach(function (t) {
    if (t.ESTADO === 'EN_TRANSITO') abiertos[num_(t.ID)] = { destino: txt_(t.DESTINO), recibido: false };
  });
  const r = {};
  if (!Object.keys(abiertos).length) return r;
  Repo.filas('TRASLADOS_DET').forEach(function (d) {
    const t = abiertos[num_(d.TRASLADO_ID)];
    if (!t || (tiendas && tiendas.indexOf(t.destino) < 0)) return;
    const id = num_(d.ITEM_ID);
    r[id] = r[id] || {};
    r[id][t.destino] = (r[id][t.destino] || 0) + num_(d.CANT_ENVIADA);
  });
  return r;
}

/**
 * Único punto de escritura de existencias. Aplica los movimientos y escribe el kárdex del año.
 * Llamar SIEMPRE dentro de conLock_.
 * movs: [{itemId, almacen, cantidad (+entrada / −salida), tipo, documento, costo, obs}]
 */
function moverStock_(movs, ses) {
  if (!movs.length) return [];
  const sh = Repo.hoja('EXISTENCIAS');
  const h = Repo.encabezados('EXISTENCIAS');
  const ids = sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 1).getValues().map(function (r) { return num_(r[0]); });
  const fila = {};
  ids.forEach(function (c, i) { if (c && fila[c] === undefined) fila[c] = i + 2; });
  const permitirNeg = config_('PERMITIR_STOCK_NEGATIVO', 'NO') === 'SI';

  // Acumula por celda para validar el saldo final antes de escribir.
  const celdas = {};
  movs.forEach(function (m) {
    const id = num_(m.itemId);
    const col = h.indexOf(m.almacen);
    if (col < 0) throw new Error('El almacén ' + m.almacen + ' no existe.');
    if (fila[id] === undefined) throw new Error('El ítem ' + id + ' no tiene registro de existencias.');
    const k = id + '|' + m.almacen;
    if (!celdas[k]) {
      const r = sh.getRange(fila[id], col + 1);
      celdas[k] = { rango: r, saldo: num_(r.getValue()), id: id, almacen: m.almacen };
    }
    celdas[k].saldo = redondear_(celdas[k].saldo + num_(m.cantidad), 4);
    m._saldo = celdas[k].saldo;
    // Solo las salidas pueden dejar el saldo en negativo (las entradas sobre un saldo negativo heredado se permiten).
    if (!permitirNeg && num_(m.cantidad) < 0 && celdas[k].saldo < 0) {
      throw new Error('Existencia insuficiente del ítem ' + (m.etiqueta || id) + ' en ' + m.almacen + ' (quedaría en ' + celdas[k].saldo + ').');
    }
  });
  Object.keys(celdas).forEach(function (k) { celdas[k].rango.setValue(celdas[k].saldo); });

  const ahora = new Date();
  const base = Repo.reservar('KARDEX', movs.length);
  Repo.insertar(Repo.anual('KARDEX', ahora), movs.map(function (m, i) {
    const q = num_(m.cantidad);
    return {
      ID: base + i + 1, FECHA: ahora, ITEM_ID: num_(m.itemId), ALMACEN: m.almacen, TIPO: m.tipo, DOCUMENTO: m.documento || '',
      ENTRADA: q > 0 ? q : 0, SALIDA: q < 0 ? -q : 0, SALDO: m._saldo, COSTO: redondear_(num_(m.costo), 4),
      USUARIO: ses.usuario, OBSERVACION: m.obs || '',
    };
  }));
  return movs;
}

/** Existencia actual de un ítem en un almacén (lectura directa). */
function existencia_(itemId, almacen) {
  const r = Repo.buscar('EXISTENCIAS', 'ITEM_ID', num_(itemId));
  return r ? num_(r[almacen]) : 0;
}

/** Kárdex de un ítem en todos los años. filtro: {almacen, desde, hasta} (yyyy-mm-dd). */
function getKardex(token, itemId, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'kardex');
  filtro = typeof filtro === 'string' ? { almacen: filtro } : (filtro || {});
  const desde = filtro.desde ? new Date(filtro.desde + 'T00:00:00') : null;
  const hasta = filtro.hasta ? new Date(filtro.hasta + 'T23:59:59') : null;
  const verCosto = puede_(ses, 'ver_costos');
  const res = [];
  Repo.anuales('KARDEX').forEach(function (hoja) {
    Repo.buscarTodos(hoja, 'ITEM_ID', num_(itemId)).forEach(function (k) {
      const f = fecha_(k.FECHA);
      if (filtro.almacen && k.ALMACEN !== filtro.almacen) return;
      if (desde && f < desde) return;
      if (hasta && f > hasta) return;
      if (k.ALMACEN !== ALMACEN_TRANSITO && !visibleSede_(ses, txt_(k.ALMACEN))) return;
      const o = { id: num_(k.ID), fecha: fechaTxt_(k.FECHA), almacen: txt_(k.ALMACEN), tipo: txt_(k.TIPO), documento: txt_(k.DOCUMENTO),
        entrada: num_(k.ENTRADA), salida: num_(k.SALIDA), saldo: num_(k.SALDO), usuario: txt_(k.USUARIO), observacion: txt_(k.OBSERVACION) };
      if (verCosto) o.costo = num_(k.COSTO);
      res.push(o);
    });
  });
  return res.sort(function (a, b) { return a.id - b.id; });
}

/** Agrupa líneas {itemId, cantidad} sumando repetidos; descarta cantidades no positivas. */
function agruparItems_(items, enteros) {
  const m = {};
  (items || []).forEach(function (i) {
    const id = num_(i.itemId), q = num_(i.cantidad);
    if (!id || !(q > 0)) return;
    if (enteros !== false && Math.floor(q) !== q) throw new Error('Las cantidades deben ser números enteros.');
    m[id] = (m[id] || 0) + q;
  });
  return Object.keys(m).map(function (id) { return { itemId: num_(id), cantidad: m[id] }; });
}

/** Etiqueta legible de un ítem para mensajes: "RCH000123 · KEN 12345". */
function etiquetaItem_(i) { return txt_(i.CODIGO_INTERNO) + ' · ' + txt_(i.PROVEEDOR) + ' ' + txt_(i.CODIGO_PROVEEDOR); }
