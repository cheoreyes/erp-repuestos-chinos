/**
 * ERP Repuestos Chinos v3.7 — Entrega 4: conciliación bancaria.
 *
 * Cada movimiento de una cuenta de la empresa (cobros, lotes de punto de venta, pagos sin notificar, traslados,
 * efectivo desde la caja, pagos a proveedores, gastos y préstamos) se tilda cuando aparece en el estado de cuenta.
 * Pagos a proveedores, gastos y préstamos guardan el tilde en su propia hoja (columna CONCILIADO), igual que en sus
 * pantallas; el resto, en CONCILIACIONES. Un movimiento tildado no se anula hasta quitarle el tilde, y quitarlo pide
 * un motivo que queda en la auditoría.
 */

/** Prefijo de la clave → hoja que guarda el tilde en su columna CONCILIADO. */
const CONC_FLAG = { CXP: 'CXP_ABONOS', GP: 'GASTOS_PAGOS', PM: 'PRESTAMOS_MOVS' };

/** Crea las hojas y columnas de esta entrega si faltan (por si no se ejecutó instalar después de publicar). */
function asegurarConciliacion_() {
  const cache = CacheService.getScriptCache();
  if (cache.get('CONC_OK')) return;
  const ss = Repo.libro();
  ['CONCILIACIONES', 'CONCILIACION_SALDOS'].forEach(function (t) { if (!ss.getSheetByName(t)) crearTabla_(ss, t, TABLAS[t], COLUMNAS_TEXTO[t]); });
  [['PUNTOS_VENTA', 'COMISION_PCT'], ['LIQUIDACIONES', 'GASTO_ID']].forEach(function (x) {
    if (Repo.encabezados(x[0]).indexOf(x[1]) < 0) crearTabla_(ss, x[0], TABLAS[x[0]], COLUMNAS_TEXTO[x[0]]);
  });
  cache.put('CONC_OK', '1', 21600);
}

/** Tildes activos guardados en CONCILIACIONES: clave → fila. */
function conciliadosTabla_() {
  const m = {};
  if (!Repo.existe('CONCILIACIONES')) return m;
  Repo.filas('CONCILIACIONES').forEach(function (x) { if (txt_(x.ESTADO) === 'ACTIVO') m[txt_(x.CLAVE)] = x; });
  return m;
}

function errConciliado_(quien) {
  return 'Ese movimiento ya está conciliado con el banco' + (quien ? ' (lo tildó ' + quien + ')' : '') +
    '. Quítale el tilde en Bancos → Conciliación antes de anularlo o modificarlo.';
}

/** Error si alguna de las claves (movimientos de cuentas) está tildada en CONCILIACIONES. */
function exigirNoConciliado_(claves) {
  claves = (claves || []).filter(String);
  if (!claves.length) return;
  const m = conciliadosTabla_();
  const k = claves.find(function (c) { return m[c]; });
  if (k) throw new Error(errConciliado_(txt_(m[k].USUARIO)));
}

/** Error si la fila (pago a proveedor, pago de gasto o movimiento de préstamo) salió de una cuenta y está tildada. */
function exigirFilaNoConciliada_(fila) {
  if (fila && num_(fila.CUENTA_ID) && bool_(fila.CONCILIADO) && txt_(fila.ORIGEN) !== 'PRESTAMO') throw new Error(errConciliado_(''));
}

/** Días hábiles (lunes a viernes) después de desde (aaaa-mm-dd) y hasta hasta, incluido. */
function diasHabiles_(desde, hasta) {
  let n = 0;
  const d = fechaDia_(desde), h = fechaDia_(hasta);
  if (!d || !h) return 0;
  for (let x = sumarDias_(d, 1); x <= h; x = sumarDias_(x, 1)) { const w = x.getDay(); if (w !== 0 && w !== 6) n++; }
  return n;
}

/* ───────────── API: conciliación por cuenta ───────────── */

/**
 * Movimientos de una cuenta para conciliar. f: {cuentaId, desde, hasta}.
 * Trae los del período y, además, los pendientes de antes (marcados «anterior»).
 */
function conciliacionCuenta(token, f) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['conciliar', 'bancos']);
  asegurarConciliacion_();
  f = f || {};
  const c = cuentasVisibles_(ses).find(function (k) { return k.id === num_(f.cuentaId); });
  if (!c) throw new Error('Elige una cuenta.');
  const hoy = diaISO_(new Date());
  const hasta = txt_(f.hasta) || hoy, desde = txt_(f.desde) || hasta.slice(0, 8) + '01';
  if (desde > hasta) throw new Error('La fecha «desde» es posterior a «hasta».');
  const tabla = conciliadosTabla_();
  let saldo = c.saldoInicial, conc = c.saldoInicial;
  const t = { concEnt: 0, concSal: 0, pendEnt: 0, pendSal: 0, n: 0, nConc: 0 };
  const lista = [];
  movimientosCuentas_([c.id]).forEach(function (m) {
    if (c.fechaSaldo && m.fecha < c.fechaSaldo) return;
    if (m.fecha > hasta || !m.clave) return;
    const fila = tabla[m.clave];
    const ok = m.conc !== undefined ? !!m.conc : !!fila;
    saldo += m.monto;
    if (ok) conc += m.monto;
    const enRango = m.fecha >= desde;
    if (!enRango && ok) return;
    lista.push({ clave: m.clave, fecha: m.fecha, tipo: m.tipo, documento: m.documento, detalle: m.detalle, referencia: m.ref || '',
      entrada: m.monto > 0 ? m.monto : 0, salida: m.monto < 0 ? -m.monto : 0, conciliado: ok, anterior: !enRango,
      por: fila ? txt_(fila.USUARIO) : '', el: fila ? diaTxt_(fila.FECHA) : '' });
    t.n++;
    if (ok) { t.nConc++; if (m.monto > 0) t.concEnt += m.monto; else t.concSal -= m.monto; }
    else if (m.monto > 0) t.pendEnt += m.monto; else t.pendSal -= m.monto;
  });
  const guardado = Repo.filas('CONCILIACION_SALDOS').filter(function (x) { return num_(x.CUENTA_ID) === c.id && isoDia_(x.HASTA) === hasta; }).pop();
  const saldoBanco = guardado ? num_(guardado.SALDO_BANCO) : null;
  Object.keys(t).forEach(function (k) { t[k] = redondear_(t[k]); });
  return { cuenta: { id: c.id, nombre: c.nombre, moneda: c.moneda, saldoInicial: c.saldoInicial, fechaSaldo: c.fechaSaldo }, desde: desde, hasta: hasta,
    movimientos: lista, totales: t, saldoSistema: redondear_(saldo), saldoConciliado: redondear_(conc),
    saldoBanco: saldoBanco, diferencia: saldoBanco === null ? null : redondear_(saldoBanco - conc),
    saldoBancoPor: guardado ? txt_(guardado.USUARIO) + ' · ' + fechaTxt_(guardado.FECHA) : '', puedeConciliar: puede_(ses, 'conciliar') };
}

