/**
 * ERP Repuestos Chinos v3.2 — Gastos: catálogo, registro con reparto entre las tiendas de la zona, gastos por pagar,
 * pagos desde las cuentas de la empresa, gastos fijos mensuales, conciliación contra el banco, indicadores
 * e importación del histórico ("Gestión de Gastos … - DATOS").
 *
 * Naturaleza: OPERATIVO resta de la utilidad · FINANCIERO (intereses) va aparte · PERSONAL son retiros de los socios ·
 * INVERSION es activo · POR_COBRAR es dinero prestado o adelantado (no es gasto) · TERCEROS es dinero de un cliente que se le
 * paga a otro (el delivery que cobramos y le pagamos al motorizado): sale de la cuenta pero no es gasto de la tienda.
 * Montos en dólares; un gasto en Bs guarda los Bs y la tasa.
 */

const NATURALEZAS = {
  OPERATIVO: 'Operativo', FINANCIERO: 'Financiero (intereses)', PERSONAL: 'Personal / socios',
  INVERSION: 'Inversión', POR_COBRAR: 'Prestado o adelantado (por cobrar)', TERCEROS: 'Por cuenta de clientes (delivery cobrado)',
};
const TOL_GASTO = 0.009;

/* ───────────── Catálogo ───────────── */

