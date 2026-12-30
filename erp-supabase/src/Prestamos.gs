/**
 * ERP Repuestos Chinos v3.2 — Préstamos recibidos (por pagar) y dados (por cobrar), y el reporte consolidado de cuentas por pagar.
 *
 * Método SALDO: cada mes, en el día de pago, se causa interés = saldo de capital al inicio del mes × tasa mensual.
 * Método CUOTA: cuota fija calculada (amortización francesa) con el plazo; el interés del mes se calcula igual sobre el saldo.
 * Un pago se aplica primero al interés causado y pendiente, y el resto al capital (se puede indicar a mano).
 * El interés pagado de un préstamo recibido se registra como gasto financiero (INTERESES).
 */

const TIPOS_PRESTAMO = { RECIBIDO: 'Recibido (por pagar)', DADO: 'Dado (por cobrar)' };
const METODOS_PRESTAMO = { SALDO: 'Interés mensual sobre el saldo', CUOTA: 'Cuota fija (amortización)' };

/** Fecha del mes k después de ini, en el día indicado (si el mes es más corto, el último día). */
function sumarMes_(ini, k, dia) {
  const y = ini.getFullYear(), m = ini.getMonth() + k;
  const ult = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(dia, ult));
}
const dia0_ = function (d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };

function movsPrestamo_(id) {
  return Repo.buscarTodos('PRESTAMOS_MOVS', 'PRESTAMO_ID', num_(id)).sort(function (a, b) { return fecha_(a.FECHA) - fecha_(b.FECHA) || num_(a.ID) - num_(b.ID); });
}

/** Estado del préstamo a una fecha: saldo, interés causado y pendiente, atraso, próximo pago y tabla. */
function calculoPrestamo_(p, movs, hasta) {
  const P = num_(p.MONTO), i = num_(p.TASA_MENSUAL) / 100, n = Math.max(0, Math.floor(num_(p.PLAZO))), metodo = txt_(p.METODO) === 'CUOTA' ? 'CUOTA' : 'SALDO';
  const ini = fecha_(p.FECHA), dia = num_(p.DIA_PAGO) || ini.getDate(), lim = dia0_(hasta);
  const pagos = movs.filter(function (m) { return txt_(m.ESTADO) !== 'ANULADO' && (m.TIPO === 'PAGO' || m.TIPO === 'COBRO'); });
  const capAntes = function (t) { return pagos.reduce(function (s, m) { return dia0_(fecha_(m.FECHA)) < t ? s + num_(m.CAPITAL_USD) : s; }, 0); };
  const cuota = metodo === 'CUOTA' && n ? redondear_(i ? P * i / (1 - Math.pow(1 + i, -n)) : P / n) : 0;
  const periodos = [];
  let prev = dia0_(ini);
  for (let k = 1; k <= 600; k++) {
    const due = sumarMes_(ini, k, dia);
    const saldoIni = redondear_(P - capAntes(dia0_(due)));
    if (saldoIni <= TOL_GASTO) break;
    const interes = redondear_(saldoIni * i);
    const esperado = metodo === 'CUOTA' ? (k < n ? Math.min(cuota, redondear_(saldoIni + interes)) : redondear_(saldoIni + interes)) : interes;
    periodos.push({ k: k, fecha: diaTxt_(due), fechaISO: diaISO_(due), saldoInicio: saldoIni, interes: interes, esperado: esperado, vencido: dia0_(due) <= lim });
    if (dia0_(due) > lim) break;
    prev = dia0_(due);
  }
  const causados = periodos.filter(function (x) { return x.vencido; });
  const devengado = redondear_(causados.reduce(function (s, x) { return s + x.interes; }, 0));
  const pagosHasta = pagos.filter(function (m) { return dia0_(fecha_(m.FECHA)) <= lim; });
  const intPag = redondear_(pagosHasta.reduce(function (s, m) { return s + num_(m.INTERES_USD); }, 0));
  const capPag = redondear_(pagosHasta.reduce(function (s, m) { return s + num_(m.CAPITAL_USD); }, 0));
  const totPag = redondear_(intPag + capPag);
  const saldo = redondear_(P - capPag);
  const intPend = redondear_(devengado - intPag);
  const esperadoVencido = redondear_(causados.reduce(function (s, x) { return s + x.esperado; }, 0));
  const atraso = metodo === 'CUOTA' ? redondear_(Math.max(0, esperadoVencido - totPag)) : redondear_(Math.max(0, intPend));
  const prox = periodos.find(function (x) { return !x.vencido; });
  let tabla = periodos;
  if (metodo === 'CUOTA' && n) {
    tabla = []; let s = P;
    for (let k = 1; k <= n && s > TOL_GASTO; k++) {
      const it = redondear_(s * i), c = k === n ? redondear_(s + it) : cuota, cap = redondear_(c - it);
      s = redondear_(s - cap);
      const due = sumarMes_(ini, k, dia);
      tabla.push({ k: k, fecha: diaTxt_(due), fechaISO: diaISO_(due), cuota: c, interes: it, capital: cap, saldo: Math.max(0, s), vencido: dia0_(due) <= lim });
    }
  }
  return { metodo: metodo, cuota: cuota, saldo: saldo, interesCausado: devengado, interesPagado: intPag, interesPendiente: intPend, capitalPagado: capPag,
    totalPagado: totPag, atraso: atraso, deuda: redondear_(saldo + Math.max(0, intPend)),
    proximo: prox ? { fecha: prox.fecha, fechaISO: prox.fechaISO, monto: redondear_(prox.esperado + atraso), interes: prox.interes } : null, tabla: tabla };
}