/** Tilda o quita el tilde. d: {cuentaId, claves: [..], conciliado: bool, motivo (obligatorio para quitar)}. */
function conciliarMovimientos(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'conciliar');
  asegurarConciliacion_();
  d = d || {};
  const valor = !!d.conciliado, motivo = txt_(d.motivo);
  if (!valor && motivo.length < 5) throw new Error('Escribe el motivo para quitar el tilde (queda en la auditoría).');
  const c = cuentasVisibles_(ses).find(function (k) { return k.id === num_(d.cuentaId); });
  if (!c) throw new Error('Elige una cuenta.');
  const claves = (d.claves || []).map(txt_).filter(String);
  if (!claves.length) return { cambiados: 0 };
  return conLock_(function () {
    const movs = {};
    movimientosCuentas_([c.id]).forEach(function (m) { if (m.clave && (!c.fechaSaldo || m.fecha >= c.fechaSaldo)) movs[m.clave] = m; });
    const tabla = conciliadosTabla_(), ahora = new Date(), nuevas = [], hechos = [];
    claves.forEach(function (k) {
      const m = movs[k];
      if (!m) throw new Error('Un movimiento ya no está en la cuenta ' + c.nombre + ' (pudo ser anulado). Actualiza la pantalla.');
      const pre = k.split(':')[0];
      if (CONC_FLAG[pre]) {
        if (!!m.conc === valor) return;
        const fila = Repo.buscar(CONC_FLAG[pre], 'ID', num_(k.split(':')[1]));
        if (!fila) return;
        Repo.actualizar(CONC_FLAG[pre], fila._fila, { CONCILIADO: valor });
      } else {
        const t = tabla[k];
        if (valor && !t) nuevas.push({ CLAVE: k, CUENTA_ID: c.id, FECHA_MOV: m.fecha, MONTO: m.monto, ESTADO: 'ACTIVO', USUARIO: ses.usuario, FECHA: ahora });
        else if (!valor && t) Repo.actualizar('CONCILIACIONES', t._fila, { ESTADO: 'QUITADO', QUITADO_POR: ses.usuario, QUITADO_EL: ahora, MOTIVO: motivo });
        else return;
      }
      hechos.push(m.documento + ' ' + m.fecha + ' ' + m.monto);
    });
    if (nuevas.length) {
      const base = Repo.reservar('CONCILIACION', nuevas.length);
      nuevas.forEach(function (x, i) { x.ID = base + i + 1; });
      Repo.insertar('CONCILIACIONES', nuevas);
    }
    if (hechos.length) auditar_(ses, 'BANCOS', valor ? 'CONCILIAR' : 'QUITAR_CONCILIACION', c.nombre,
      { movimientos: hechos.length, detalle: hechos.slice(0, 40).join(' | '), motivo: motivo || undefined });
    return { cambiados: hechos.length };
  });
}

/** Guarda el saldo que muestra el estado de cuenta del banco al día «hasta». d: {cuentaId, desde, hasta, saldo}. */
function guardarSaldoBanco(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'conciliar');
  asegurarConciliacion_();
  d = d || {};
  const c = cuentasVisibles_(ses).find(function (k) { return k.id === num_(d.cuentaId); });
  if (!c) throw new Error('Elige una cuenta.');
  const hasta = txt_(d.hasta);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hasta)) throw new Error('Indica la fecha del estado de cuenta.');
  if (txt_(d.saldo) === '' || isNaN(Number(d.saldo))) throw new Error('Escribe el saldo del estado de cuenta.');
  const saldo = redondear_(num_(d.saldo));
  return conLock_(function () {
    Repo.insertar('CONCILIACION_SALDOS', [{ ID: Repo.siguiente('CONCILIACION_SALDO'), CUENTA_ID: c.id, DESDE: txt_(d.desde), HASTA: hasta, SALDO_BANCO: saldo, USUARIO: ses.usuario, FECHA: new Date() }]);
    auditar_(ses, 'BANCOS', 'SALDO_ESTADO_CUENTA', c.nombre, { hasta: hasta, saldo: saldo });
    return true;
  });
}