function gastoCuentas_() {
  return Repo.filas('GASTO_CUENTAS').filter(function (c) { return num_(c.ID); }).map(function (c) {
    const nat = NATURALEZAS[txt_(c.NATURALEZA)] ? txt_(c.NATURALEZA) : 'OPERATIVO';
    return { id: num_(c.ID), categoria: txt_(c.CATEGORIA), cuenta: txt_(c.CUENTA), naturaleza: nat, activa: bool_(c.ACTIVA),
      observacion: txt_(c.OBSERVACION), nombre: txt_(c.CATEGORIA) + ' · ' + txt_(c.CUENTA) };
  }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
}
function gastoCuenta_(id) {
  const c = gastoCuentas_().find(function (x) { return x.id === num_(id); });
  if (!c) throw new Error('Elige la cuenta de gasto.');
  return c;
}
const verPersonales_ = function (ses) { return puede_(ses, 'gastos_personales'); };

function guardarGastoCuenta(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos_catalogo');
  d = d || {};
  const cat = txt_(d.categoria).toUpperCase().replace(/\s+/g, ' '), cta = txt_(d.cuenta).toUpperCase().replace(/\s+/g, ' ');
  if (cat.length < 3 || cta.length < 2) throw new Error('Indica la categoría y la cuenta.');
  if (!NATURALEZAS[d.naturaleza]) throw new Error('Elige la naturaleza del gasto.');
  return conLock_(function () {
    const dup = gastoCuentas_().find(function (x) { return x.categoria === cat && x.cuenta === cta && x.id !== num_(d.id); });
    if (dup) throw new Error('Ya existe la cuenta ' + cat + ' · ' + cta + '.');
    const fila = { CATEGORIA: cat, CUENTA: cta, NATURALEZA: d.naturaleza, ACTIVA: d.activa === undefined ? true : bool_(d.activa), OBSERVACION: txt_(d.observacion) };
    let id = num_(d.id);
    if (id) {
      const r = Repo.buscar('GASTO_CUENTAS', 'ID', id);
      if (!r) throw new Error('La cuenta no existe.');
      Repo.actualizar('GASTO_CUENTAS', r._fila, fila);
    } else {
      id = Repo.siguiente('GASTO_CUENTA');
      fila.ID = id;
      Repo.insertar('GASTO_CUENTAS', [fila]);
    }
    auditar_(ses, 'GASTOS', 'CATALOGO', cat + ' · ' + cta, fila);
    return { id: id };
  });
}

/* ───────────── Reparto entre las tiendas ───────────── */

/** reparto [{sede, pct}] o vacío (= % de gastos de cada tienda de la zona). Devuelve [{sede, pct}] que suma 100. */
function repartoGasto_(zona, reparto) {
  const z = zonas_().find(function (x) { return x.codigo === zona; });
  if (!z) throw new Error('Elige la zona (Maracay o Barquisimeto).');
  let r = (reparto || []).map(function (x) { return { sede: txt_(x.sede).toUpperCase(), pct: redondear_(num_(x.pct), 4) }; }).filter(function (x) { return x.pct > 0; });
  if (!r.length) {
    const ss = sedes_().filter(function (s) { return z.sedes.indexOf(s.codigo) >= 0; });
    r = ss.map(function (s) { return { sede: s.codigo, pct: s.pctGastos }; }).filter(function (x) { return x.pct > 0; });
    const suma = r.reduce(function (a, x) { return a + x.pct; }, 0);
    if (!r.length || !suma) r = z.sedes.map(function (s) { return { sede: s, pct: 100 / z.sedes.length }; });
    else if (Math.abs(suma - 100) > 0.01) r.forEach(function (x) { x.pct = x.pct * 100 / suma; });
  }
  r.forEach(function (x) { if (z.sedes.indexOf(x.sede) < 0) throw new Error('La tienda ' + x.sede + ' no es de ' + z.nombre + '.'); });
  const suma = r.reduce(function (a, x) { return a + x.pct; }, 0);
  if (Math.abs(suma - 100) > 0.05) throw new Error('El reparto entre las tiendas debe sumar 100 % (suma ' + redondear_(suma, 2) + ' %).');
  return r.map(function (x) { return { sede: x.sede, pct: redondear_(x.pct, 4) }; });
}
function montosReparto_(total, rep) {
  let resto = redondear_(total);
  return rep.map(function (x, i) {
    const m = i === rep.length - 1 ? resto : redondear_(total * x.pct / 100);
    resto = redondear_(resto - m);
    return { sede: x.sede, pct: x.pct, monto: m };
  });
}
const textoReparto_ = function (rep) { return rep.map(function (x) { return x.sede + ' ' + redondear_(x.pct, 2); }).join(' · '); };
function leerReparto_(txt) {
  return txt_(txt).split('·').map(function (p) { const m = /([A-Z0-9]+)\s+([\d.]+)/.exec(p.trim()); return m ? { sede: m[1], pct: Number(m[2]) } : null; }).filter(Boolean);
}

/* ───────────── Validación ───────────── */

/** Monto en la moneda del gasto y su equivalente en $. */
function montoMoneda_(moneda, monto, tasa, montoUsd) {
  const r = { moneda: txt_(moneda) === 'BS' ? 'BS' : 'USD', montoMoneda: 0, tasa: 0, montoUsd: 0 };
  if (r.moneda === 'BS') {
    r.tasa = redondear_(num_(tasa) || tasaActual_().bcv, 4);
    if (!(r.tasa > 0)) throw new Error('Indica la tasa de cambio.');
    if (num_(monto) > 0) { r.montoMoneda = redondear_(num_(monto)); r.montoUsd = redondear_(r.montoMoneda / r.tasa); }
    else { r.montoUsd = redondear_(num_(montoUsd)); r.montoMoneda = redondear_(r.montoUsd * r.tasa); }
  } else {
    r.montoUsd = redondear_(num_(monto) || num_(montoUsd));
    r.montoMoneda = r.montoUsd;
  }
  if (!(r.montoUsd > 0)) throw new Error('Indica el monto.');
  return r;
}

/** Pago desde una cuenta de la empresa: el monto va en la moneda de la cuenta. x {cuentaId, monto | montoUsd, tasa, zona} */
function pagoDesdeCuenta_(x, interno) {
  const c = cuentasBanco_().find(function (k) { return k.id === num_(x.cuentaId); });
  if (!c) throw new Error('Indica de qué cuenta sale el pago.');
  if (!c.activa && !interno) throw new Error('La cuenta ' + c.nombre + ' está inactiva.');
  if (c.zona && x.zona && c.zona !== x.zona && !interno) throw new Error('La cuenta ' + c.nombre + ' es de ' + nombreZona_(c.zona) + '.');
  const m = montoMoneda_(c.moneda, x.monto, x.tasa, x.montoUsd);
  return { cuentaId: c.id, cuenta: c.nombre, moneda: m.moneda, montoMoneda: m.montoMoneda, tasa: m.tasa, montoUsd: m.montoUsd };
}

function exigirReparto_(ses, rep) {
  rep.forEach(function (x) { if (!tieneSede_(ses, x.sede)) throw new Error('No tienes acceso a los gastos de ' + x.sede + '.'); });
}

/** d: {fecha, cuentaGastoId, descripcion, beneficiario, documento, moneda, monto, tasa, zona | sede, reparto, pagado, pago {cuentaId, monto, tasa, referencia}, vence} */
function datosGasto_(ses, d) {
  d = d || {};
  const cg = gastoCuenta_(d.cuentaGastoId);
  if (!cg.activa) throw new Error('La cuenta de gasto ' + cg.nombre + ' está inactiva.');
  if (cg.naturaleza === 'PERSONAL' && !verPersonales_(ses)) throw new Error('No tienes permiso para registrar gastos personales o retiros de socios.');
  const zona = txt_(d.zona) || zonaDeSede_(d.sede || ses.sede);
  const rep = repartoGasto_(zona, d.reparto && d.reparto.length ? d.reparto : (d.sede && !d.compartido ? [{ sede: d.sede, pct: 100 }] : null));
  exigirReparto_(ses, rep);
  const desc = txt_(d.descripcion);
  if (desc.length < 3) throw new Error('Describe el gasto.');
  const hoy = diaISO_(new Date());
  const fecha = txt_(d.fecha) || hoy;
  if (fecha > hoy) throw new Error('La fecha del gasto no puede ser futura.');
  const m = montoMoneda_(d.moneda, d.monto, d.tasa, d.montoUsd);
  const x = { zona: zona, cuenta: cg, reparto: rep, descripcion: desc, beneficiario: txt_(d.beneficiario).toUpperCase(), documento: txt_(d.documento).toUpperCase(),
    fecha: fecha, moneda: m.moneda, montoMoneda: m.montoMoneda, tasa: m.tasa, montoUsd: m.montoUsd, vence: txt_(d.vence) || fecha, origen: 'MANUAL', pago: null };
  if (bool_(d.pagado)) {
    const p = d.pago || {};
    x.pago = pagoDesdeCuenta_({ cuentaId: p.cuentaId, zona: zona, montoUsd: x.montoUsd, tasa: p.tasa || (m.moneda === 'BS' ? m.tasa : 0) });
    if (x.pago.moneda === 'BS' && m.moneda === 'BS') { x.pago.montoMoneda = m.montoMoneda; x.pago.tasa = m.tasa; }
    x.pago.referencia = txt_(p.referencia); x.pago.fecha = fecha;
  }
  return x;
}

/* ───────────── Registro (dentro de conLock_) ───────────── */

function numeroGasto_(zona) { return correlativo_('GT', codigoZona_(zona)); }

/** x: datosGasto_ + {origen, fijoId, periodo, cajaMovId, prestamoId, numero}. */
function crearGasto_(ses, x) {
  const id = Repo.siguiente('GASTO');
  const numero = x.numero || numeroGasto_(x.zona);
  const reps = montosReparto_(x.montoUsd, x.reparto);
  Repo.insertar('GASTOS', [{
    ID: id, NUMERO: numero, FECHA: fechaDia_(x.fecha), ZONA: x.zona, CUENTA_ID: x.cuenta.id, CATEGORIA: x.cuenta.categoria, CUENTA: x.cuenta.cuenta,
    NATURALEZA: x.naturaleza || x.cuenta.naturaleza, DESCRIPCION: x.descripcion, BENEFICIARIO: x.beneficiario || '', DOCUMENTO: x.documento || '',
    MONEDA: x.moneda, MONTO_MONEDA: x.montoMoneda, TASA: x.tasa || '', MONTO_USD: x.montoUsd, PAGADO: 0, SALDO: x.montoUsd,
    VENCE: x.vence || x.fecha, ESTADO: 'PENDIENTE', ORIGEN: x.origen || 'MANUAL', FIJO_ID: x.fijoId || '', PERIODO: x.periodo || '',
    CAJA_MOV_ID: x.cajaMovId || '', PRESTAMO_ID: x.prestamoId || '', REPARTO: textoReparto_(x.reparto),
    USUARIO: ses.usuario, CREADO: new Date(),
  }]);
  Repo.insertar('GASTOS_REPARTO', reps.map(function (r) { return { GASTO_ID: id, SEDE: r.sede, PCT: r.pct, MONTO_USD: r.monto }; }));
  if (x.pago) pagoGasto_(ses, Repo.buscar('GASTOS', 'ID', id), Object.assign({ origen: x.origen }, x.pago));
  return { id: id, numero: numero };
}

/** Registra un pago de un gasto y actualiza su saldo. p: {cuentaId, cuenta, moneda, montoMoneda, tasa, montoUsd, fecha, referencia, origen, conciliado} */
function pagoGasto_(ses, g, p) {
  const saldo = num_(g.SALDO);
  if (p.montoUsd > saldo + TOL_GASTO) throw new Error('El pago ($ ' + p.montoUsd.toFixed(2) + ') supera el saldo del gasto ($ ' + saldo.toFixed(2) + ').');
  const id = Repo.siguiente('GASTO_PAGO');
  Repo.insertar('GASTOS_PAGOS', [{
    ID: id, GASTO_ID: num_(g.ID), FECHA: fechaDia_(p.fecha), CUENTA_ID: p.cuentaId || '', CUENTA: p.cuenta, MONEDA: p.moneda,
    MONTO_MONEDA: p.montoMoneda, TASA: p.tasa || '', MONTO_USD: p.montoUsd, REFERENCIA: txt_(p.referencia), CONCILIADO: !!p.conciliado,
    ESTADO: 'ACTIVO', ORIGEN: p.origen || 'MANUAL', USUARIO: ses.usuario, CREADO: new Date(),
  }]);
  sincGasto_(num_(g.ID));
  return id;
}

/** Recalcula PAGADO, SALDO y ESTADO del gasto a partir de sus pagos activos. */
function sincGasto_(id) {
  const g = Repo.buscar('GASTOS', 'ID', id);
  if (!g || txt_(g.ESTADO) === 'ANULADO') return;
  const pagado = redondear_(Repo.buscarTodos('GASTOS_PAGOS', 'GASTO_ID', id).filter(function (p) { return txt_(p.ESTADO) === 'ACTIVO'; })
    .reduce(function (s, p) { return s + num_(p.MONTO_USD); }, 0));
  const saldo = redondear_(Math.max(0, num_(g.MONTO_USD) - pagado));
  Repo.actualizar('GASTOS', g._fila, { PAGADO: pagado, SALDO: saldo, ESTADO: saldo <= TOL_GASTO ? 'PAGADO' : 'PENDIENTE' });
}

/** Anula un gasto y sus pagos (uso interno: caja, préstamos). */
function anularGastoInterno_(ses, id, motivo) {
  const g = Repo.buscar('GASTOS', 'ID', num_(id));
  if (!g || txt_(g.ESTADO) === 'ANULADO') return;
  const pagos = Repo.buscarTodos('GASTOS_PAGOS', 'GASTO_ID', num_(id));
  pagos.forEach(function (p) { if (txt_(p.ESTADO) === 'ACTIVO') exigirFilaNoConciliada_(p); });
  pagos.forEach(function (p) {
    if (txt_(p.ESTADO) === 'ACTIVO') Repo.actualizar('GASTOS_PAGOS', p._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: motivo });
  });
  Repo.actualizar('GASTOS', g._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: motivo });
}

/* ───────────── API: registrar, pagar, anular, corregir ───────────── */

function registrarGasto(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  const x = datosGasto_(ses, d);
  return conLock_(function () {
    const r = crearGasto_(ses, x);
    auditar_(ses, 'GASTOS', 'REGISTRAR', r.numero, { cuenta: x.cuenta.nombre, usd: x.montoUsd, moneda: x.moneda, monto: x.montoMoneda, reparto: textoReparto_(x.reparto), pagado: !!x.pago });
    return getGastoObj_(r.id);
  });
}