function prestamoObj_(p, movs) {
  const c = calculoPrestamo_(p, movs, new Date());
  return Object.assign({
    id: num_(p.ID), numero: txt_(p.NUMERO), tipo: txt_(p.TIPO), contraparte: txt_(p.CONTRAPARTE), zona: txt_(p.ZONA), fecha: diaTxt_(p.FECHA), fechaISO: diaISO_(p.FECHA),
    monto: num_(p.MONTO), tasaMensual: num_(p.TASA_MENSUAL), plazo: num_(p.PLAZO), diaPago: num_(p.DIA_PAGO), cuentaId: num_(p.CUENTA_ID), cuenta: txt_(p.CUENTA),
    estado: txt_(p.ESTADO), observacion: txt_(p.OBSERVACION), usuario: txt_(p.USUARIO), motivoAnulacion: txt_(p.MOTIVO_ANULACION),
  }, c);
}
function movPrestamoObj_(m) {
  return { id: num_(m.ID), fecha: diaTxt_(m.FECHA), fechaISO: diaISO_(m.FECHA), tipo: txt_(m.TIPO), monto: num_(m.MONTO_USD), interes: num_(m.INTERES_USD), capital: num_(m.CAPITAL_USD),
    cuenta: txt_(m.CUENTA), moneda: txt_(m.MONEDA) || 'USD', montoMoneda: num_(m.MONTO_MONEDA), tasa: num_(m.TASA), referencia: txt_(m.REFERENCIA),
    conciliado: bool_(m.CONCILIADO), gastoId: num_(m.GASTO_ID), estado: txt_(m.ESTADO), usuario: txt_(m.USUARIO), observacion: txt_(m.OBSERVACION), motivoAnulacion: txt_(m.MOTIVO_ANULACION) };
}

function listarPrestamos(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'prestamos');
  f = f || {};
  const movs = {};
  Repo.filas('PRESTAMOS_MOVS').forEach(function (m) { (movs[num_(m.PRESTAMO_ID)] = movs[num_(m.PRESTAMO_ID)] || []).push(m); });
  const filas = Repo.filas('PRESTAMOS').filter(function (p) {
    return num_(p.ID) && (!f.tipo || txt_(p.TIPO) === f.tipo) && (f.todos || txt_(p.ESTADO) === 'ACTIVO');
  }).map(function (p) {
    const o = prestamoObj_(p, (movs[num_(p.ID)] || []).sort(function (a, b) { return fecha_(a.FECHA) - fecha_(b.FECHA); }));
    delete o.tabla;
    return o;
  }).sort(function (a, b) { return a.tipo.localeCompare(b.tipo) || a.contraparte.localeCompare(b.contraparte); });
  const tot = function (tipo) {
    const l = filas.filter(function (x) { return x.tipo === tipo && x.estado === 'ACTIVO'; });
    return { capital: redondear_(l.reduce(function (s, x) { return s + x.saldo; }, 0)), interes: redondear_(l.reduce(function (s, x) { return s + Math.max(0, x.interesPendiente); }, 0)),
      atraso: redondear_(l.reduce(function (s, x) { return s + x.atraso; }, 0)), cantidad: l.length };
  };
  return { filas: filas, recibidos: tot('RECIBIDO'), dados: tot('DADO') };
}