function pagarGasto(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  d = d || {};
  return conLock_(function () {
    const g = gastoAccesible_(ses, d.gastoId);
    if (txt_(g.ESTADO) !== 'PENDIENTE') throw new Error('El gasto ' + g.NUMERO + ' no tiene saldo por pagar.');
    const p = pagoDesdeCuenta_({ cuentaId: d.cuentaId, zona: txt_(g.ZONA), monto: d.monto, montoUsd: d.montoUsd, tasa: d.tasa });
    const hoy = diaISO_(new Date());
    p.fecha = txt_(d.fecha) || hoy;
    if (p.fecha > hoy) throw new Error('La fecha del pago no puede ser futura.');
    p.referencia = d.referencia;
    pagoGasto_(ses, g, p);
    auditar_(ses, 'GASTOS', 'PAGAR', txt_(g.NUMERO), { cuenta: p.cuenta, usd: p.montoUsd, moneda: p.moneda, monto: p.montoMoneda, tasa: p.tasa });
    return getGastoObj_(num_(g.ID));
  });
}

function gastoAccesible_(ses, id) {
  const g = Repo.buscar('GASTOS', 'ID', num_(id));
  if (!g) throw new Error('El gasto no existe.');
  if (txt_(g.NATURALEZA) === 'PERSONAL' && !verPersonales_(ses)) throw new Error('No tienes acceso a ese gasto.');
  exigirReparto_(ses, leerReparto_(g.REPARTO));
  return g;
}

function anularPagoGasto(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  d = d || {};
  if (txt_(d.motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const p = Repo.buscar('GASTOS_PAGOS', 'ID', num_(d.id));
    if (!p || txt_(p.ESTADO) !== 'ACTIVO') throw new Error('El pago no existe o ya está anulado.');
    const g = gastoAccesible_(ses, p.GASTO_ID);
    if (txt_(p.ORIGEN) === 'CAJA') throw new Error('Es un egreso de caja: se anula en la caja.');
    if (txt_(p.ORIGEN) === 'PRESTAMO') throw new Error('Es el interés de un préstamo: se anula el pago en Préstamos.');
    if (txt_(p.ORIGEN) === 'PDV') throw new Error('Es la comisión de un punto de venta: se anula anulando la liquidación del lote en Bancos.');
    exigirFilaNoConciliada_(p);
    Repo.actualizar('GASTOS_PAGOS', p._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: txt_(d.motivo) });
    sincGasto_(num_(g.ID));
    auditar_(ses, 'GASTOS', 'ANULAR_PAGO', txt_(g.NUMERO), { pago: num_(p.ID), usd: num_(p.MONTO_USD), motivo: d.motivo });
    return getGastoObj_(num_(g.ID));
  });
}

function anularGasto(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  d = d || {};
  if (txt_(d.motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const g = gastoAccesible_(ses, d.id);
    if (txt_(g.ESTADO) === 'ANULADO') throw new Error('El gasto ya está anulado.');
    if (txt_(g.ORIGEN) === 'CAJA') throw new Error('Es un egreso de caja: se anula en la caja (o corrigiendo el cierre).');
    if (txt_(g.ORIGEN) === 'PRESTAMO') throw new Error('Es el interés de un préstamo: se anula el pago en Préstamos.');
    if (txt_(g.ORIGEN) === 'PDV') throw new Error('Es la comisión de un punto de venta: se anula anulando la liquidación del lote en Bancos.');
    anularGastoInterno_(ses, num_(g.ID), txt_(d.motivo));
    auditar_(ses, 'GASTOS', 'ANULAR', txt_(g.NUMERO), { usd: num_(g.MONTO_USD), motivo: d.motivo });
    return true;
  });
}

/** Corrige datos (no montos): fecha, cuenta de gasto, descripción, beneficiario, documento, vencimiento y reparto. */
function editarGasto(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  d = d || {};
  const c = d.cambios || {};
  if (txt_(d.motivo).length < 5) throw new Error('Indica el motivo de la corrección.');
  return conLock_(function () {
    const g = gastoAccesible_(ses, d.id);
    if (txt_(g.ESTADO) === 'ANULADO') throw new Error('El gasto está anulado.');
    const upd = {};
    if (c.cuentaGastoId !== undefined && num_(c.cuentaGastoId) !== num_(g.CUENTA_ID)) {
      const cg = gastoCuenta_(c.cuentaGastoId);
      if (cg.naturaleza === 'PERSONAL' && !verPersonales_(ses)) throw new Error('No tienes permiso para gastos personales.');
      Object.assign(upd, { CUENTA_ID: cg.id, CATEGORIA: cg.categoria, CUENTA: cg.cuenta, NATURALEZA: cg.naturaleza });
    }
    if (c.fecha !== undefined) { upd.FECHA = fechaDia_(c.fecha); }
    if (c.vence !== undefined) upd.VENCE = txt_(c.vence);
    ['descripcion', 'beneficiario', 'documento'].forEach(function (k) {
      if (c[k] !== undefined) upd[k.toUpperCase()] = k === 'descripcion' ? txt_(c[k]) : txt_(c[k]).toUpperCase();
    });
    if (upd.DESCRIPCION !== undefined && upd.DESCRIPCION.length < 3) throw new Error('Describe el gasto.');
    if (c.reparto) {
      const rep = repartoGasto_(txt_(g.ZONA), c.reparto);
      exigirReparto_(ses, rep);
      upd.REPARTO = textoReparto_(rep);
      reescribirSin_('GASTOS_REPARTO', Repo.filas('GASTOS_REPARTO'), function (x) { return num_(x.GASTO_ID) === num_(g.ID); });
      Repo.insertar('GASTOS_REPARTO', montosReparto_(num_(g.MONTO_USD), rep).map(function (r) { return { GASTO_ID: num_(g.ID), SEDE: r.sede, PCT: r.pct, MONTO_USD: r.monto }; }));
    }
    if (!Object.keys(upd).length) return getGastoObj_(num_(g.ID));
    Repo.actualizar('GASTOS', g._fila, upd);
    auditar_(ses, 'GASTOS', 'CORREGIR', txt_(g.NUMERO), { cambios: upd, motivo: d.motivo });
    return getGastoObj_(num_(g.ID));
  });
}

/* ───────────── Consultas ───────────── */

function gastoObj_(g, hoy, aviso) {
  const saldo = num_(g.SALDO), estado = txt_(g.ESTADO);
  const vence = g.VENCE ? fechaDia_(g.VENCE) : null;
  const dpv = vence ? Math.round((new Date(vence).setHours(0, 0, 0, 0) - hoy) / 86400000) : null;
  let alerta = estado;
  if (estado === 'PENDIENTE') alerta = dpv !== null && dpv < 0 ? 'VENCIDO' : dpv !== null && dpv <= aviso ? 'POR_VENCER' : 'PENDIENTE';
  return {
    id: num_(g.ID), numero: txt_(g.NUMERO), fecha: diaTxt_(g.FECHA), fechaISO: diaISO_(g.FECHA), zona: txt_(g.ZONA), cuentaGastoId: num_(g.CUENTA_ID),
    categoria: txt_(g.CATEGORIA), cuenta: txt_(g.CUENTA), naturaleza: txt_(g.NATURALEZA), descripcion: txt_(g.DESCRIPCION), beneficiario: txt_(g.BENEFICIARIO),
    documento: txt_(g.DOCUMENTO), moneda: txt_(g.MONEDA) || 'USD', montoMoneda: num_(g.MONTO_MONEDA), tasa: num_(g.TASA), monto: num_(g.MONTO_USD),
    pagado: num_(g.PAGADO), saldo: saldo, vence: diaTxt_(vence), venceISO: diaISO_(vence), diasParaVencer: estado === 'PENDIENTE' ? dpv : null,
    estado: estado, alerta: alerta, origen: txt_(g.ORIGEN), reparto: txt_(g.REPARTO), periodo: txt_(g.PERIODO), usuario: txt_(g.USUARIO),
    motivoAnulacion: txt_(g.MOTIVO_ANULACION), prestamoId: num_(g.PRESTAMO_ID),
  };
}
function pagoGastoObj_(p) {
  return { id: num_(p.ID), gastoId: num_(p.GASTO_ID), fecha: diaTxt_(p.FECHA), fechaISO: diaISO_(p.FECHA), cuentaId: num_(p.CUENTA_ID), cuenta: txt_(p.CUENTA),
    moneda: txt_(p.MONEDA) || 'USD', montoMoneda: num_(p.MONTO_MONEDA), tasa: num_(p.TASA), monto: num_(p.MONTO_USD), referencia: txt_(p.REFERENCIA),
    conciliado: bool_(p.CONCILIADO), estado: txt_(p.ESTADO), origen: txt_(p.ORIGEN), usuario: txt_(p.USUARIO), motivoAnulacion: txt_(p.MOTIVO_ANULACION) };
}
function getGastoObj_(id) {
  const g = Repo.buscar('GASTOS', 'ID', num_(id));
  const o = gastoObj_(g, hoy0_(), num_(config_('CXP_POR_VENCER_DIAS', '7')));
  o.repartoDet = Repo.buscarTodos('GASTOS_REPARTO', 'GASTO_ID', num_(id)).map(function (r) { return { sede: txt_(r.SEDE), pct: num_(r.PCT), monto: num_(r.MONTO_USD) }; });
  o.pagos = Repo.buscarTodos('GASTOS_PAGOS', 'GASTO_ID', num_(id)).map(pagoGastoObj_);
  return o;
}
function getGasto(token, id) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  gastoAccesible_(ses, id);
  return getGastoObj_(id);
}