function getPrestamo(token, id) {
  const ses = sesion_(token);
  exigir_(ses, 'prestamos');
  const p = Repo.buscar('PRESTAMOS', 'ID', num_(id));
  if (!p) throw new Error('El préstamo no existe.');
  const movs = movsPrestamo_(id);
  const o = prestamoObj_(p, movs);
  o.movimientos = movs.map(movPrestamoObj_);
  return o;
}

/** d {tipo, contraparte, zona, fecha, monto, metodo, tasaMensual, plazo, diaPago, cuentaId, observacion, referencia} */
function registrarPrestamo(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'prestamos');
  d = d || {};
  if (!TIPOS_PRESTAMO[d.tipo]) throw new Error('Indica si el préstamo es recibido o dado.');
  const contraparte = txt_(d.contraparte).toUpperCase().replace(/\s+/g, ' ');
  if (contraparte.length < 3) throw new Error('Indica quién ' + (d.tipo === 'RECIBIDO' ? 'prestó' : 'recibió el préstamo') + '.');
  const z = zonas_().find(function (x) { return x.codigo === txt_(d.zona); });
  if (!z) throw new Error('Elige la zona.');
  const monto = redondear_(num_(d.monto));
  if (!(monto > 0)) throw new Error('Indica el monto del préstamo en dólares.');
  const tasa = num_(d.tasaMensual);
  if (tasa < 0 || tasa > 50) throw new Error('La tasa mensual va de 0 a 50 %.');
  const metodo = d.metodo === 'CUOTA' ? 'CUOTA' : 'SALDO';
  const plazo = Math.floor(num_(d.plazo));
  if (metodo === 'CUOTA' && !(plazo > 0)) throw new Error('Con cuota fija indica el plazo en meses.');
  const fecha = txt_(d.fecha) || diaISO_(new Date());
  if (!fechaDia_(fecha)) throw new Error('Fecha inválida.');
  const dia = Math.min(31, Math.max(1, Math.floor(num_(d.diaPago) || fechaDia_(fecha).getDate())));
  const cta = num_(d.cuentaId) ? pagoDesdeCuenta_({ cuentaId: d.cuentaId, zona: z.codigo, montoUsd: monto, tasa: d.tasa }) : null;
  return conLock_(function () {
    const id = Repo.siguiente('PRESTAMO');
    const numero = 'PR-' + ('000000' + Repo.siguiente('PRESTAMO_NUM')).slice(-6);
    const cuota = metodo === 'CUOTA' ? calculoPrestamo_({ MONTO: monto, TASA_MENSUAL: tasa, PLAZO: plazo, METODO: 'CUOTA', FECHA: fechaDia_(fecha), DIA_PAGO: dia }, [], fechaDia_(fecha)).cuota : '';
    Repo.insertar('PRESTAMOS', [{ ID: id, NUMERO: numero, TIPO: d.tipo, CONTRAPARTE: contraparte, ZONA: z.codigo, FECHA: fechaDia_(fecha), MONTO: monto, METODO: metodo,
      TASA_MENSUAL: tasa, PLAZO: plazo || '', CUOTA: cuota, DIA_PAGO: dia, CUENTA_ID: cta ? cta.cuentaId : '', CUENTA: cta ? cta.cuenta : '', ESTADO: 'ACTIVO',
      OBSERVACION: txt_(d.observacion), USUARIO: ses.usuario, CREADO: new Date() }]);
    Repo.insertar('PRESTAMOS_MOVS', [{ ID: Repo.siguiente('PRESTAMO_MOV'), PRESTAMO_ID: id, FECHA: fechaDia_(fecha), TIPO: 'DESEMBOLSO', MONTO_USD: monto, INTERES_USD: 0, CAPITAL_USD: 0,
      CUENTA_ID: cta ? cta.cuentaId : '', CUENTA: cta ? cta.cuenta : '', MONEDA: cta ? cta.moneda : 'USD', MONTO_MONEDA: cta ? cta.montoMoneda : monto, TASA: cta ? cta.tasa : '',
      REFERENCIA: txt_(d.referencia), CONCILIADO: false, GASTO_ID: '', ESTADO: 'ACTIVO', USUARIO: ses.usuario, CREADO: new Date(), OBSERVACION: 'Desembolso' }]);
    auditar_(ses, 'PRESTAMOS', 'REGISTRAR', numero, { tipo: d.tipo, contraparte: contraparte, monto: monto, metodo: metodo, tasa: tasa, plazo: plazo });
    return getPrestamo(token, id);
  });
}