/** Datos para las pantallas de gastos. */
function datosGastos(token) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['gastos', 'caja', 'prestamos']);
  const per = verPersonales_(ses);
  const t = tasaActual_();
  return {
    zonas: zonasVisibles_(ses).filter(function (z) { return z.sedes.some(function (s) { return tieneSede_(ses, s); }); }),
    sedes: sedes_().filter(function (s) { return s.activa && tieneSede_(ses, s.codigo); }).map(function (s) { return { codigo: s.codigo, nombre: s.nombre, zona: s.zona, pctGastos: s.pctGastos }; }),
    cuentasGasto: gastoCuentas_().filter(function (c) { return per || c.naturaleza !== 'PERSONAL'; }),
    cuentasEmpresa: cuentasBanco_().filter(function (c) { return c.activa; }),
    naturalezas: NATURALEZAS, verPersonales: per, catalogo: puede_(ses, 'gastos_catalogo'), tasa: t.bcv, porVencer: num_(config_('CXP_POR_VENCER_DIAS', '7')),
  };
}

/** Filtros: {zona, sede, desde, hasta, naturaleza, categoria, cuentaGastoId, estado (PENDIENTE|PAGADO|ANULADO|VENCIDO), texto, origen, anulados} */
function listarGastos(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  f = f || {};
  const per = verPersonales_(ses), hoy = hoy0_(), aviso = num_(config_('CXP_POR_VENCER_DIAS', '7'));
  const txt = norm_(f.texto);
  const filas = [];
  const tot = { monto: 0, pagado: 0, saldo: 0, vencido: 0, porNaturaleza: {}, bsBcv: 0, usdImpl: 0 };
  const T = historialTasas_(); // E19: equivalentes con las tasas del día de cada gasto
  Repo.filas('GASTOS').forEach(function (g) {
    if (!num_(g.ID)) return;
    const nat = txt_(g.NATURALEZA);
    if (nat === 'PERSONAL' && !per) return;
    const est = txt_(g.ESTADO);
    if (est === 'ANULADO' && !f.anulados && f.estado !== 'ANULADO') return;
    if (f.zona && txt_(g.ZONA) !== f.zona) return;
    const rep = leerReparto_(g.REPARTO);
    if (!rep.some(function (r) { return visibleSede_(ses, r.sede); })) return;
    let parte = 1;
    if (f.sede) { const r = rep.find(function (x) { return x.sede === f.sede; }); if (!r) return; parte = r.pct / 100; }
    const fi = diaISO_(g.FECHA);
    if (f.desde && fi < f.desde) return;
    if (f.hasta && fi > f.hasta) return;
    if (f.naturaleza && nat !== f.naturaleza) return;
    if (f.categoria && txt_(g.CATEGORIA) !== f.categoria) return;
    if (num_(f.cuentaGastoId) && num_(g.CUENTA_ID) !== num_(f.cuentaGastoId)) return;
    if (f.origen && txt_(g.ORIGEN) !== f.origen) return;
    const o = gastoObj_(g, hoy, aviso);
    if (f.estado === 'VENCIDO' ? o.alerta !== 'VENCIDO' : f.estado && est !== f.estado) return;
    if (txt && norm_([o.numero, o.descripcion, o.beneficiario, o.documento, o.categoria, o.cuenta].join(' ')).indexOf(txt) < 0) return;
    o.parte = redondear_(o.monto * parte);
    const tz = T.en(g.FECHA);
    o.bsBcv = redondear_(o.parte * (tz.bcv || 0));
    o.usdImpl = redondear_(tz.bcv && tz.impl ? o.parte * tz.bcv / tz.impl : o.parte);
    filas.push(o);
    if (est === 'ANULADO') return;
    tot.bsBcv += o.bsBcv; tot.usdImpl += o.usdImpl;
    tot.monto += o.parte; tot.pagado += o.pagado * parte; tot.saldo += o.saldo * parte;
    if (o.alerta === 'VENCIDO') tot.vencido += o.saldo * parte;
    tot.porNaturaleza[nat] = (tot.porNaturaleza[nat] || 0) + o.parte;
  });
  filas.sort(function (a, b) { return a.fechaISO < b.fechaISO ? 1 : a.fechaISO > b.fechaISO ? -1 : b.id - a.id; });
  ['monto', 'pagado', 'saldo', 'vencido', 'bsBcv', 'usdImpl'].forEach(function (k) { tot[k] = redondear_(tot[k]); });
  Object.keys(tot.porNaturaleza).forEach(function (k) { tot.porNaturaleza[k] = redondear_(tot.porNaturaleza[k]); });
  return { filas: filas.slice(0, num_(f.limite) || 2000), total: filas.length, totales: tot };
}
function norm_(s) { return txt_(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

/* ───────────── Conciliación contra el banco ───────────── */

/** Pagos de gastos desde las cuentas de la empresa (no los de caja ni los intereses de préstamos, que se tildan en su lugar). f {cuentaId, desde, hasta, conciliado: SI|NO, zona} */
function conciliacionGastos(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  f = f || {};
  const gastos = {};
  const per = verPersonales_(ses);
  Repo.filas('GASTOS').forEach(function (g) {
    if (!num_(g.ID) || txt_(g.ESTADO) === 'ANULADO') return;
    if (txt_(g.NATURALEZA) === 'PERSONAL' && !per) return;
    if (f.zona && txt_(g.ZONA) !== f.zona) return;
    if (!leerReparto_(g.REPARTO).some(function (r) { return visibleSede_(ses, r.sede); })) return;
    gastos[num_(g.ID)] = g;
  });
  const cuentas = {}, pagos = [];
  Repo.filas('GASTOS_PAGOS').forEach(function (p) {
    const g = gastos[num_(p.GASTO_ID)];
    if (!g || txt_(p.ESTADO) !== 'ACTIVO' || !num_(p.CUENTA_ID) || txt_(p.ORIGEN) === 'PRESTAMO') return;
    const fi = diaISO_(p.FECHA);
    if (f.desde && fi < f.desde) return;
    if (f.hasta && fi > f.hasta) return;
    const k = num_(p.CUENTA_ID);
    const c = cuentas[k] = cuentas[k] || { cuentaId: k, cuenta: txt_(p.CUENTA), moneda: txt_(p.MONEDA) || 'USD', pagos: 0, total: 0, totalUsd: 0, conciliado: 0, pendiente: 0 };
    const conc = bool_(p.CONCILIADO);
    c.pagos++; c.total += num_(p.MONTO_MONEDA); c.totalUsd += num_(p.MONTO_USD);
    if (conc) c.conciliado += num_(p.MONTO_MONEDA); else c.pendiente += num_(p.MONTO_MONEDA);
    if (num_(f.cuentaId) && k !== num_(f.cuentaId)) return;
    if (f.conciliado === 'SI' && !conc) return;
    if (f.conciliado === 'NO' && conc) return;
    const o = pagoGastoObj_(p);
    o.numero = txt_(g.NUMERO); o.descripcion = txt_(g.DESCRIPCION); o.categoria = txt_(g.CATEGORIA); o.cuentaGasto = txt_(g.CUENTA); o.beneficiario = txt_(g.BENEFICIARIO);
    pagos.push(o);
  });
  pagos.sort(function (a, b) { return a.fechaISO < b.fechaISO ? -1 : a.fechaISO > b.fechaISO ? 1 : a.id - b.id; });
  const lista = Object.keys(cuentas).map(function (k) {
    const c = cuentas[k];
    ['total', 'totalUsd', 'conciliado', 'pendiente'].forEach(function (x) { c[x] = redondear_(c[x]); });
    return c;
  }).sort(function (a, b) { return a.cuenta.localeCompare(b.cuenta); });
  const sel = pagos.reduce(function (s, p) { s.monto += p.montoMoneda; s.usd += p.monto; return s; }, { monto: 0, usd: 0 });
  return { cuentas: lista, pagos: pagos.slice(0, 1500), totalPagos: pagos.length, seleccion: { monto: redondear_(sel.monto), usd: redondear_(sel.usd) }, ids: pagos.map(function (p) { return p.id; }) };
}

/** d: {ids: [..], conciliado} — también "tildar todo lo filtrado" (la pantalla manda todos los ids del filtro). */
function conciliarPagosGasto(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  d = d || {};
  const ids = {};
  (d.ids || []).forEach(function (i) { ids[num_(i)] = true; });
  if (!Object.keys(ids).length) return { cambiados: 0 };
  return conLock_(function () {
    const valor = !!d.conciliado;
    const per = verPersonales_(ses);
    const gastos = {};
    Repo.filas('GASTOS').forEach(function (g) { gastos[num_(g.ID)] = g; });
    const sh = Repo.hoja('GASTOS_PAGOS');
    const h = Repo.encabezados('GASTOS_PAGOS');
    const col = h.indexOf('CONCILIADO');
    let n = 0;
    Repo.filas('GASTOS_PAGOS').forEach(function (p) {
      if (!ids[num_(p.ID)] || bool_(p.CONCILIADO) === valor || txt_(p.ESTADO) !== 'ACTIVO') return;
      const g = gastos[num_(p.GASTO_ID)];
      if (!g || (txt_(g.NATURALEZA) === 'PERSONAL' && !per)) return;
      if (!leerReparto_(g.REPARTO).some(function (r) { return tieneSede_(ses, r.sede); })) return;
      sh.getRange(p._fila, col + 1).setValue(valor);
      n++;
    });
    if (n) auditar_(ses, 'GASTOS', valor ? 'CONCILIAR' : 'DESCONCILIAR', n + ' pagos', { ids: Object.keys(ids).slice(0, 50) });
    return { cambiados: n };
  });
}

/* ───────────── Gastos fijos mensuales ───────────── */

function listarGastosFijos(token) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  const per = verPersonales_(ses);
  const cg = {};
  gastoCuentas_().forEach(function (c) { cg[c.id] = c; });
  return Repo.filas('GASTOS_FIJOS').filter(function (x) { return num_(x.ID); }).map(function (x) {
    const c = cg[num_(x.CUENTA_ID)] || {};
    return { id: num_(x.ID), cuentaGastoId: num_(x.CUENTA_ID), cuentaGasto: c.nombre || '', naturaleza: c.naturaleza || '', descripcion: txt_(x.DESCRIPCION),
      beneficiario: txt_(x.BENEFICIARIO), zona: txt_(x.ZONA), reparto: txt_(x.REPARTO), moneda: txt_(x.MONEDA) || 'USD', monto: num_(x.MONTO), dia: num_(x.DIA) || 1, activo: bool_(x.ACTIVO) };
  }).filter(function (x) {
    return (per || x.naturaleza !== 'PERSONAL') && leerReparto_(x.reparto).some(function (r) { return visibleSede_(ses, r.sede); });
  });
}

function guardarGastoFijo(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  d = d || {};
  const cg = gastoCuenta_(d.cuentaGastoId);
  if (cg.naturaleza === 'PERSONAL' && !verPersonales_(ses)) throw new Error('No tienes permiso para gastos personales.');
  const rep = repartoGasto_(txt_(d.zona), d.reparto);
  exigirReparto_(ses, rep);
  if (txt_(d.descripcion).length < 3) throw new Error('Describe el gasto fijo.');
  if (!(num_(d.monto) > 0)) throw new Error('Indica el monto.');
  const dia = Math.min(28, Math.max(1, Math.floor(num_(d.dia) || 1)));
  return conLock_(function () {
    const fila = { CUENTA_ID: cg.id, DESCRIPCION: txt_(d.descripcion), BENEFICIARIO: txt_(d.beneficiario).toUpperCase(), ZONA: txt_(d.zona), REPARTO: textoReparto_(rep),
      MONEDA: txt_(d.moneda) === 'BS' ? 'BS' : 'USD', MONTO: redondear_(num_(d.monto)), DIA: dia, ACTIVO: d.activo === undefined ? true : bool_(d.activo) };
    let id = num_(d.id);
    if (id) {
      const r = Repo.buscar('GASTOS_FIJOS', 'ID', id);
      if (!r) throw new Error('El gasto fijo no existe.');
      Repo.actualizar('GASTOS_FIJOS', r._fila, fila);
    } else {
      id = Repo.siguiente('GASTO_FIJO');
      Object.assign(fila, { ID: id, USUARIO: ses.usuario, CREADO: new Date() });
      Repo.insertar('GASTOS_FIJOS', [fila]);
    }
    auditar_(ses, 'GASTOS', 'GASTO_FIJO', fila.DESCRIPCION, fila);
    return { id: id };
  });
}

/** Crea como "por pagar" los gastos fijos activos del mes (periodo 'yyyy-mm') que aún no se generaron. */
function generarGastosFijos(token, periodo) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  periodo = txt_(periodo) || diaISO_(new Date()).slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(periodo)) throw new Error('Periodo inválido.');
  const fijos = listarGastosFijos(token).filter(function (x) { return x.activo; });
  return conLock_(function () {
    const ya = {};
    Repo.filas('GASTOS').forEach(function (g) { if (num_(g.FIJO_ID) && txt_(g.PERIODO) === periodo && txt_(g.ESTADO) !== 'ANULADO') ya[num_(g.FIJO_ID)] = true; });
    const creados = [];
    fijos.forEach(function (x) {
      if (ya[x.id]) return;
      if (!leerReparto_(x.reparto).every(function (r) { return tieneSede_(ses, r.sede); })) return;
      const cg = gastoCuenta_(x.cuentaGastoId);
      const fecha = periodo + '-' + ('0' + x.dia).slice(-2);
      const m = montoMoneda_(x.moneda, x.monto, 0, 0);
      const r = crearGasto_(ses, { zona: x.zona, cuenta: cg, reparto: leerReparto_(x.reparto), descripcion: x.descripcion + ' · ' + periodo, beneficiario: x.beneficiario,
        documento: '', fecha: fecha, vence: fecha, moneda: m.moneda, montoMoneda: m.montoMoneda, tasa: m.tasa, montoUsd: m.montoUsd, origen: 'FIJO', fijoId: x.id, periodo: periodo });
      creados.push(r.numero);
    });
    if (creados.length) auditar_(ses, 'GASTOS', 'GENERAR_FIJOS', periodo, { creados: creados });
    return { periodo: periodo, creados: creados.length, numeros: creados, yaGenerados: Object.keys(ya).length };
  });
}