/** Reparto propuesto de un pago a una fecha: primero el interés pendiente, luego el capital. */
function repartoPagoPrestamo_(p, movs, fecha, montoUsd, interesManual) {
  const c = calculoPrestamo_(p, movs, fechaDia_(fecha));
  let interes = interesManual === undefined || interesManual === '' || interesManual === null ? Math.min(montoUsd, Math.max(0, c.interesPendiente)) : redondear_(num_(interesManual));
  interes = redondear_(Math.max(0, Math.min(interes, montoUsd)));
  const capital = redondear_(montoUsd - interes);
  if (capital > c.saldo + TOL_GASTO) throw new Error('El pago supera la deuda: capital pendiente $ ' + c.saldo.toFixed(2) + ' más interés $ ' + Math.max(0, c.interesPendiente).toFixed(2) + '.');
  return { interes: interes, capital: capital, calculo: c };
}

function previsualizarPagoPrestamo(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'prestamos');
  d = d || {};
  const p = Repo.buscar('PRESTAMOS', 'ID', num_(d.id));
  if (!p) throw new Error('El préstamo no existe.');
  const x = pagoDesdeCuenta_({ cuentaId: d.cuentaId, zona: txt_(p.ZONA), monto: d.monto, montoUsd: d.montoUsd, tasa: d.tasa });
  const r = repartoPagoPrestamo_(p, movsPrestamo_(d.id), txt_(d.fecha) || diaISO_(new Date()), x.montoUsd, d.interes);
  return { monto: x.montoUsd, moneda: x.moneda, montoMoneda: x.montoMoneda, tasa: x.tasa, interes: r.interes, capital: r.capital,
    interesPendiente: r.calculo.interesPendiente, saldo: r.calculo.saldo, saldoDespues: redondear_(r.calculo.saldo - r.capital) };
}