/* ───────────── Indicadores ───────────── */

/** f {zona, sede, desde, hasta}. Montos según la parte de cada tienda. */
function indicadoresGastos(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'gastos');
  f = f || {};
  const R = rangoReporte_({ desde: f.desde || diaISO_(new Date()).slice(0, 5) + '01-01', hasta: f.hasta });
  const per = verPersonales_(ses);
  const enSede = function (s) { return (f.sede ? s === f.sede : visibleSede_(ses, s)) && (!f.zona || zonaDeSede_(s) === f.zona); };
  const g = {};
  Repo.filas('GASTOS').forEach(function (x) {
    if (!num_(x.ID) || txt_(x.ESTADO) === 'ANULADO' || !R.dentro(x.FECHA)) return;
    if (txt_(x.NATURALEZA) === 'PERSONAL' && !per) return;
    g[num_(x.ID)] = x;
  });
  const meses = {}, cats = {}, tiendas = {};
  const mes = function (k) { return meses[k] = meses[k] || { mes: k, OPERATIVO: 0, FINANCIERO: 0, PERSONAL: 0, INVERSION: 0, POR_COBRAR: 0, TERCEROS: 0, ventas: 0 }; };
  const tienda = function (s) { return tiendas[s] = tiendas[s] || { sede: s, OPERATIVO: 0, FINANCIERO: 0, PERSONAL: 0, INVERSION: 0, POR_COBRAR: 0, TERCEROS: 0, ventas: 0 }; };
  Repo.filas('GASTOS_REPARTO').forEach(function (r) {
    const x = g[num_(r.GASTO_ID)];
    if (!x || !enSede(txt_(r.SEDE))) return;
    const nat = txt_(x.NATURALEZA) || 'OPERATIVO', m = num_(r.MONTO_USD), k = diaISO_(x.FECHA).slice(0, 7);
    mes(k)[nat] += m;
    tienda(txt_(r.SEDE))[nat] += m;
    const ck = nat + '|' + txt_(x.CATEGORIA);
    const c = cats[ck] = cats[ck] || { categoria: txt_(x.CATEGORIA), naturaleza: nat, monto: 0, cuentas: {} };
    c.monto += m; c.cuentas[txt_(x.CUENTA)] = (c.cuentas[txt_(x.CUENTA)] || 0) + m;
  });
  // Venta neta del período (notas vendidas + diferencias de devoluciones y cambios).
  Repo.filas('NOTAS').forEach(function (n) {
    if (!notaVendida_(n) || !enSede(txt_(n.SEDE)) || !R.dentro(n.FECHA)) return;
    mes(diaISO_(n.FECHA).slice(0, 7)).ventas += num_(n.TOTAL_USD); tienda(txt_(n.SEDE)).ventas += num_(n.TOTAL_USD);
  });
  Repo.filas('DEVOLUCIONES').forEach(function (d) {
    if (!num_(d.ID) || !enSede(txt_(d.SEDE)) || !R.dentro(d.FECHA)) return;
    mes(diaISO_(d.FECHA).slice(0, 7)).ventas += num_(d.DIFERENCIA); tienda(txt_(d.SEDE)).ventas += num_(d.DIFERENCIA);
  });
  const cerrar = function (o) {
    Object.keys(NATURALEZAS).concat(['ventas']).forEach(function (k) { o[k] = redondear_(o[k]); });
    o.pctOperativo = o.ventas ? redondear_(o.OPERATIVO / o.ventas * 100, 1) : null;
    o.pctTotal = o.ventas ? redondear_((o.OPERATIVO + o.FINANCIERO) / o.ventas * 100, 1) : null;
    if (!per) delete o.PERSONAL;
    return o;
  };
  const listaMeses = Object.keys(meses).sort().map(function (k) { return cerrar(meses[k]); });
  const tot = cerrar(listaMeses.reduce(function (t, m) { Object.keys(NATURALEZAS).concat(['ventas']).forEach(function (k) { t[k] += m[k] || 0; }); return t; },
    { mes: 'TOTAL', OPERATIVO: 0, FINANCIERO: 0, PERSONAL: 0, INVERSION: 0, POR_COBRAR: 0, TERCEROS: 0, ventas: 0 }));
  const listaCats = Object.keys(cats).map(function (k) {
    const c = cats[k];
    c.monto = redondear_(c.monto);
    c.pct = tot[c.naturaleza] ? redondear_(c.monto / tot[c.naturaleza] * 100, 1) : 0;
    c.cuentas = Object.keys(c.cuentas).map(function (n) { return { cuenta: n, monto: redondear_(c.cuentas[n]) }; }).sort(function (a, b) { return b.monto - a.monto; });
    return c;
  }).sort(function (a, b) { return b.monto - a.monto; });
  // Por pagar (a hoy, sin importar el rango).
  const hoy = hoy0_();
  const pend = { saldo: 0, vencido: 0, cantidad: 0 };
  Repo.filas('GASTOS').forEach(function (x) {
    if (txt_(x.ESTADO) !== 'PENDIENTE' || (txt_(x.NATURALEZA) === 'PERSONAL' && !per)) return;
    const rep = leerReparto_(x.REPARTO).filter(function (r) { return enSede(r.sede); });
    if (!rep.length) return;
    const parte = rep.reduce(function (s, r) { return s + r.pct; }, 0) / 100;
    pend.saldo += num_(x.SALDO) * parte; pend.cantidad++;
    const v = x.VENCE ? fechaDia_(x.VENCE) : null;
    if (v && new Date(v).setHours(0, 0, 0, 0) < hoy) pend.vencido += num_(x.SALDO) * parte;
  });
  pend.saldo = redondear_(pend.saldo); pend.vencido = redondear_(pend.vencido);
  return { desde: R.desde, hasta: R.hasta, meses: listaMeses, totales: tot, categorias: listaCats,
    tiendas: Object.keys(tiendas).sort().map(function (k) { return cerrar(tiendas[k]); }), porPagar: pend, verPersonales: per };
}

/* ───────────── Egreso de caja = gasto ───────────── */

/** Lo llama registrarEgreso (dentro de su lock). */
function gastoDeEgreso_(ses, c, mov, cuentaGastoId, tasa) {
  const cg = gastoCuenta_(cuentaGastoId);
  if (cg.naturaleza === 'PERSONAL' && !verPersonales_(ses)) throw new Error('No tienes permiso para registrar retiros de socios desde la caja.');
  const sede = txt_(c.SEDE), zona = zonaDeSede_(sede);
  const m = montoMoneda_(mov.MONEDA, mov.MONTO, num_(tasa) || 0, 0);
  const r = crearGasto_(ses, {
    zona: zona, cuenta: cg, reparto: [{ sede: sede, pct: 100 }], descripcion: txt_(mov.MOTIVO), beneficiario: '', documento: txt_(mov.DOCUMENTO),
    fecha: diaISO_(new Date()), moneda: m.moneda, montoMoneda: m.montoMoneda, tasa: m.tasa, montoUsd: m.montoUsd, origen: 'CAJA', cajaMovId: num_(mov.ID),
    pago: { cuentaId: 0, cuenta: 'CAJA ' + txt_(c.NUMERO), moneda: m.moneda, montoMoneda: m.montoMoneda, tasa: m.tasa, montoUsd: m.montoUsd, fecha: diaISO_(new Date()), conciliado: true },
  });
  return r;
}

/** Cuenta de gasto del delivery (la crea si no existe). TIENDA: gasto operativo · CLIENTE: por cuenta del cliente (no es gasto). */
function cuentaDelivery_(paga) {
  const nombre = paga === 'TIENDA' ? 'DELIVERY PAGADO POR LA TIENDA' : 'DELIVERY COBRADO AL CLIENTE';
  const nat = paga === 'TIENDA' ? 'OPERATIVO' : 'TERCEROS';
  let c = gastoCuentas_().find(function (x) { return x.categoria === 'DELIVERY' && x.cuenta === nombre; });
  if (!c) {
    Repo.insertar('GASTO_CUENTAS', [{ ID: Repo.siguiente('GASTO_CUENTA'), CATEGORIA: 'DELIVERY', CUENTA: nombre, NATURALEZA: nat, ACTIVA: true, OBSERVACION: 'Creada por el delivery de las notas' }]);
    c = gastoCuentas_().find(function (x) { return x.categoria === 'DELIVERY' && x.cuenta === nombre; });
  }
  return c;
}