/** Pago (recibido) o cobro (dado). d {id, fecha, cuentaId, monto (moneda de la cuenta) | montoUsd, tasa, referencia, interes (opcional, $)} */
function pagarPrestamo(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'prestamos');
  d = d || {};
  return conLock_(function () {
    const p = Repo.buscar('PRESTAMOS', 'ID', num_(d.id));
    if (!p) throw new Error('El préstamo no existe.');
    if (txt_(p.ESTADO) !== 'ACTIVO') throw new Error('El préstamo ' + p.NUMERO + ' no está activo.');
    const hoy = diaISO_(new Date()), fecha = txt_(d.fecha) || hoy;
    if (fecha > hoy) throw new Error('La fecha del pago no puede ser futura.');
    if (fecha < diaISO_(p.FECHA)) throw new Error('La fecha del pago es anterior al préstamo.');
    const x = pagoDesdeCuenta_({ cuentaId: d.cuentaId, zona: txt_(p.ZONA), monto: d.monto, montoUsd: d.montoUsd, tasa: d.tasa });
    const movs = movsPrestamo_(d.id);
    const r = repartoPagoPrestamo_(p, movs, fecha, x.montoUsd, d.interes);
    const recibido = txt_(p.TIPO) === 'RECIBIDO';
    let gasto = null;
    if (recibido && r.interes > 0) {
      const cg = gastoCuentas_().filter(function (c) { return c.naturaleza === 'FINANCIERO' && c.activa; })
        .sort(function (a, b) { return (b.cuenta === 'INTERESES PRESTAMOS') - (a.cuenta === 'INTERESES PRESTAMOS'); })[0];
      if (!cg) throw new Error('Crea en el catálogo de gastos una cuenta de naturaleza Financiero para los intereses.');
      const parte = r.interes / x.montoUsd;
      const mm = x.moneda === 'BS' ? redondear_(x.montoMoneda * parte) : r.interes;
      gasto = crearGasto_(ses, { zona: txt_(p.ZONA), cuenta: cg, reparto: repartoGasto_(txt_(p.ZONA), null), descripcion: 'Intereses ' + p.NUMERO + ' · ' + p.CONTRAPARTE,
        beneficiario: txt_(p.CONTRAPARTE), documento: txt_(p.NUMERO), fecha: fecha, moneda: x.moneda, montoMoneda: mm, tasa: x.tasa, montoUsd: r.interes,
        origen: 'PRESTAMO', prestamoId: num_(p.ID),
        pago: { cuentaId: x.cuentaId, cuenta: x.cuenta, moneda: x.moneda, montoMoneda: mm, tasa: x.tasa, montoUsd: r.interes, fecha: fecha, referencia: d.referencia, conciliado: true } });
    }
    const id = Repo.siguiente('PRESTAMO_MOV');
    Repo.insertar('PRESTAMOS_MOVS', [{ ID: id, PRESTAMO_ID: num_(p.ID), FECHA: fechaDia_(fecha), TIPO: recibido ? 'PAGO' : 'COBRO', MONTO_USD: x.montoUsd, INTERES_USD: r.interes,
      CAPITAL_USD: r.capital, CUENTA_ID: x.cuentaId, CUENTA: x.cuenta, MONEDA: x.moneda, MONTO_MONEDA: x.montoMoneda, TASA: x.tasa || '', REFERENCIA: txt_(d.referencia),
      CONCILIADO: false, GASTO_ID: gasto ? gasto.id : '', ESTADO: 'ACTIVO', USUARIO: ses.usuario, CREADO: new Date(), OBSERVACION: txt_(d.observacion) }]);
    sincPrestamo_(num_(p.ID));
    auditar_(ses, 'PRESTAMOS', recibido ? 'PAGO' : 'COBRO', txt_(p.NUMERO), { usd: x.montoUsd, interes: r.interes, capital: r.capital, cuenta: x.cuenta, gasto: gasto ? gasto.numero : '' });
    return getPrestamo(token, num_(p.ID));
  });
}

/** PAGADO cuando no queda capital ni interés causado; si se anula un pago vuelve a ACTIVO. */
function sincPrestamo_(id) {
  const p = Repo.buscar('PRESTAMOS', 'ID', id);
  if (!p || txt_(p.ESTADO) === 'ANULADO') return;
  const c = calculoPrestamo_(p, movsPrestamo_(id), new Date());
  const estado = c.saldo <= TOL_GASTO && c.interesPendiente <= TOL_GASTO ? 'PAGADO' : 'ACTIVO';
  if (estado !== txt_(p.ESTADO)) Repo.actualizar('PRESTAMOS', p._fila, { ESTADO: estado });
}

function anularMovPrestamo(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'prestamos');
  d = d || {};
  if (txt_(d.motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const m = Repo.buscar('PRESTAMOS_MOVS', 'ID', num_(d.id));
    if (!m || txt_(m.ESTADO) !== 'ACTIVO') throw new Error('El movimiento no existe o ya está anulado.');
    if (txt_(m.TIPO) === 'DESEMBOLSO') throw new Error('El desembolso no se anula: anula el préstamo.');
    exigirFilaNoConciliada_(m);
    Repo.actualizar('PRESTAMOS_MOVS', m._fila, { ESTADO: 'ANULADO', MOTIVO_ANULACION: txt_(d.motivo) });
    if (num_(m.GASTO_ID)) anularGastoInterno_(ses, num_(m.GASTO_ID), 'Pago de préstamo anulado: ' + txt_(d.motivo));
    sincPrestamo_(num_(m.PRESTAMO_ID));
    const p = Repo.buscar('PRESTAMOS', 'ID', num_(m.PRESTAMO_ID));
    auditar_(ses, 'PRESTAMOS', 'ANULAR_MOV', txt_(p.NUMERO), { mov: num_(m.ID), usd: num_(m.MONTO_USD), motivo: d.motivo });
    return getPrestamo(token, num_(m.PRESTAMO_ID));
  });
}