/** Cuentas de gasto que se ofrecen al registrar un egreso de caja. */
function cuentasGastoCaja(token) {
  const ses = sesion_(token);
  exigir_(ses, 'caja');
  const per = verPersonales_(ses);
  return gastoCuentas_().filter(function (c) { return c.activa && (per || c.naturaleza !== 'PERSONAL'); })
    .map(function (c) { return { id: c.id, nombre: c.nombre, naturaleza: c.naturaleza }; });
}

/* ───────────── Importación del histórico de gastos ───────────── */

const TIENDAS_HISTORICO = { AVIADORES: 'AV', 'SAN JACINTO': 'SJ', ESTE: 'BQ', OESTE: 'BQO', 'BARQUISIMETO ESTE': 'BQ', 'BARQUISIMETO OESTE': 'BQO' };
const NATURALEZA_TIPO = { 'GASTOS TIENDA': 'OPERATIVO', 'GASTOS PERSONALES': 'PERSONAL', INTERESES: 'FINANCIERO', INVERSIONES: 'INVERSION',
  'CUENTAS X COBRAR': 'POR_COBRAR', 'CUENTAS POR COBRAR': 'POR_COBRAR' };

function naturalezaCategoria_(cat) {
  if (/SOCIO|MAMA|DEIRI|PERSONAL/.test(cat)) return 'PERSONAL';
  if (/INTERES/.test(cat)) return 'FINANCIERO';
  if (/INVERSION/.test(cat)) return 'INVERSION';
  if (/PRESTAMO/.test(cat)) return 'POR_COBRAR';
  return 'OPERATIVO';
}

function filasHistoricoGastos_(texto) {
  const m = parsearCsv_(texto);
  if (m.length < 2) throw new Error('El archivo no tiene filas.');
  const h = m[0].map(function (x) { return txt_(x).toUpperCase(); });
  ['FECHA', 'TIENDA', 'CATEGORIA', 'CUENTA', 'DOLARES'].forEach(function (k) { if (h.indexOf(k) < 0) throw new Error('Al archivo le falta la columna ' + k + '. Exporta la hoja DATOS de "Gestión de Gastos" como CSV.'); });
  const v = function (r, k) { const i = h.indexOf(k); return i < 0 ? '' : txt_(r[i]); };
  const sedesCod = {};
  sedes_().forEach(function (s) { sedesCod[s.codigo] = s.codigo; sedesCod[normNombre_(s.nombre)] = s.codigo; });
  return m.slice(1).map(function (r, i) {
    const tienda = v(r, 'TIENDA').toUpperCase().replace(/\s+/g, ' ');
    let cat = v(r, 'CATEGORIA').toUpperCase().replace(/\s+/g, ' '), tipo = v(r, 'TIPO').toUpperCase().replace(/\s+/g, ' ');
    let cruzada = false;
    if (!NATURALEZA_TIPO[tipo] && NATURALEZA_TIPO[cat] && tipo) { const t = cat; cat = tipo; tipo = t; cruzada = true; }
    const obs = v(r, 'OBSERVACION');
    const tag = /\[\s*([\d.,]+)\s*%\s*([^\]]+)\]/.exec(obs);
    return {
      linea: i + 2, fecha: fechaTexto_(v(r, 'FECHA')), fechaTxt: v(r, 'FECHA'), tiendaTxt: tienda,
      sede: TIENDAS_HISTORICO[tienda] || sedesCod[tienda] || sedesCod[normNombre_(tienda)] || '',
      categoria: cat, cuenta: v(r, 'CUENTA').toUpperCase().replace(/\s+/g, ' '), tipoPago: v(r, 'TIPO PAGO').toUpperCase().replace(/\s+/g, ' '),
      dolares: numeroTexto_(v(r, 'DOLARES')), tasa: numeroTexto_(v(r, 'TASA')) || 0, bolivares: numeroTexto_(v(r, 'BOLIVARES')) || 0,
      tipo: tipo, naturaleza: NATURALEZA_TIPO[tipo] || naturalezaCategoria_(cat), sinTipo: !NATURALEZA_TIPO[tipo], cruzada: cruzada,
      observacion: obs.replace(/\s*\[[^\]]*%[^\]]*\]\s*/g, ' ').trim(), pct: tag ? numeroTexto_(tag[1]) : 0,
    };
  });
}

/**
 * d {zona, csv, desde, hasta, confirmar}. Sin confirmar devuelve el análisis.
 * Las filas hermanas "[70% AVIADORES]" / "[30% SAN JACINTO]" (misma fecha, cuenta, pago y observación) se unen en un gasto repartido.
 */
function importarHistoricoGastos(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  d = d || {};
  const z = zonas_().find(function (x) { return x.codigo === txt_(d.zona); });
  if (!z) throw new Error('Elige la zona.');
  const filas = filasHistoricoGastos_(d.csv);
  const dudosas = [], validas = [];
  let cruzadas = 0, sinTipo = 0;
  filas.forEach(function (f) {
    if (!f.fechaTxt && !f.categoria && !f.dolares) return;
    if (!f.fecha) { dudosas.push({ linea: f.linea, motivo: 'Fecha ilegible (no se importa)', texto: f.fechaTxt + ' ' + f.cuenta }); return; }
    if (d.desde && f.fecha < d.desde) return;
    if (d.hasta && f.fecha > d.hasta) return;
    if (!f.sede) { dudosas.push({ linea: f.linea, motivo: 'Tienda desconocida "' + f.tiendaTxt + '" (no se importa)', texto: f.fechaTxt + ' ' + f.cuenta + ' $' + f.dolares }); return; }
    if (z.sedes.indexOf(f.sede) < 0) { dudosas.push({ linea: f.linea, motivo: 'La tienda ' + f.sede + ' no es de ' + z.nombre + ' (no se importa)', texto: f.cuenta }); return; }
    if (isNaN(f.dolares) || !(f.dolares > 0)) { dudosas.push({ linea: f.linea, motivo: 'Monto vacío, cero o negativo (no se importa)', texto: f.fechaTxt + ' ' + f.cuenta + ' ' + f.dolares }); return; }
    if (!f.categoria) { f.categoria = 'SIN CLASIFICAR'; dudosas.push({ linea: f.linea, motivo: 'Sin categoría: se importa como SIN CLASIFICAR', texto: f.cuenta + ' $' + f.dolares }); }
    if (!f.cuenta) f.cuenta = 'VARIOS';
    if (f.cruzada) cruzadas++;
    if (f.sinTipo) sinTipo++;
    validas.push(f);
  });
  // Unir las filas hermanas.
  const gastos = [];
  for (let i = 0; i < validas.length; i++) {
    const a = validas[i], b = validas[i + 1];
    const clave = function (x) { return [x.fecha, x.categoria, x.cuenta, x.tipoPago, x.naturaleza, x.observacion].join('|'); };
    if (a.pct && b && b.pct && b.sede !== a.sede && clave(a) === clave(b)) {
      gastos.push({ filas: [a, b] }); i++;
    } else gastos.push({ filas: [a] });
  }
  gastos.forEach(function (gx) {
    const fs = gx.filas, f0 = fs[0];
    gx.usd = redondear_(fs.reduce(function (s, x) { return s + x.dolares; }, 0));
    gx.bs = redondear_(fs.reduce(function (s, x) { return s + x.bolivares; }, 0));
    gx.reparto = fs.length === 1 ? [{ sede: f0.sede, pct: 100 }] : fs.map(function (x) { return { sede: x.sede, pct: redondear_(x.dolares / gx.usd * 100, 4) }; });
    gx.f = f0;
  });
  // Catálogo y cuentas de pago.
  const existentes = {};
  gastoCuentas_().forEach(function (c) { existentes[c.categoria + '|' + c.cuenta] = c; });
  const nuevasCat = {};
  gastos.forEach(function (gx) {
    const k = gx.f.categoria + '|' + gx.f.cuenta;
    if (existentes[k]) return;
    const n = nuevasCat[k] = nuevasCat[k] || { categoria: gx.f.categoria, cuenta: gx.f.cuenta, nat: {}, gastos: 0 };
    n.nat[gx.f.naturaleza] = (n.nat[gx.f.naturaleza] || 0) + 1; n.gastos++;
  });
  const listaCat = Object.keys(nuevasCat).map(function (k) {
    const n = nuevasCat[k];
    n.naturaleza = Object.keys(n.nat).sort(function (a, b) { return n.nat[b] - n.nat[a]; })[0];
    delete n.nat;
    return n;
  }).sort(function (a, b) { return (a.categoria + a.cuenta).localeCompare(b.categoria + b.cuenta); });
  const ctas = {};
  gastos.forEach(function (gx) { const k = gx.f.tipoPago; if (!k) return; ctas[k] = (ctas[k] || 0) + 1; });
  const cuentasEmp = cuentasBanco_();
  const listaCtas = Object.keys(ctas).sort().map(function (k) {
    const e = cuentasEmp.find(function (x) { return x.nombre.toUpperCase() === k || x.alias.toUpperCase() === k; });
    return Object.assign({ nombre: k, gastos: ctas[k], existe: e ? e.nombre : '' }, tipoCuentaSugerido_(k));
  });
  const porNat = {}, porSede = {};
  gastos.forEach(function (gx) {
    porNat[gx.f.naturaleza] = redondear_((porNat[gx.f.naturaleza] || 0) + gx.usd);
    gx.reparto.forEach(function (r) { porSede[r.sede] = redondear_((porSede[r.sede] || 0) + gx.usd * r.pct / 100); });
  });
  const previos = Repo.filas('GASTOS').filter(function (g) { return txt_(g.ZONA) === z.codigo && txt_(g.ORIGEN) === 'IMPORTACION'; }).length;
  const fechas = validas.map(function (f) { return f.fecha; }).sort();
  const analisis = { zona: z.codigo, zonaNombre: z.nombre, filas: filas.length, validas: validas.length, gastos: gastos.length,
    unidos: gastos.filter(function (gx) { return gx.filas.length > 1; }).length, cruzadas: cruzadas, sinTipo: sinTipo,
    desde: fechas[0] || '', hasta: fechas[fechas.length - 1] || '', total: redondear_(gastos.reduce(function (s, gx) { return s + gx.usd; }, 0)),
    porNaturaleza: porNat, porSede: porSede, categoriasNuevas: listaCat, cuentas: listaCtas, dudosas: dudosas.slice(0, 200), totalDudosas: dudosas.length, previos: previos };
  if (!d.confirmar) return analisis;
  if (previos) throw new Error('El histórico de gastos de ' + z.nombre + ' ya se importó (' + previos + ' gastos). Para repetirlo, primero deshaz la importación anterior.');

  return conLock_(function () {
    // 1. Catálogo y cuentas de la empresa que falten.
    if (listaCat.length) {
      const base = Repo.reservar('GASTO_CUENTA', listaCat.length);
      Repo.insertar('GASTO_CUENTAS', listaCat.map(function (n, i) {
        return { ID: base + i + 1, CATEGORIA: n.categoria, CUENTA: n.cuenta, NATURALEZA: n.naturaleza, ACTIVA: true, OBSERVACION: 'Importada del histórico de ' + z.nombre };
      }));
    }
    const catalogo = {};
    gastoCuentas_().forEach(function (c) { catalogo[c.categoria + '|' + c.cuenta] = c; });
    const idCuenta = {};
    listaCtas.forEach(function (c) {
      const e = cuentasBanco_().find(function (x) { return x.nombre.toUpperCase() === c.nombre || x.alias.toUpperCase() === c.nombre; });
      idCuenta[c.nombre] = e ? { id: e.id, nombre: e.nombre, moneda: e.moneda }
        : { id: guardarCuenta_(ses, { id: 0, banco: '', numero: '', alias: c.nombre, tipo: c.tipo, moneda: c.moneda, activa: true, zona: z.codigo }), nombre: c.nombre, moneda: c.moneda };
    });
    // 2. Gastos, reparto y pagos (todos pagados, sin conciliar).
    gastos.sort(function (a, b) { return a.f.fecha < b.f.fecha ? -1 : a.f.fecha > b.f.fecha ? 1 : a.f.linea - b.f.linea; });
    const baseG = Repo.reservar('GASTO', gastos.length), baseP = Repo.reservar('GASTO_PAGO', gastos.length);
    const cod = codigoZona_(z.codigo), baseN = Repo.reservar('GT_' + cod, gastos.length);
    const G = [], RP = [], P = [];
    const ahora = new Date();
    gastos.forEach(function (gx, i) {
      const f = gx.f, id = baseG + i + 1, cg = catalogo[f.categoria + '|' + f.cuenta];
      const cta = f.tipoPago ? idCuenta[f.tipoPago] : null;
      const moneda = cta ? cta.moneda : (gx.bs > 0 && f.tasa > 0 ? 'BS' : 'USD');
      const montoMon = moneda === 'BS' ? (gx.bs || redondear_(gx.usd * f.tasa)) : gx.usd;
      const tasa = moneda === 'BS' ? (f.tasa || (gx.usd ? redondear_(gx.bs / gx.usd, 4) : 0)) : '';
      const fecha = fechaDia_(f.fecha);
      G.push({ ID: id, NUMERO: 'GT-' + cod + '-' + ('000000' + (baseN + i + 1)).slice(-6), FECHA: fecha, ZONA: z.codigo, CUENTA_ID: cg.id, CATEGORIA: cg.categoria, CUENTA: cg.cuenta,
        NATURALEZA: f.naturaleza, DESCRIPCION: f.observacion || cg.cuenta, BENEFICIARIO: '', DOCUMENTO: '', MONEDA: moneda, MONTO_MONEDA: montoMon, TASA: tasa,
        MONTO_USD: gx.usd, PAGADO: gx.usd, SALDO: 0, VENCE: fecha, ESTADO: 'PAGADO', ORIGEN: 'IMPORTACION', FIJO_ID: '', PERIODO: '', CAJA_MOV_ID: '', PRESTAMO_ID: '',
        REPARTO: textoReparto_(gx.reparto), USUARIO: ses.usuario, CREADO: ahora });
      montosReparto_(gx.usd, gx.reparto).forEach(function (r) { RP.push({ GASTO_ID: id, SEDE: r.sede, PCT: r.pct, MONTO_USD: r.monto }); });
      P.push({ ID: baseP + i + 1, GASTO_ID: id, FECHA: fecha, CUENTA_ID: cta ? cta.id : '', CUENTA: cta ? cta.nombre : 'SIN INDICAR', MONEDA: moneda, MONTO_MONEDA: montoMon,
        TASA: tasa, MONTO_USD: gx.usd, REFERENCIA: '', CONCILIADO: false, ESTADO: 'ACTIVO', ORIGEN: 'IMPORTACION', USUARIO: ses.usuario, CREADO: ahora });
    });
    Repo.insertarLotes('GASTOS', G);
    Repo.insertarLotes('GASTOS_REPARTO', RP);
    Repo.insertarLotes('GASTOS_PAGOS', P);
    auditar_(ses, 'GASTOS', 'IMPORTAR_HISTORICO', z.nombre, { gastos: G.length, filas: validas.length, unidos: analisis.unidos, categorias: listaCat.length, total: analisis.total });
    return Object.assign(analisis, { importado: true, creados: G.length, categoriasCreadas: listaCat.length });
  });
}

function deshacerImportacionGastos(token, zona) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  return conLock_(function () {
    const ids = {};
    Repo.filas('GASTOS').forEach(function (g) { if (txt_(g.ZONA) === zona && txt_(g.ORIGEN) === 'IMPORTACION') ids[num_(g.ID)] = true; });
    const n = reescribirSin_('GASTOS', Repo.filas('GASTOS'), function (g) { return ids[num_(g.ID)]; });
    reescribirSin_('GASTOS_REPARTO', Repo.filas('GASTOS_REPARTO'), function (r) { return ids[num_(r.GASTO_ID)]; });
    reescribirSin_('GASTOS_PAGOS', Repo.filas('GASTOS_PAGOS'), function (p) { return ids[num_(p.GASTO_ID)]; });
    auditar_(ses, 'GASTOS', 'DESHACER_IMPORTACION', zona, { gastos: n });
    return n;
  });
}