function anularPrestamo(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'prestamos');
  d = d || {};
  if (txt_(d.motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const p = Repo.buscar('PRESTAMOS', 'ID', num_(d.id));
    if (!p || txt_(p.ESTADO) === 'ANULADO') throw new Error('El préstamo no existe o ya está anulado.');
    const movs = movsPrestamo_(d.id);
    if (movs.some(function (m) { return txt_(m.ESTADO) === 'ACTIVO' && txt_(m.TIPO) !== 'DESEMBOLSO'; })) throw new Error('El préstamo tiene pagos: anúlalos primero.');
    movs.forEach(function (m) { if (txt_(m.ESTADO) === 'ACTIVO') exigirFilaNoConciliada_(m); });
    movs.forEach(function (m) { if (txt_(m.ESTADO) === 'ACTIVO') Repo.actualizar('PRESTAMOS_MOVS', m._fila, { ESTADO: 'ANULADO', MOTIVO_ANULACION: txt_(d.motivo) }); });
    Repo.actualizar('PRESTAMOS', p._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: txt_(d.motivo) });
    auditar_(ses, 'PRESTAMOS', 'ANULAR', txt_(p.NUMERO), { motivo: d.motivo });
    return true;
  });
}

function conciliarMovPrestamo(token, id, valor) {
  const ses = sesion_(token);
  exigir_(ses, 'prestamos');
  return conLock_(function () {
    const m = Repo.buscar('PRESTAMOS_MOVS', 'ID', num_(id));
    if (!m) throw new Error('El movimiento no existe.');
    Repo.actualizar('PRESTAMOS_MOVS', m._fila, { CONCILIADO: !!valor });
    return true;
  });
}

/* ───────────── Cuentas por pagar consolidadas ───────────── */

/**
 * Lo que la empresa debe a hoy: proveedores, préstamos recibidos, cuentas entre tiendas y gastos por pagar,
 * con antigüedad por vencimiento. Cada sección aparece solo con su permiso. f {zona}
 */
function cuentasPorPagarConsolidado(token, f) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['cxp', 'gastos', 'prestamos', 'interempresa']);
  f = f || {};
  const hoy = hoy0_();
  const zonasV = zonasVisibles_(ses).map(function (z) { return z.codigo; }).filter(function (z) { return !f.zona || z === f.zona; });
  const tramo = function (vence) {
    const v = vence ? fechaDia_(vence) : null;
    if (!v) return 'sinFecha';
    const d = Math.round((dia0_(v) - hoy) / 86400000);
    return d < 0 ? 'vencido' : d <= 7 ? 'd7' : d <= 30 ? 'd30' : 'mas30';
  };
  const nuevo = function () { return { total: 0, vencido: 0, d7: 0, d30: 0, mas30: 0, sinFecha: 0 }; };
  const sumar = function (t, monto, vence) { t.total += monto; t[tramo(vence)] += monto; };
  const r = { secciones: [] };
  if (puede_(ses, 'cxp')) {
    const m = {};
    Repo.filas('CXP_DOCS').forEach(function (d) {
      if (txt_(d.ESTADO) === 'ANULADO' || num_(d.SALDO) <= TOL_CXP || zonasV.indexOf(txt_(d.ZONA)) < 0) return;
      const k = txt_(d.ZONA) + '|' + txt_(d.PROVEEDOR);
      const x = m[k] = m[k] || Object.assign({ nombre: txt_(d.PROVEEDOR), zona: txt_(d.ZONA), detalle: 0 }, nuevo());
      sumar(x, num_(d.SALDO), d.VENCE); x.detalle++;
    });
    Repo.filas('CXP_ABONOS').forEach(function (a) {
      if (txt_(a.ESTADO) === 'ANULADO' || num_(a.SIN_APLICAR) <= TOL_CXP) return;
      const k = txt_(a.ZONA) + '|' + txt_(a.PROVEEDOR);
      if (m[k]) { m[k].aFavor = (m[k].aFavor || 0) + num_(a.SIN_APLICAR); }
    });
    r.secciones.push({ clave: 'proveedores', titulo: 'Proveedores', filas: Object.keys(m).map(function (k) { return m[k]; }) });
  }
  if (puede_(ses, 'prestamos')) {
    const L = listarPrestamos(token, {}).filas.filter(function (p) { return p.tipo === 'RECIBIDO' && p.estado === 'ACTIVO' && zonasV.indexOf(p.zona) >= 0; });
    r.secciones.push({ clave: 'prestamos', titulo: 'Préstamos recibidos', filas: L.map(function (p) {
      const x = Object.assign({ nombre: p.contraparte + ' (' + p.numero + ')', zona: p.zona, id: p.id, capital: p.saldo, interes: Math.max(0, p.interesPendiente),
        proximo: p.proximo ? p.proximo.fecha + ' · $ ' + p.proximo.monto.toFixed(2) : '' }, nuevo());
      x.total = redondear_(p.deuda); x.vencido = p.atraso;
      const resto = redondear_(x.total - x.vencido);
      if (resto > 0) x[p.proximo ? tramo(p.proximo.fechaISO) === 'vencido' ? 'd7' : tramo(p.proximo.fechaISO) : 'sinFecha'] += resto;
      return x;
    }) });
  }
  if (puede_(ses, 'interempresa')) {
    const m = {};
    Repo.filas('INTEREMPRESA').forEach(function (x) {
      if (txt_(x.ESTADO) !== 'PENDIENTE') return;
      const deu = txt_(x.SEDE_DEUDORA), acr = txt_(x.SEDE_ACREEDORA);
      if (!visibleSede_(ses, deu) || (f.zona && zonaDeSede_(deu) !== f.zona)) return;
      const k = deu + '→' + acr;
      const y = m[k] = m[k] || Object.assign({ nombre: deu + ' le debe a ' + acr, zona: zonaDeSede_(deu), detalle: 0 }, nuevo());
      y.total += num_(x.MONTO_USD); y.sinFecha += num_(x.MONTO_USD); y.detalle++;
    });
    r.secciones.push({ clave: 'tiendas', titulo: 'Cuentas entre tiendas', filas: Object.keys(m).map(function (k) { return m[k]; }) });
  }
  if (puede_(ses, 'gastos')) {
    const per = verPersonales_(ses), m = {};
    Repo.filas('GASTOS').forEach(function (g) {
      if (txt_(g.ESTADO) !== 'PENDIENTE' || zonasV.indexOf(txt_(g.ZONA)) < 0) return;
      if (txt_(g.NATURALEZA) === 'PERSONAL' && !per) return;
      if (!leerReparto_(g.REPARTO).some(function (x) { return visibleSede_(ses, x.sede); })) return;
      const k = txt_(g.ZONA) + '|' + txt_(g.CATEGORIA) + '|' + txt_(g.CUENTA);
      const y = m[k] = m[k] || Object.assign({ nombre: txt_(g.CATEGORIA) + ' · ' + txt_(g.CUENTA), zona: txt_(g.ZONA), detalle: 0 }, nuevo());
      sumar(y, num_(g.SALDO), g.VENCE); y.detalle++;
    });
    r.secciones.push({ clave: 'gastos', titulo: 'Gastos por pagar', filas: Object.keys(m).map(function (k) { return m[k]; }) });
  }
  const T = nuevo();
  r.secciones.forEach(function (s) {
    s.filas.forEach(function (x) { ['total', 'vencido', 'd7', 'd30', 'mas30', 'sinFecha', 'aFavor', 'capital', 'interes'].forEach(function (k) { if (x[k] !== undefined) x[k] = redondear_(x[k]); }); });
    s.filas.sort(function (a, b) { return b.total - a.total; });
    s.totales = s.filas.reduce(function (t, x) { ['total', 'vencido', 'd7', 'd30', 'mas30', 'sinFecha'].forEach(function (k) { t[k] = redondear_(t[k] + x[k]); }); return t; }, nuevo());
    ['total', 'vencido', 'd7', 'd30', 'mas30', 'sinFecha'].forEach(function (k) { T[k] = redondear_(T[k] + s.totales[k]); });
  });
  r.totales = T;
  r.zonas = zonasV.map(function (z) { return { codigo: z, nombre: nombreZona_(z) }; });
  r.empresa = config_('EMPRESA_NOMBRE', 'Repuestos Chinos'); r.emitido = fechaTxt_(new Date());
  return r;
}
