/**
 * ERP Repuestos Chinos v3.1 — Cuenta corriente de proveedores (cuentas por pagar).
 *
 * Cada proveedor tiene una cuenta por ZONA (Maracay = AV + SJ, Barquisimeto = BQ + BQO), en dólares.
 *  · Cargos (CXP_DOCS): cada compra registrada (su total con el descuento y el IVA ya prorrateados),
 *    notas de débito, ajustes y el histórico importado de las hojas anteriores. Cada cargo lleva su saldo.
 *  · Abonos (CXP_ABONOS): pagos desde cualquier cuenta de la empresa y en cualquier moneda, notas de
 *    crédito (incluidas las de garantías), descuentos y ajustes.
 *  · Un abono se reparte entre los cargos abiertos del más antiguo al más nuevo (o como se indique a mano)
 *    y queda anotado en CXP_APLICA. Lo que sobra queda como saldo a favor y se aplica solo a los cargos nuevos.
 *  · Pago en bolívares: abona Bs ÷ tasa acordada con el proveedor. Se guarda la BCV del día y el
 *    diferencial cambiario = Bs ÷ implícita del día − abono (E18; positivo = gasto, negativo = ahorro).
 */

const TIPOS_CARGO = { FACTURA: 'Factura', NOTA: 'Nota de entrega', NOTA_DEBITO: 'Nota de débito', AJUSTE: 'Ajuste (cargo)', SALDO_INICIAL: 'Saldo inicial' };
const TIPOS_ABONO = { PAGO: 'Pago', NOTA_CREDITO: 'Nota de crédito', DESCUENTO: 'Descuento', AJUSTE: 'Ajuste (abono)' };
const TOL_CXP = 0.009;
const CODIGOS_ZONA = { MARACAY: 'MCY', BARQUISIMETO: 'BQT' };

/* ───────────── Zonas ───────────── */

function nombreZona_(z) { return txt_(z).toLowerCase().replace(/(^|\s)\S/g, function (x) { return x.toUpperCase(); }); }
function codigoZona_(z) { return CODIGOS_ZONA[z] || txt_(z).replace(/[^A-Z0-9]/gi, '').slice(0, 3).toUpperCase(); }

/** [{codigo, nombre, sedes:[...]}] de las tiendas activas. */
function zonas_() {
  const m = {};
  sedes_().filter(function (s) { return s.activa; }).forEach(function (s) {
    (m[s.zona] = m[s.zona] || { codigo: s.zona, nombre: nombreZona_(s.zona), sedes: [] }).sedes.push(s.codigo);
  });
  return Object.keys(m).map(function (k) { return m[k]; });
}
function zonaDeSede_(sede) {
  const s = sedes_().find(function (x) { return x.codigo === txt_(sede); });
  return s ? s.zona : txt_(sede);
}
/** Zonas en las que el usuario ve alguna tienda. */
function zonasVisibles_(ses) {
  return zonas_().filter(function (z) { return z.sedes.some(function (s) { return visibleSede_(ses, s); }); });
}
/** Para registrar en una zona hay que tener asignada alguna de sus tiendas. */
function exigirZona_(ses, zona) {
  const z = zonas_().find(function (x) { return x.codigo === txt_(zona); });
  if (!z) throw new Error('Elige la zona (Maracay o Barquisimeto).');
  if (!z.sedes.some(function (s) { return tieneSede_(ses, s); })) throw new Error('No tienes acceso a las cuentas de proveedores de ' + z.nombre + '.');
  return z;
}

/* ───────────── Lectura ───────────── */

function hoy0_() { const h = new Date(); h.setHours(0, 0, 0, 0); return h; }
/** Una fecha (día) no puede ser posterior a hoy. Se compara por día, no por hora: la fecha de hoy siempre vale. */
function esFutura_(f) { return diaISO_(f) > diaISO_(new Date()); }
function fechaDia_(iso, porDefecto) {
  if (!iso) return porDefecto || new Date();
  if (iso instanceof Date) return iso;
  const d = new Date(String(iso).slice(0, 10) + 'T12:00:00');
  if (isNaN(d.getTime())) throw new Error('Fecha inválida: ' + iso);
  return d;
}

function docObj_(d, hoy, diasAviso) {
  const vence = fecha_(d.VENCE), saldo = num_(d.SALDO), estado = txt_(d.ESTADO);
  const dpv = vence ? Math.round((new Date(vence).setHours(0, 0, 0, 0) - hoy) / 86400000) : null;
  let alerta = 'PENDIENTE';
  if (estado === 'ANULADO') alerta = 'ANULADO';
  else if (bool_(d.CONCILIADO) || saldo <= 0.01) alerta = 'OK';
  else if (dpv === null) alerta = 'SIN_FECHA';
  else if (dpv < 0) alerta = 'VENCIDO';
  else if (dpv <= diasAviso) alerta = 'POR_VENCER';
  return {
    clase: 'C', id: num_(d.ID), fecha: diaTxt_(d.FECHA), fechaISO: diaISO_(d.FECHA), zona: txt_(d.ZONA), sede: txt_(d.SEDE), proveedor: txt_(d.PROVEEDOR),
    tipo: txt_(d.TIPO), documento: txt_(d.DOCUMENTO), compraId: num_(d.COMPRA_ID), monto: num_(d.MONTO), pagado: num_(d.PAGADO), saldo: saldo,
    dias: d.DIAS === '' ? '' : num_(d.DIAS), vence: diaTxt_(d.VENCE), venceISO: diaISO_(d.VENCE), diasParaVencer: saldo > TOL_CXP ? dpv : null,
    estado: estado, conciliado: bool_(d.CONCILIADO), observacion: txt_(d.OBSERVACION), origen: txt_(d.ORIGEN), usuario: txt_(d.USUARIO),
    motivoAnulacion: txt_(d.MOTIVO_ANULACION), alerta: alerta,
  };
}

function abonoObj_(a) {
  return {
    clase: 'A', id: num_(a.ID), numero: txt_(a.NUMERO), fecha: diaTxt_(a.FECHA), fechaISO: diaISO_(a.FECHA), zona: txt_(a.ZONA), proveedor: txt_(a.PROVEEDOR),
    tipo: txt_(a.TIPO), cuentaId: num_(a.CUENTA_ID), cuenta: txt_(a.CUENTA), moneda: txt_(a.MONEDA) || 'USD', montoMoneda: num_(a.MONTO_MONEDA),
    tasa: num_(a.TASA), bcv: num_(a.BCV), monto: num_(a.MONTO_USD), pagoBcv: num_(a.PAGO_BCV), diferencia: num_(a.DIFERENCIA),
    referencia: txt_(a.REFERENCIA), documento: txt_(a.DOCUMENTO), aplicado: num_(a.APLICADO), sinAplicar: num_(a.SIN_APLICAR),
    estado: txt_(a.ESTADO), conciliado: bool_(a.CONCILIADO), observacion: txt_(a.OBSERVACION), origen: txt_(a.ORIGEN), usuario: txt_(a.USUARIO),
    pagoId: num_(a.PAGO_ID), compraId: num_(a.COMPRA_ID), motivoAnulacion: txt_(a.MOTIVO_ANULACION), alerta: txt_(a.ESTADO) === 'ANULADO' ? 'ANULADO' : 'OK',
  };
}

const ordenFifo_ = function (a, b) { return fecha_(a.FECHA) - fecha_(b.FECHA) || num_(a.ID) - num_(b.ID); };

/** Cargos abiertos y abonos con saldo sin aplicar de un proveedor en una zona, en orden FIFO. */
function abiertosCxp_(zona, proveedor) {
  const docs = Repo.filas('CXP_DOCS').filter(function (d) {
    return txt_(d.ZONA) === zona && txt_(d.PROVEEDOR) === proveedor && txt_(d.ESTADO) === 'PENDIENTE' && num_(d.SALDO) > TOL_CXP;
  }).sort(ordenFifo_);
  const abonos = Repo.filas('CXP_ABONOS').filter(function (a) {
    return txt_(a.ZONA) === zona && txt_(a.PROVEEDOR) === proveedor && txt_(a.ESTADO) === 'ACTIVO' && num_(a.SIN_APLICAR) > TOL_CXP;
  }).sort(ordenFifo_);
  return { docs: docs, abonos: abonos };
}

/* ───────────── Aplicación de abonos a cargos ───────────── */

/**
 * Reparte un monto entre cargos abiertos. reparto: [{docId, monto}] (a mano) o vacío = del más antiguo al más nuevo.
 * Devuelve {plan:[{doc, monto}], resto}.
 */
function planReparto_(docs, monto, reparto) {
  const plan = [];
  let resto = redondear_(monto);
  if (reparto && reparto.length) {
    reparto.forEach(function (r) {
      const m = redondear_(num_(r.monto));
      if (!(m > 0)) return;
      const d = docs.find(function (x) { return num_(x.ID) === num_(r.docId); });
      if (!d) throw new Error('El documento ' + r.docId + ' no está abierto en esta cuenta.');
      if (plan.some(function (p) { return p.doc === d; })) throw new Error('El documento ' + d.DOCUMENTO + ' aparece dos veces en el reparto.');
      if (m > num_(d.SALDO) + TOL_CXP) throw new Error('Al documento ' + (txt_(d.DOCUMENTO) || d.ID) + ' le quedan $ ' + num_(d.SALDO).toFixed(2) + ' por pagar.');
      plan.push({ doc: d, monto: m });
      resto = redondear_(resto - m);
    });
    if (resto < -TOL_CXP) throw new Error('El reparto ($ ' + redondear_(monto - resto).toFixed(2) + ') supera el abono ($ ' + redondear_(monto).toFixed(2) + ').');
    return { plan: plan, resto: Math.max(0, resto) };
  }
  docs.forEach(function (d) {
    if (resto <= TOL_CXP) return;
    const m = redondear_(Math.min(resto, num_(d.SALDO)));
    if (m <= 0) return;
    plan.push({ doc: d, monto: m });
    resto = redondear_(resto - m);
  });
  return { plan: plan, resto: Math.max(0, resto) };
}

/** Guarda el movimiento de una aplicación en memoria (sin escribir): ajusta saldos de cargo y abono. */
function moverAplicacion_(doc, abono, monto) {
  doc.PAGADO = redondear_(num_(doc.PAGADO) + monto);
  doc.SALDO = redondear_(Math.max(0, num_(doc.SALDO) - monto));
  doc.ESTADO = doc.SALDO > TOL_CXP ? 'PENDIENTE' : 'PAGADO';
  doc._cambio = true;
  if (abono) {
    abono.APLICADO = redondear_(num_(abono.APLICADO) + monto);
    abono.SIN_APLICAR = redondear_(Math.max(0, num_(abono.SIN_APLICAR) - monto));
    abono._cambio = true;
  }
}

/** Escribe los cargos y abonos modificados y las aplicaciones nuevas. Sincroniza las compras. */
function guardarCambiosCxp_(ses, docs, abonos, aplicaciones) {
  if (aplicaciones && aplicaciones.length) {
    const base = Repo.reservar('CXP_APLICA', aplicaciones.length);
    Repo.insertar('CXP_APLICA', aplicaciones.map(function (x, i) {
      return { ID: base + i + 1, FECHA: new Date(), ABONO_ID: x.abonoId, DOC_ID: x.docId, MONTO: x.monto, USUARIO: ses.usuario, ESTADO: 'ACTIVO' };
    }));
  }
  (docs || []).forEach(function (d) {
    if (!d._cambio || !d._fila) return;
    Repo.actualizar('CXP_DOCS', d._fila, { PAGADO: d.PAGADO, SALDO: d.SALDO, ESTADO: d.ESTADO });
    if (num_(d.COMPRA_ID)) sincCompra_(num_(d.COMPRA_ID), d);
    d._cambio = false;
  });
  (abonos || []).forEach(function (a) {
    if (!a._cambio || !a._fila) return;
    Repo.actualizar('CXP_ABONOS', a._fila, { APLICADO: a.APLICADO, SIN_APLICAR: a.SIN_APLICAR });
    a._cambio = false;
  });
}

/** La compra refleja lo pagado y el saldo de su cargo. */
function sincCompra_(compraId, d) {
  const c = Repo.buscar('COMPRAS', 'ID', compraId);
  if (!c || c.ESTADO === 'ANULADA') return;
  const saldo = txt_(d.ESTADO) === 'ANULADO' ? 0 : redondear_(num_(d.SALDO));
  Repo.actualizar('COMPRAS', c._fila, { PAGADO: redondear_(num_(c.TOTAL) - saldo), SALDO: saldo, ESTADO: saldo > TOL_CXP ? 'POR_PAGAR' : 'PAGADA' });
}

/** Aplica el saldo a favor (abonos sin aplicar) a los cargos abiertos, del más antiguo al más nuevo. */
function aplicarPendientes_(ses, zona, proveedor) {
  const L = abiertosCxp_(zona, proveedor);
  if (!L.docs.length || !L.abonos.length) return 0;
  const aplic = [];
  L.abonos.forEach(function (a) {
    const p = planReparto_(L.docs.filter(function (d) { return num_(d.SALDO) > TOL_CXP; }), num_(a.SIN_APLICAR), null);
    p.plan.forEach(function (x) {
      moverAplicacion_(x.doc, a, x.monto);
      aplic.push({ abonoId: num_(a.ID), docId: num_(x.doc.ID), monto: x.monto });
    });
  });
  guardarCambiosCxp_(ses, L.docs, L.abonos, aplic);
  return aplic.length;
}

/* ───────────── Cargos ───────────── */

/** Crea un cargo (dentro de conLock_). x: {zona, sede, proveedor, tipo, documento, fecha, monto, dias, compraId, observacion, origen, conciliado}. */
function crearCargo_(ses, x) {
  const id = Repo.siguiente('CXP_DOC');
  const fecha = fechaDia_(x.fecha);
  const dias = x.dias === '' || x.dias === undefined || x.dias === null ? '' : Math.max(0, Math.floor(num_(x.dias)));
  Repo.insertar('CXP_DOCS', [{
    ID: id, FECHA: fecha, ZONA: x.zona, SEDE: x.sede || '', PROVEEDOR: x.proveedor, TIPO: x.tipo, DOCUMENTO: txt_(x.documento).toUpperCase(),
    COMPRA_ID: x.compraId || '', MONTO: redondear_(x.monto), PAGADO: 0, SALDO: redondear_(x.monto), DIAS: dias,
    VENCE: x.vence ? fechaDia_(x.vence) : dias === '' ? '' : sumarDias_(fecha, dias), ESTADO: 'PENDIENTE', CONCILIADO: !!x.conciliado,
    OBSERVACION: txt_(x.observacion), ORIGEN: x.origen || 'MANUAL', USUARIO: ses.usuario, CREADO: new Date(),
  }]);
  return id;
}

/** Cargo de una compra recién registrada. Si es de contado, también su pago. */
function cxpCargoCompra_(ses, compra, pagoContado) {
  const zona = zonaDeSede_(compra.SEDE);
  const contado = compra.CONDICION === 'CONTADO';
  const docId = crearCargo_(ses, {
    zona: zona, sede: compra.SEDE, proveedor: compra.PROVEEDOR, tipo: 'FACTURA', documento: compra.FACTURA, fecha: compra.FECHA_FACTURA,
    monto: compra.TOTAL, dias: contado ? 0 : compra.DIAS, compraId: compra.ID, observacion: compra.NUMERO, origen: 'COMPRA',
  });
  if (contado) {
    const p = pagoContado || {};
    const x = datosPago_({ zona: zona, tipo: 'PAGO', cuentaId: p.cuentaId, cuenta: p.cuentaId ? '' : 'CONTADO', moneda: p.moneda, tasa: p.tasa, bcv: p.bcv,
      montoUsd: compra.TOTAL, referencia: p.referencia }, true);
    crearAbono_(ses, Object.assign(x, { zona: zona, proveedor: compra.PROVEEDOR, fecha: compra.FECHA_FACTURA, documento: compra.FACTURA,
      observacion: 'Pago de contado ' + compra.NUMERO, origen: 'COMPRA_CONTADO', compraId: compra.ID, reparto: [{ docId: docId, monto: compra.TOTAL }] }));
  } else {
    aplicarPendientes_(ses, zona, compra.PROVEEDOR);
  }
  return docId;
}

function docDeCompra_(compraId) {
  return Repo.buscarTodos('CXP_DOCS', 'COMPRA_ID', num_(compraId)).find(function (d) { return txt_(d.ESTADO) !== 'ANULADO'; }) || null;
}

/** Cargo manual: nota de débito, factura sin mercancía (flete, servicio) o ajuste. */
function registrarCargoProveedor(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  d = d || {};
  const z = exigirZona_(ses, d.zona);
  const prov = proveedor_(d.proveedor);
  if (!prov) throw new Error('Elige un proveedor registrado.');
  const tipo = txt_(d.tipo);
  if (['FACTURA', 'NOTA_DEBITO', 'AJUSTE'].indexOf(tipo) < 0) throw new Error('Tipo de cargo inválido.');
  const monto = redondear_(num_(d.monto));
  if (!(monto > 0)) throw new Error('Indica el monto en dólares.');
  if (!txt_(d.documento) && tipo !== 'AJUSTE') throw new Error('Indica el número del documento del proveedor.');
  if (txt_(d.observacion).length < 5) throw new Error('Explica el motivo del cargo.');
  const fecha = fechaDia_(d.fecha);
  if (esFutura_(fecha)) throw new Error('La fecha no puede ser futura.');
  return conLock_(function () {
    const id = crearCargo_(ses, { zona: z.codigo, proveedor: prov.nombre, tipo: tipo, documento: d.documento, fecha: fecha, monto: monto,
      dias: d.dias === '' || d.dias === undefined ? (prov.diasCredito || '') : d.dias, observacion: d.observacion, origen: 'MANUAL' });
    aplicarPendientes_(ses, z.codigo, prov.nombre);
    auditar_(ses, 'CXP', 'CARGO', prov.nombre + ' ' + (txt_(d.documento) || tipo), { zona: z.codigo, tipo: tipo, monto: monto, observacion: txt_(d.observacion) });
    return { id: id, saldo: saldoProveedor_(z.codigo, prov.nombre) };
  });
}

/* ───────────── Abonos ───────────── */

/**
 * Normaliza un pago: cuenta, moneda, tasa y monto en dólares.
 * x: {zona, tipo, cuentaId | cuenta, moneda, monto (en la moneda) | montoUsd, tasa (acordada), bcv}
 */
function datosPago_(x, interno) {
  const r = { tipo: x.tipo, cuentaId: 0, cuenta: txt_(x.cuenta).toUpperCase(), moneda: 'USD', montoMoneda: 0, tasa: 0, bcv: 0, montoUsd: 0, pagoBcv: 0, diferencia: 0 };
  if (x.tipo === 'PAGO' && num_(x.cuentaId)) {
    const c = cuentasBanco_().find(function (k) { return k.id === num_(x.cuentaId); });
    if (!c) throw new Error('La cuenta de origen no existe.');
    if (!c.activa && !interno) throw new Error('La cuenta ' + c.nombre + ' está inactiva.');
    if (c.zona && x.zona && c.zona !== x.zona && !interno) throw new Error('La cuenta ' + c.nombre + ' es de ' + nombreZona_(c.zona) + '.');
    r.cuentaId = c.id; r.cuenta = c.nombre; r.moneda = c.moneda;
  } else if (x.tipo === 'PAGO' && !r.cuenta) {
    throw new Error('Indica de qué cuenta sale el pago.');
  }
  if (x.moneda && !r.cuentaId) r.moneda = txt_(x.moneda) === 'BS' ? 'BS' : 'USD';
  if (x.tipo !== 'PAGO') r.moneda = 'USD';
  if (r.moneda === 'BS') {
    const t = tasaActual_();
    r.tasa = redondear_(num_(x.tasa) || t.bcv, 4);
    r.bcv = redondear_(num_(x.bcv) || t.bcv, 4);
    if (!(r.tasa > 0) || !(r.bcv > 0)) throw new Error('Indica la tasa acordada con el proveedor.');
    if (num_(x.montoUsd) > 0 && !(num_(x.monto) > 0)) {
      r.montoUsd = redondear_(num_(x.montoUsd));
      r.montoMoneda = redondear_(r.montoUsd * r.tasa);
    } else {
      r.montoMoneda = redondear_(num_(x.monto));
      r.montoUsd = redondear_(r.montoMoneda / r.tasa);
    }
    r.pagoBcv = redondear_(r.montoMoneda / r.bcv);
    // E18: el diferencial se mide contra la tasa implícita del día (sin implícita cargada, contra la BCV).
    r.implicita = redondear_(implicitaDia_(x.fecha ? fechaDia_(x.fecha) : new Date()), 4);
    r.diferencia = redondear_((r.implicita > 0 ? r.montoMoneda / r.implicita : r.pagoBcv) - r.montoUsd);
  } else {
    r.montoUsd = redondear_(num_(x.montoUsd) || num_(x.monto));
    r.montoMoneda = r.montoUsd;
  }
  if (!(r.montoUsd > 0)) throw new Error('Indica el monto.');
  return r;
}

/** Crea un abono y lo aplica (dentro de conLock_). x: datosPago_ + {zona, proveedor, fecha, referencia, documento, observacion, origen, reparto, pagoId, garantiaId, compraId, conciliado, numero}. */
function crearAbono_(ses, x) {
  const L = abiertosCxp_(x.zona, x.proveedor);
  const p = planReparto_(L.docs, x.montoUsd, x.reparto);
  const id = Repo.siguiente('CXP_ABONO');
  const pref = x.tipo === 'PAGO' ? 'PP' : x.tipo === 'AJUSTE' ? 'AJ' : 'NC';
  const numero = x.numero || correlativo_(pref, codigoZona_(x.zona));
  const aplicado = redondear_(x.montoUsd - p.resto);
  Repo.insertar('CXP_ABONOS', [{
    ID: id, NUMERO: numero, FECHA: fechaDia_(x.fecha), ZONA: x.zona, PROVEEDOR: x.proveedor, TIPO: x.tipo, CUENTA_ID: x.cuentaId || '', CUENTA: x.cuenta || '',
    MONEDA: x.moneda, MONTO_MONEDA: x.montoMoneda, TASA: x.tasa || '', BCV: x.bcv || '', MONTO_USD: x.montoUsd, PAGO_BCV: x.pagoBcv || '',
    DIFERENCIA: x.diferencia || '', REFERENCIA: txt_(x.referencia), DOCUMENTO: txt_(x.documento).toUpperCase(), APLICADO: aplicado, SIN_APLICAR: p.resto,
    ESTADO: 'ACTIVO', CONCILIADO: !!x.conciliado, OBSERVACION: txt_(x.observacion), ORIGEN: x.origen || 'MANUAL', USUARIO: ses.usuario, CREADO: new Date(),
    PAGO_ID: x.pagoId || '', GARANTIA_ID: x.garantiaId || '', COMPRA_ID: x.compraId || '',
  }]);
  p.plan.forEach(function (y) { moverAplicacion_(y.doc, null, y.monto); });
  guardarCambiosCxp_(ses, L.docs, [], p.plan.map(function (y) { return { abonoId: id, docId: num_(y.doc.ID), monto: y.monto }; }));
  return {
    id: id, numero: numero, monto: x.montoUsd, aplicado: aplicado, sinAplicar: p.resto,
    aplicaciones: p.plan.map(function (y) { return { docId: num_(y.doc.ID), documento: txt_(y.doc.DOCUMENTO), monto: y.monto, saldo: num_(y.doc.SALDO) }; }),
  };
}

function validarAbono_(ses, d) {
  d = d || {};
  const z = exigirZona_(ses, d.zona);
  const prov = proveedor_(d.proveedor);
  if (!prov) throw new Error('Elige un proveedor registrado.');
  const tipo = txt_(d.tipo) || 'PAGO';
  if (!TIPOS_ABONO[tipo]) throw new Error('Tipo de abono inválido.');
  if (tipo === 'AJUSTE' && txt_(d.observacion).length < 5) throw new Error('Explica el motivo del ajuste.');
  if ((tipo === 'NOTA_CREDITO' || tipo === 'DESCUENTO') && !txt_(d.documento) && txt_(d.observacion).length < 5) throw new Error('Indica el número de la nota de crédito o el motivo.');
  const fecha = fechaDia_(d.fecha);
  if (esFutura_(fecha)) throw new Error('La fecha no puede ser futura.');
  const x = datosPago_({ zona: z.codigo, tipo: tipo, cuentaId: d.cuentaId, cuenta: d.cuenta, moneda: d.moneda, monto: d.monto, montoUsd: d.montoUsd, tasa: d.tasa, bcv: d.bcv });
  return Object.assign(x, { zona: z.codigo, zonaNombre: z.nombre, proveedor: prov.nombre, fecha: fecha, referencia: d.referencia, documento: d.documento,
    observacion: d.observacion, reparto: d.reparto && d.reparto.length ? d.reparto : null });
}

/** Vista previa de un pago: monto en $, diferencial, reparto propuesto (FIFO) y saldo antes y después. */
function previsualizarPagoProveedor(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  const x = validarAbono_(ses, d);
  const L = abiertosCxp_(x.zona, x.proveedor);
  const p = planReparto_(L.docs, x.montoUsd, x.reparto);
  const hoy = hoy0_(), aviso = num_(config_('CXP_POR_VENCER_DIAS', '7'));
  const saldo = saldoProveedor_(x.zona, x.proveedor);
  return {
    tipo: x.tipo, cuenta: x.cuenta, moneda: x.moneda, montoMoneda: x.montoMoneda, tasa: x.tasa, bcv: x.bcv, monto: x.montoUsd, pagoBcv: x.pagoBcv, diferencia: x.diferencia,
    docs: L.docs.map(function (dd) {
      const o = docObj_(dd, hoy, aviso);
      const a = p.plan.find(function (y) { return y.doc === dd; });
      o.aplicar = a ? a.monto : 0;
      return o;
    }),
    sinAplicar: p.resto, saldoAntes: saldo, saldoDespues: redondear_(saldo - x.montoUsd),
    aFavorPrevio: redondear_(L.abonos.reduce(function (s, a) { return s + num_(a.SIN_APLICAR); }, 0)),
  };
}

/** Pago (o nota de crédito, descuento, ajuste) al proveedor; se reparte entre sus cargos abiertos. */
function registrarPagoProveedor(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  const x = validarAbono_(ses, d);
  return conLock_(function () {
    const r = crearAbono_(ses, Object.assign(x, { origen: 'MANUAL' }));
    auditar_(ses, 'CXP', x.tipo, r.numero, { proveedor: x.proveedor, zona: x.zona, cuenta: x.cuenta, moneda: x.moneda, monto: x.montoMoneda, tasa: x.tasa,
      bcv: x.bcv, usd: x.montoUsd, diferencia: x.diferencia, aplicado: r.aplicado, sinAplicar: r.sinAplicar });
    r.saldo = saldoProveedor_(x.zona, x.proveedor);
    return r;
  });
}

/* ───────────── Anular, editar y conciliar ───────────── */

/** Revierte las aplicaciones activas que cumplan el filtro. Devuelve los cargos y abonos afectados (ya guardados). */
function liberarAplicaciones_(ses, filtro) {
  const ap = Repo.filas('CXP_APLICA').filter(function (x) { return txt_(x.ESTADO) === 'ACTIVO' && filtro(x); });
  if (!ap.length) return [];
  const docs = {}, abonos = {};
  ap.forEach(function (x) {
    const d = docs[num_(x.DOC_ID)] = docs[num_(x.DOC_ID)] || Repo.buscar('CXP_DOCS', 'ID', num_(x.DOC_ID));
    const a = abonos[num_(x.ABONO_ID)] = abonos[num_(x.ABONO_ID)] || Repo.buscar('CXP_ABONOS', 'ID', num_(x.ABONO_ID));
    const m = num_(x.MONTO);
    if (d) {
      d.PAGADO = redondear_(Math.max(0, num_(d.PAGADO) - m));
      d.SALDO = redondear_(num_(d.SALDO) + m);
      if (txt_(d.ESTADO) !== 'ANULADO') d.ESTADO = 'PENDIENTE';
      d._cambio = true;
    }
    if (a) {
      a.APLICADO = redondear_(Math.max(0, num_(a.APLICADO) - m));
      a.SIN_APLICAR = redondear_(num_(a.SIN_APLICAR) + m);
      a._cambio = true;
    }
    Repo.actualizar('CXP_APLICA', x._fila, { ESTADO: 'ANULADO' });
  });
  const ld = Object.keys(docs).map(function (k) { return docs[k]; }).filter(Boolean);
  const la = Object.keys(abonos).map(function (k) { return abonos[k]; }).filter(Boolean);
  guardarCambiosCxp_(ses, ld, la, []);
  return ap;
}

function anularAbono_(ses, a, motivo) {
  exigirFilaNoConciliada_(a);
  liberarAplicaciones_(ses, function (x) { return num_(x.ABONO_ID) === num_(a.ID); });
  Repo.actualizar('CXP_ABONOS', a._fila, { ESTADO: 'ANULADO', APLICADO: 0, SIN_APLICAR: 0, ANULADO_POR: ses.usuario, MOTIVO_ANULACION: txt_(motivo) });
}

function anularCargo_(ses, d, motivo) {
  liberarAplicaciones_(ses, function (x) { return num_(x.DOC_ID) === num_(d.ID); });
  const f = Repo.buscar('CXP_DOCS', 'ID', num_(d.ID));
  Repo.actualizar('CXP_DOCS', f._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: txt_(motivo) });
}

/** Anula un cargo (que no venga de una compra) o un abono. Lo aplicado se libera y vuelve a repartirse. d: {clase:'C'|'A', id, motivo} */
function anularMovimientoCxp(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  d = d || {};
  if (txt_(d.motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const tabla = d.clase === 'C' ? 'CXP_DOCS' : 'CXP_ABONOS';
    const m = Repo.buscar(tabla, 'ID', num_(d.id));
    if (!m) throw new Error('El movimiento no existe.');
    if (txt_(m.ESTADO) === 'ANULADO') throw new Error('El movimiento ya está anulado.');
    exigirZona_(ses, txt_(m.ZONA));
    if (d.clase === 'C') {
      if (txt_(m.ORIGEN) === 'COMPRA') throw new Error('Este cargo es de una compra: se anula anulando la compra en Compras.');
      anularCargo_(ses, m, d.motivo);
    } else {
      if (txt_(m.ORIGEN) === 'COMPRA_CONTADO') throw new Error('Es el pago de una compra de contado: se anula anulando la compra o cambiándola a crédito.');
      anularAbono_(ses, m, d.motivo);
    }
    aplicarPendientes_(ses, txt_(m.ZONA), txt_(m.PROVEEDOR));
    const ref = d.clase === 'C' ? txt_(m.PROVEEDOR) + ' ' + (txt_(m.DOCUMENTO) || m.ID) : txt_(m.NUMERO);
    auditar_(ses, 'CXP', 'ANULAR', ref, { clase: d.clase, monto: num_(m.MONTO || m.MONTO_USD), motivo: txt_(d.motivo) });
    return { saldo: saldoProveedor_(txt_(m.ZONA), txt_(m.PROVEEDOR)) };
  });
}

/** Corrige datos que no cambian montos: fecha, documento, días (vencimiento), referencia, observación. */
function editarMovimientoCxp(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  d = d || {};
  const c = d.cambios || {};
  if (txt_(d.motivo).length < 5) throw new Error('Indica el motivo de la corrección.');
  return conLock_(function () {
    const tabla = d.clase === 'C' ? 'CXP_DOCS' : 'CXP_ABONOS';
    const m = Repo.buscar(tabla, 'ID', num_(d.id));
    if (!m) throw new Error('El movimiento no existe.');
    if (txt_(m.ESTADO) === 'ANULADO') throw new Error('El movimiento está anulado.');
    exigirZona_(ses, txt_(m.ZONA));
    const upd = {};
    if (c.fecha) { const f = fechaDia_(c.fecha); if (esFutura_(f)) throw new Error('La fecha no puede ser futura.'); upd.FECHA = f; }
    if (c.documento !== undefined) upd.DOCUMENTO = txt_(c.documento).toUpperCase();
    if (c.observacion !== undefined) upd.OBSERVACION = txt_(c.observacion);
    if (d.clase === 'C') {
      if (txt_(m.ORIGEN) === 'COMPRA' && (c.documento !== undefined || c.fecha || c.dias !== undefined)) throw new Error('Los datos de una compra se corrigen en Compras → Modificar.');
      if (c.dias !== undefined && c.dias !== '') upd.DIAS = Math.max(0, Math.floor(num_(c.dias)));
      if (upd.DIAS !== undefined || upd.FECHA) {
        const dias = upd.DIAS !== undefined ? upd.DIAS : m.DIAS;
        upd.VENCE = dias === '' ? '' : sumarDias_(upd.FECHA || fecha_(m.FECHA), num_(dias));
      }
    } else if (c.referencia !== undefined) upd.REFERENCIA = txt_(c.referencia);
    const antes = {};
    Object.keys(upd).forEach(function (k) { antes[k] = m[k] instanceof Date ? diaTxt_(m[k]) : m[k]; });
    if (!Object.keys(upd).length) return true;
    Repo.actualizar(tabla, m._fila, upd);
    auditar_(ses, 'CXP', 'EDITAR', d.clase === 'C' ? txt_(m.PROVEEDOR) + ' ' + txt_(m.DOCUMENTO) : txt_(m.NUMERO), { motivo: txt_(d.motivo), antes: antes });
    return true;
  });
}

/** Tilde de conciliado (✔ verde). items: [{clase, id, conciliado}] */
function conciliarMovimientosCxp(token, items) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  return conLock_(function () {
    let n = 0;
    (items || []).forEach(function (it) {
      const tabla = it.clase === 'C' ? 'CXP_DOCS' : 'CXP_ABONOS';
      const m = Repo.buscar(tabla, 'ID', num_(it.id));
      if (!m) return;
      exigirZona_(ses, txt_(m.ZONA));
      Repo.actualizar(tabla, m._fila, { CONCILIADO: !!it.conciliado });
      n++;
    });
    auditar_(ses, 'CXP', 'CONCILIAR', n + ' movimientos', { items: (items || []).slice(0, 50) });
    return n;
  });
}

/* ───────────── Consultas ───────────── */

/** Saldo neto (cargos − abonos activos) de un proveedor en una zona. */
function saldoProveedor_(zona, proveedor) {
  let s = 0;
  Repo.filas('CXP_DOCS').forEach(function (d) { if (txt_(d.ZONA) === zona && txt_(d.PROVEEDOR) === proveedor && txt_(d.ESTADO) !== 'ANULADO') s += num_(d.MONTO); });
  Repo.filas('CXP_ABONOS').forEach(function (a) { if (txt_(a.ZONA) === zona && txt_(a.PROVEEDOR) === proveedor && txt_(a.ESTADO) !== 'ANULADO') s -= num_(a.MONTO_USD); });
  return redondear_(s);
}

/** Datos para las pantallas de proveedores: zonas visibles, proveedores, cuentas activas y la tasa. */
function datosCxp(token) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['cxp', 'compra_ver', 'compra_registrar', 'pedido_proveedor', 'listas_proveedor']);
  const t = tasaActual_();
  return {
    zonas: zonasVisibles_(ses),
    proveedores: proveedores_().map(function (p) { return { nombre: p.nombre, color: p.color, diasCredito: p.diasCredito, activo: p.activo }; }),
    cuentas: cuentasBanco_().filter(function (c) { return c.activa; }),
    tasa: t.bcv, implicita: t.implicita || 0, tiposCargo: TIPOS_CARGO, tiposAbono: TIPOS_ABONO, porVencer: num_(config_('CXP_POR_VENCER_DIAS', '7')),
  };
}

/** Resumen por proveedor y zona: saldo, vencido, por vencer, saldo a favor y último pago. filtro {zona} */
function resumenCxp(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  filtro = filtro || {};
  const zonas = zonasVisibles_(ses).map(function (z) { return z.codigo; }).filter(function (z) { return !filtro.zona || z === filtro.zona; });
  const hoy = hoy0_(), aviso = num_(config_('CXP_POR_VENCER_DIAS', '7'));
  const m = {};
  const fila = function (zona, prov) {
    const k = zona + '|' + prov;
    return m[k] = m[k] || { zona: zona, zonaNombre: nombreZona_(zona), proveedor: prov, saldoDocs: 0, aFavor: 0, vencido: 0, porVencer: 0, sinFecha: 0, abiertos: 0,
      compras: 0, pagos: 0, proximo: null, ultimoPago: null, ultimoMonto: 0, sinConciliar: 0 };
  };
  Repo.filas('CXP_DOCS').forEach(function (d) {
    if (zonas.indexOf(txt_(d.ZONA)) < 0 || txt_(d.ESTADO) === 'ANULADO') return;
    const r = fila(txt_(d.ZONA), txt_(d.PROVEEDOR));
    r.compras += num_(d.MONTO);
    if (!bool_(d.CONCILIADO)) r.sinConciliar++;
    const s = num_(d.SALDO);
    if (s <= TOL_CXP) return;
    const o = docObj_(d, hoy, aviso);
    r.saldoDocs += s; r.abiertos++;
    if (o.alerta === 'VENCIDO') r.vencido += s; else if (o.alerta === 'POR_VENCER') r.porVencer += s; else if (o.alerta === 'SIN_FECHA') r.sinFecha += s;
    if (o.venceISO && (!r.proximo || o.venceISO < r.proximo)) r.proximo = o.venceISO;
  });
  Repo.filas('CXP_ABONOS').forEach(function (a) {
    if (zonas.indexOf(txt_(a.ZONA)) < 0 || txt_(a.ESTADO) === 'ANULADO') return;
    const r = fila(txt_(a.ZONA), txt_(a.PROVEEDOR));
    r.pagos += num_(a.MONTO_USD); r.aFavor += num_(a.SIN_APLICAR);
    if (!bool_(a.CONCILIADO)) r.sinConciliar++;
    const f = diaISO_(a.FECHA);
    if (txt_(a.TIPO) === 'PAGO' && (!r.ultimoPago || f >= r.ultimoPago)) { r.ultimoPago = f; r.ultimoMonto = num_(a.MONTO_USD); }
  });
  const colores = {};
  proveedores_().forEach(function (p) { colores[p.nombre] = p.color; });
  const filas = Object.keys(m).map(function (k) {
    const r = m[k];
    ['saldoDocs', 'aFavor', 'vencido', 'porVencer', 'sinFecha', 'compras', 'pagos'].forEach(function (c) { r[c] = redondear_(r[c]); });
    r.saldo = redondear_(r.compras - r.pagos);
    r.color = colores[r.proveedor] || '#475569';
    return r;
  }).filter(function (r) { return filtro.todos || Math.abs(r.saldo) > 0.01 || r.abiertos || r.aFavor > 0.01; })
    .sort(function (a, b) { return b.saldo - a.saldo; });
  const tot = { saldo: 0, vencido: 0, porVencer: 0, aFavor: 0, proveedores: filas.length };
  filas.forEach(function (r) { tot.saldo += Math.max(0, r.saldo); tot.vencido += r.vencido; tot.porVencer += r.porVencer; tot.aFavor += Math.max(0, -r.saldo); });
  Object.keys(tot).forEach(function (k) { if (k !== 'proveedores') tot[k] = redondear_(tot[k]); });
  return { filas: filas, totales: tot };
}

/** Movimientos (como la pestaña "Reporte Proveedores"). filtro: {zona, proveedor, clase ('C'|'A'), tipo, texto, desde, hasta, alerta, montoMin, montoMax, conciliado, anulados} */
function reporteCxp(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  filtro = filtro || {};
  const zonas = zonasVisibles_(ses).map(function (z) { return z.codigo; }).filter(function (z) { return !filtro.zona || z === filtro.zona; });
  const hoy = hoy0_(), aviso = num_(config_('CXP_POR_VENCER_DIAS', '7'));
  const t = txt_(filtro.texto).toLowerCase();
  const ok = function (o, monto) {
    if (zonas.indexOf(o.zona) < 0) return false;
    if (filtro.proveedor && o.proveedor !== filtro.proveedor) return false;
    if (filtro.clase && o.clase !== filtro.clase) return false;
    if (filtro.tipo && o.tipo !== filtro.tipo) return false;
    if (filtro.desde && o.fechaISO < filtro.desde) return false;
    if (filtro.hasta && o.fechaISO > filtro.hasta) return false;
    if (filtro.alerta && o.alerta !== filtro.alerta) return false;
    if (num_(filtro.montoMin) && monto < num_(filtro.montoMin)) return false;
    if (num_(filtro.montoMax) && monto > num_(filtro.montoMax)) return false;
    if (filtro.conciliado === 'SI' && !o.conciliado) return false;
    if (filtro.conciliado === 'NO' && o.conciliado) return false;
    if (o.estado === 'ANULADO' && !filtro.anulados) return false;
    if (t && [o.documento, o.numero, o.referencia, o.observacion, o.cuenta].join(' ').toLowerCase().indexOf(t) < 0) return false;
    return true;
  };
  const filas = [];
  Repo.filas('CXP_DOCS').forEach(function (d) { const o = docObj_(d, hoy, aviso); if (ok(o, o.monto)) filas.push(o); });
  Repo.filas('CXP_ABONOS').forEach(function (a) { const o = abonoObj_(a); if (ok(o, o.monto)) filas.push(o); });
  filas.sort(function (a, b) { return a.fechaISO < b.fechaISO ? 1 : a.fechaISO > b.fechaISO ? -1 : (b.clase === 'A') - (a.clase === 'A') || b.id - a.id; });
  let compras = 0, pagos = 0;
  filas.forEach(function (o) { if (o.estado === 'ANULADO') return; if (o.clase === 'C') compras += o.monto; else pagos += o.monto; });
  return { filas: filas, kpis: { compras: redondear_(compras), pagos: redondear_(pagos), saldo: redondear_(compras - pagos), cobertura: compras ? redondear_(pagos / compras * 100, 1) : 0 } };
}

/** Conciliación mensual por proveedor (como la pestaña de hoy). filtro: {zona, proveedor, soloPendientes} */
function conciliacionCxp(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  filtro = filtro || {};
  const zonas = zonasVisibles_(ses).map(function (z) { return z.codigo; }).filter(function (z) { return !filtro.zona || z === filtro.zona; });
  const m = {};
  const sumar = function (zona, prov, fecha, compra, pago, conciliado) {
    if (zonas.indexOf(zona) < 0 || (filtro.proveedor && prov !== filtro.proveedor)) return;
    const p = m[prov] = m[prov] || { proveedor: prov, compras: 0, pagos: 0, sinConciliar: 0, meses: {} };
    const mes = diaISO_(fecha).slice(0, 7) || '0000-00';
    const x = p.meses[mes] = p.meses[mes] || { mes: mes, compras: 0, pagos: 0, sinConciliar: 0 };
    p.compras += compra; p.pagos += pago; x.compras += compra; x.pagos += pago;
    if (!conciliado) { p.sinConciliar++; x.sinConciliar++; }
  };
  Repo.filas('CXP_DOCS').forEach(function (d) { if (txt_(d.ESTADO) !== 'ANULADO') sumar(txt_(d.ZONA), txt_(d.PROVEEDOR), d.FECHA, num_(d.MONTO), 0, bool_(d.CONCILIADO)); });
  Repo.filas('CXP_ABONOS').forEach(function (a) { if (txt_(a.ESTADO) !== 'ANULADO') sumar(txt_(a.ZONA), txt_(a.PROVEEDOR), a.FECHA, 0, num_(a.MONTO_USD), bool_(a.CONCILIADO)); });
  const colores = {};
  proveedores_().forEach(function (p) { colores[p.nombre] = p.color; });
  let gc = 0, gp = 0;
  const filas = Object.keys(m).sort(function (a, b) { return a.localeCompare(b, 'es', { sensitivity: 'base' }); }).map(function (k) {
    const p = m[k];
    p.compras = redondear_(p.compras); p.pagos = redondear_(p.pagos); p.balance = redondear_(p.compras - p.pagos);
    p.estatus = p.balance > 0.01 ? 'PENDIENTE' : p.balance < -0.01 ? 'A_FAVOR' : 'CONCILIADO';
    p.color = colores[k] || '#475569';
    p.meses = Object.keys(p.meses).sort().reverse().map(function (mk) {
      const x = p.meses[mk];
      x.compras = redondear_(x.compras); x.pagos = redondear_(x.pagos); x.balance = redondear_(x.compras - x.pagos);
      x.estatus = x.balance > 0.01 ? 'POR_PAGAR' : 'AL_DIA';
      return x;
    });
    return p;
  }).filter(function (p) { return !filtro.soloPendientes || p.balance > 0.01; });
  filas.forEach(function (p) { gc += p.compras; gp += p.pagos; });
  return { filas: filas, kpis: { compras: redondear_(gc), pagos: redondear_(gp), saldo: redondear_(gc - gp), cobertura: gc ? redondear_(gp / gc * 100, 1) : 0 } };
}

/** Estado de cuenta: movimientos con saldo corrido, cargos abiertos y saldo a favor. d: {zona, proveedor, desde, hasta} */
function estadoCuentaProveedor(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  d = d || {};
  const zona = txt_(d.zona), prov = proveedor_(d.proveedor);
  if (!prov) throw new Error('Elige un proveedor.');
  if (!zonasVisibles_(ses).some(function (z) { return z.codigo === zona; })) throw new Error('No tienes acceso a esa zona.');
  const hoy = hoy0_(), aviso = num_(config_('CXP_POR_VENCER_DIAS', '7'));
  const movs = [];
  Repo.filas('CXP_DOCS').forEach(function (x) {
    if (txt_(x.ZONA) === zona && txt_(x.PROVEEDOR) === prov.nombre && txt_(x.ESTADO) !== 'ANULADO') movs.push(docObj_(x, hoy, aviso));
  });
  Repo.filas('CXP_ABONOS').forEach(function (x) {
    if (txt_(x.ZONA) === zona && txt_(x.PROVEEDOR) === prov.nombre && txt_(x.ESTADO) !== 'ANULADO') movs.push(abonoObj_(x));
  });
  movs.sort(function (a, b) { return a.fechaISO < b.fechaISO ? -1 : a.fechaISO > b.fechaISO ? 1 : (a.clase === 'A') - (b.clase === 'A') || a.id - b.id; });
  let saldo = 0, inicial = 0;
  const lineas = [];
  movs.forEach(function (o) {
    saldo = redondear_(saldo + (o.clase === 'C' ? o.monto : -o.monto));
    if (d.desde && o.fechaISO < d.desde) { inicial = saldo; return; }
    if (d.hasta && o.fechaISO > d.hasta) return;
    o.cargo = o.clase === 'C' ? o.monto : 0; o.abono = o.clase === 'A' ? o.monto : 0; o.saldoCorrido = saldo;
    lineas.push(o);
  });
  const abiertos = movs.filter(function (o) { return o.clase === 'C' && o.saldo > TOL_CXP; });
  const aFavor = movs.filter(function (o) { return o.clase === 'A' && o.sinAplicar > TOL_CXP; });
  const z = zonas_().find(function (x) { return x.codigo === zona; }) || {};
  return {
    proveedor: prov.nombre, razon: prov.razon, rif: prov.rif, color: prov.color, zona: zona, zonaNombre: nombreZona_(zona), sedes: z.sedes || [],
    desde: d.desde || '', hasta: d.hasta || '', saldoInicial: inicial, lineas: lineas,
    cargos: redondear_(lineas.reduce(function (s, o) { return s + o.cargo; }, 0)), abonos: redondear_(lineas.reduce(function (s, o) { return s + o.abono; }, 0)),
    saldoFinal: lineas.length ? lineas[lineas.length - 1].saldoCorrido : inicial, saldoHoy: saldo,
    abiertos: abiertos, aFavor: aFavor, vencido: redondear_(abiertos.filter(function (o) { return o.alerta === 'VENCIDO'; }).reduce(function (s, o) { return s + o.saldo; }, 0)),
    diferencial: redondear_(movs.reduce(function (s, o) { return s + (o.clase === 'A' ? o.diferencia : 0); }, 0)),
    empresa: config_('EMPRESA_NOMBRE', 'Repuestos Chinos'), emitido: fechaTxt_(new Date()), usuario: ses.nombre || ses.usuario,
  };
}

/** Detalle de un movimiento con sus aplicaciones (a qué cargos fue un abono, qué abonos pagaron un cargo). */
function getMovimientoCxp(token, clase, id) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  const hoy = hoy0_(), aviso = num_(config_('CXP_POR_VENCER_DIAS', '7'));
  const m = Repo.buscar(clase === 'C' ? 'CXP_DOCS' : 'CXP_ABONOS', 'ID', num_(id));
  if (!m) throw new Error('El movimiento no existe.');
  if (!zonasVisibles_(ses).some(function (z) { return z.codigo === txt_(m.ZONA); })) throw new Error('No tienes acceso a esa zona.');
  const o = clase === 'C' ? docObj_(m, hoy, aviso) : abonoObj_(m);
  const campo = clase === 'C' ? 'DOC_ID' : 'ABONO_ID';
  const ap = Repo.buscarTodos('CXP_APLICA', campo, num_(id));
  const otros = {};
  (clase === 'C' ? Repo.filas('CXP_ABONOS') : Repo.filas('CXP_DOCS')).forEach(function (x) { otros[num_(x.ID)] = x; });
  o.aplicaciones = ap.map(function (x) {
    const y = otros[num_(clase === 'C' ? x.ABONO_ID : x.DOC_ID)] || {};
    return { fecha: fechaTxt_(x.FECHA), monto: num_(x.MONTO), estado: txt_(x.ESTADO), usuario: txt_(x.USUARIO),
      ref: clase === 'C' ? txt_(y.NUMERO) + ' · ' + txt_(y.CUENTA || TIPOS_ABONO[txt_(y.TIPO)]) : (TIPOS_CARGO[txt_(y.TIPO)] || '') + ' ' + txt_(y.DOCUMENTO),
      fechaMov: diaTxt_(y.FECHA) };
  });
  return o;
}

/* ───────────── Migración desde las compras de la versión 3.0 ───────────── */

/** Una sola vez: cada compra registrada pasa a ser un cargo y cada pago por compra, un abono aplicado a ese cargo. */
function migrarCxp_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('CXP_MIGRADO')) return;
  const ses = { usuario: 'SISTEMA', nombre: 'Sistema', sede: '' };
  const pagos = Repo.filas('PAGOS_PROVEEDOR');
  Repo.filas('COMPRAS').forEach(function (c) {
    if (c.ESTADO === 'ANULADA' || docDeCompra_(c.ID)) return;
    const zona = zonaDeSede_(c.SEDE), contado = c.CONDICION === 'CONTADO';
    const docId = crearCargo_(ses, { zona: zona, sede: txt_(c.SEDE), proveedor: txt_(c.PROVEEDOR), tipo: 'FACTURA', documento: c.FACTURA,
      fecha: fecha_(c.FECHA_FACTURA) || fecha_(c.FECHA), monto: num_(c.TOTAL), dias: contado ? 0 : num_(c.DIAS), vence: contado ? '' : fecha_(c.VENCE),
      compraId: num_(c.ID), observacion: txt_(c.NUMERO), origen: 'COMPRA' });
    if (contado) {
      crearAbono_(ses, { tipo: 'PAGO', cuenta: 'CONTADO', moneda: 'USD', montoMoneda: num_(c.TOTAL), montoUsd: num_(c.TOTAL), zona: zona, proveedor: txt_(c.PROVEEDOR),
        fecha: fecha_(c.FECHA_FACTURA) || fecha_(c.FECHA), documento: c.FACTURA, observacion: 'Pago de contado ' + c.NUMERO, origen: 'COMPRA_CONTADO', compraId: num_(c.ID),
        reparto: [{ docId: docId, monto: num_(c.TOTAL) }] });
      return;
    }
    pagos.filter(function (p) { return num_(p.COMPRA_ID) === num_(c.ID); }).forEach(function (p) {
      const zelle = num_(p.PAGO_ID) > 0;
      crearAbono_(ses, { tipo: 'PAGO', cuenta: zelle ? 'ZELLE CLIENTE' : txt_(p.METODO).toUpperCase(), moneda: 'USD', montoMoneda: num_(p.MONTO), montoUsd: num_(p.MONTO),
        zona: zona, proveedor: txt_(p.PROVEEDOR), fecha: fecha_(p.FECHA), referencia: p.REFERENCIA, documento: c.FACTURA, observacion: txt_(p.ORIGEN),
        origen: zelle ? 'ZELLE_CLIENTE' : 'MIGRACION', pagoId: num_(p.PAGO_ID) || '', compraId: num_(c.ID), reparto: [{ docId: docId, monto: num_(p.MONTO) }] });
    });
  });
  props.setProperty('CXP_MIGRADO', new Date().toISOString());
}

/* ───────────── Importación del histórico (hojas "Proveedores Maracay / Bqto - DATOS") ───────────── */

/** CSV → matriz (respeta comillas). */
function parsearCsv_(texto) {
  const filas = []; let fila = [], campo = '', q = false;
  texto = String(texto || '').replace(/^\uFEFF/, '');
  const sep = (texto.split('\n')[0].match(/;/g) || []).length > (texto.split('\n')[0].match(/,/g) || []).length ? ';'
    : (texto.split('\n')[0].match(/\t/g) || []).length > 2 ? '\t' : ',';
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (q) { if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else q = false; } else campo += c; }
    else if (c === '"') q = true;
    else if (c === sep) { fila.push(campo); campo = ''; }
    else if (c === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = ''; }
    else if (c !== '\r') campo += c;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return filas.filter(function (f) { return f.some(function (x) { return txt_(x); }); });
}

/** "121.175,00" · "6367,33" · "1,089.50" · "$ 45" → número. */
function numeroTexto_(v) {
  if (typeof v === 'number') return v;
  let s = txt_(v).replace(/[$\s]/g, '').replace(/Bs\.?/i, '');
  if (!s) return 0;
  const coma = s.lastIndexOf(','), punto = s.lastIndexOf('.');
  if (coma >= 0 && punto >= 0) s = coma > punto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (coma >= 0) s = s.replace(/\./g, '').replace(',', '.');
  else if (punto >= 0 && /^\-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return isNaN(n) ? NaN : n;
}

/** "5/08/2025" · "2025-08-05" → 'yyyy-mm-dd' (o '' si no se entiende). */
function fechaTexto_(v) {
  const s = txt_(v);
  let m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    const mm = ('0' + m[2]).slice(-2), dd = ('0' + m[1]).slice(-2);
    if (Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return '';
    return y + '-' + mm + '-' + dd;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
}

function normNombre_(s) {
  return txt_(s).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[,.]?\s*C\.?\s*A\.?$/, '').replace(/[^A-Z0-9&]/g, '');
}

/** Lee el CSV y lo convierte en filas tipadas. */
function filasHistorico_(texto) {
  const m = parsearCsv_(texto);
  if (m.length < 2) throw new Error('El archivo no tiene filas.');
  const h = m[0].map(function (x) { return txt_(x).toUpperCase(); });
  const col = function (n) { return h.indexOf(n); };
  ['FECHA', 'PROVEEDOR', 'COMPRA', 'PAGO'].forEach(function (k) { if (col(k) < 0) throw new Error('Al archivo le falta la columna ' + k + '. Exporta la hoja DATOS como CSV.'); });
  const v = function (r, k) { const i = col(k); return i < 0 ? '' : txt_(r[i]); };
  return m.slice(1).map(function (r, i) {
    return {
      linea: i + 2, fecha: fechaTexto_(v(r, 'FECHA')), fechaTxt: v(r, 'FECHA'), proveedor: v(r, 'PROVEEDOR').toUpperCase().replace(/\s+/g, ' '),
      tipo: v(r, 'TIPO').toUpperCase(), docu: v(r, 'DOCU'), compra: numeroTexto_(v(r, 'COMPRA')), pago: numeroTexto_(v(r, 'PAGO')),
      dias: v(r, 'DIAS') === '' ? '' : numeroTexto_(v(r, 'DIAS')), vence: fechaTexto_(v(r, 'VENCE')), tipoPago: v(r, 'TIPO PAGO').toUpperCase().replace(/\s+/g, ' '),
      tasa: numeroTexto_(v(r, 'TASA')) || 0, bcv: numeroTexto_(v(r, 'BCV')) || 0, bolivares: numeroTexto_(v(r, 'BOLIVARES')) || 0,
      pagoBcv: numeroTexto_(v(r, 'PAGO A BCV')) || 0, diferencia: v(r, 'DIFERENCIA') === '' ? null : numeroTexto_(v(r, 'DIFERENCIA')),
      observacion: v(r, 'OBSERVACIONES'), conciliado: /^(TRUE|VERDADERO|SI|SÍ|X|✔|1)$/i.test(v(r, 'CONCILIADO')),
    };
  });
}

function tipoCuentaSugerido_(n) {
  if (/ZELLE/.test(n)) return { tipo: 'ZELLE', moneda: 'USD' };
  if (/USDT|BINANCE|CRIPTO/.test(n)) return { tipo: 'CRIPTO', moneda: 'USD' };
  if (/INTERCAMBIO|CRUCE/.test(n)) return { tipo: 'OTRO', moneda: 'USD' };
  if (/D[OÓ]LAR|EFECTIVO|DIVISA/.test(n)) return { tipo: 'EFECTIVO', moneda: /BS|BOL[IÍ]VAR/.test(n) ? 'BS' : 'USD' };
  return { tipo: 'BANCO', moneda: 'BS' };
}

/**
 * Importa el histórico de una zona. d: {zona, csv (texto), hasta ('yyyy-mm-dd', opcional),
 * mapa: {NOMBRE EN LA HOJA: 'NOMBRE EN EL SISTEMA' | '+' (crear)}, confirmar}
 * Sin confirmar devuelve el análisis: proveedores, cuentas, filas dudosas y facturas ya registradas en el sistema.
 */
function importarHistoricoCxp(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  d = d || {};
  const z = exigirZona_(ses, d.zona);
  const filas = filasHistorico_(d.csv);
  const hoyISO = diaISO_(new Date());
  const sistema = {};
  proveedores_().forEach(function (p) { sistema[normNombre_(p.nombre)] = p.nombre; });
  const cuentas = cuentasBanco_();
  const compras = Repo.filas('COMPRAS').filter(function (c) { return c.ESTADO !== 'ANULADA' && zonaDeSede_(c.SEDE) === z.codigo; });
  const previos = Repo.filas('CXP_DOCS').filter(function (x) { return txt_(x.ZONA) === z.codigo && txt_(x.ORIGEN) === 'IMPORTACION'; }).length +
    Repo.filas('CXP_ABONOS').filter(function (x) { return txt_(x.ZONA) === z.codigo && txt_(x.ORIGEN) === 'IMPORTACION'; }).length;

  const dudosas = [], duplicadas = [], provs = {}, ctas = {};
  let desde = '', hasta = '';
  const validas = [];
  filas.forEach(function (f) {
    if (!f.proveedor && !f.compra && !f.pago) return;
    if (!f.proveedor) { dudosas.push({ linea: f.linea, motivo: 'Sin proveedor (no se importa)', texto: f.fechaTxt + ' ' + f.docu }); return; }
    if (isNaN(f.compra) || isNaN(f.pago)) { dudosas.push({ linea: f.linea, motivo: 'Monto ilegible (no se importa)', texto: f.proveedor }); return; }
    if (!f.compra && !f.pago) { dudosas.push({ linea: f.linea, motivo: 'Sin compra ni pago (no se importa)', texto: f.proveedor + ' ' + f.tipo + ' ' + f.docu }); return; }
    if (!f.fecha) dudosas.push({ linea: f.linea, motivo: 'Sin fecha: toma la de la fila anterior', texto: f.proveedor + ' ' + f.fechaTxt });
    else if (f.fecha < '2015-01-01' || f.fecha > hoyISO) dudosas.push({ linea: f.linea, motivo: 'Fecha fuera de rango (' + f.fechaTxt + '): revisar', texto: f.proveedor + ' ' + f.docu });
    if (f.tipo && ['FACTURA', 'FACT', 'IVA FACTURA', 'NOTA', 'S/N', 'COMPRA', 'PAGO', 'ABONO', 'ANTICIPO', 'ANTICIPO ZELLE', 'ZELLE', 'INTERCAMBIO', 'AJUSTE',
      'DEBITO', 'N. DEBITO', 'NC', 'DEVOLUCION', 'RECIBO'].indexOf(f.tipo) < 0) {
      dudosas.push({ linea: f.linea, motivo: 'Tipo «' + f.tipo + '»: se toma como ' + (f.compra > 0 ? 'nota (cargo)' : 'pago'), texto: f.proveedor + ' ' + f.docu });
    }
    if (d.hasta && f.fecha && f.fecha > d.hasta) return;
    validas.push(f);
    if (f.fecha && (!desde || f.fecha < desde)) desde = f.fecha;
    if (f.fecha && f.fecha > hasta) hasta = f.fecha;
    const p = provs[f.proveedor] = provs[f.proveedor] || { csv: f.proveedor, filas: 0, compras: 0, pagos: 0 };
    p.filas++;
    p.compras += Math.max(0, f.compra) + Math.max(0, -f.pago);
    p.pagos += Math.max(0, f.pago) + Math.max(0, -f.compra);
    if (f.pago > 0 && f.tipoPago) {
      const c = ctas[f.tipoPago] = ctas[f.tipoPago] || { nombre: f.tipoPago, filas: 0 };
      c.filas++;
    }
    if (f.compra > 0 && f.docu) {
      const nombre = (d.mapa && d.mapa[f.proveedor] && d.mapa[f.proveedor] !== '+') ? d.mapa[f.proveedor] : sistema[normNombre_(f.proveedor)];
      const cp = compras.find(function (c) { return txt_(c.PROVEEDOR) === nombre && txt_(c.FACTURA).toUpperCase() === f.docu.toUpperCase(); });
      if (cp) { f.duplicada = cp.NUMERO; duplicadas.push({ linea: f.linea, proveedor: f.proveedor, docu: f.docu, monto: f.compra, compra: txt_(cp.NUMERO) }); }
    }
  });
  const listaProv = Object.keys(provs).sort().map(function (k) {
    const p = provs[k], n = normNombre_(k);
    p.compras = redondear_(p.compras); p.pagos = redondear_(p.pagos); p.saldo = redondear_(p.compras - p.pagos);
    p.sistema = sistema[n] || '';
    if (!p.sistema) {
      const cand = Object.keys(sistema).filter(function (s) { return s.length >= 3 && (n.indexOf(s) === 0 || s.indexOf(n) === 0); })
        .filter(function (s) { return !provs[sistema[s]]; }).sort(function (a, b) { return b.length - a.length; });
      p.sugerido = cand.length ? sistema[cand[0]] : '';
    }
    return p;
  });
  const listaCtas = Object.keys(ctas).sort().map(function (k) {
    const c = ctas[k];
    const e = cuentas.find(function (x) { return x.nombre.toUpperCase() === k || x.alias.toUpperCase() === k; });
    return Object.assign(c, { existe: e ? e.nombre : '' }, tipoCuentaSugerido_(k));
  });
  const primera = compras.map(function (c) { return diaISO_(c.FECHA_FACTURA || c.FECHA); }).sort()[0] || '';
  const analisis = { zona: z.codigo, zonaNombre: z.nombre, filas: filas.length, validas: validas.length, desde: desde, hasta: hasta, proveedores: listaProv,
    cuentas: listaCtas, dudosas: dudosas.slice(0, 200), totalDudosas: dudosas.length, duplicadas: duplicadas, previos: previos, primeraCompraSistema: primera,
    compras: redondear_(listaProv.reduce(function (s, p) { return s + p.compras; }, 0)), pagos: redondear_(listaProv.reduce(function (s, p) { return s + p.pagos; }, 0)) };
  if (!d.confirmar) return analisis;

  if (previos) throw new Error('El histórico de ' + z.nombre + ' ya se importó (' + previos + ' movimientos). Para repetirlo, primero deshaz la importación anterior.');
  const mapa = Object.assign({}, d.mapa || {});
  listaProv.forEach(function (p) { if (p.sistema) mapa[p.csv] = p.sistema; });
  listaProv.forEach(function (p) {
    const m = mapa[p.csv] || p.sistema;
    if (!m) throw new Error('Indica a qué proveedor del sistema corresponde ' + p.csv + ' (o créalo).');
    if (m !== '+' && !proveedor_(m)) throw new Error('El proveedor ' + m + ' no existe en el sistema.');
  });

  return conLock_(function () {
    // 1. Proveedores nuevos y cuentas de la empresa que falten.
    const nuevosProv = listaProv.filter(function (p) { return mapa[p.csv] === '+' && !proveedor_(p.csv); });
    listaProv.forEach(function (p) { if (mapa[p.csv] === '+' && proveedor_(p.csv)) mapa[p.csv] = proveedor_(p.csv).nombre; });
    if (nuevosProv.length) {
      const n0 = proveedores_().length;
      Repo.insertar('PROVEEDORES', nuevosProv.map(function (p, i) {
        return { NOMBRE: p.csv, COLOR: COLORES_PROVEEDOR[(n0 + i) % COLORES_PROVEEDOR.length], REPOSICION: 1, APLICA_IMPLICITO: false, IMPLICITO: 1, MARGEN_1: 1,
          MARGEN_2: 1, IVA_VENTA: 1, IVA_COMPRAS: 0, DESCUENTO_COMPRAS: 0, DIAS_CREDITO: 0, ACTIVO: true, OBSERVACION: 'Creado al importar el histórico de ' + z.nombre };
      }));
      limpiarCaches_();
    }
    const nombreProv = function (csv) { const m = mapa[csv] || provs[csv].sistema; return m === '+' ? csv : m; };
    const idCuenta = {};
    listaCtas.forEach(function (c) {
      const e = cuentasBanco_().find(function (x) { return x.nombre.toUpperCase() === c.nombre || x.alias.toUpperCase() === c.nombre; });
      idCuenta[c.nombre] = e ? { id: e.id, nombre: e.nombre, moneda: e.moneda }
        : { id: guardarCuenta_(ses, { id: 0, banco: '', numero: '', alias: c.nombre, tipo: c.tipo, moneda: c.moneda, activa: true, zona: z.codigo }), nombre: c.nombre, moneda: c.moneda };
    });

    // 2. Movimientos en orden cronológico (las filas sin fecha toman la de la anterior).
    let ultima = desde || hoyISO;
    validas.forEach(function (f, i) { if (f.fecha) ultima = f.fecha; else f.fecha = ultima; f.orden = i; });
    validas.sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.orden - b.orden; });
    const movs = [];
    validas.forEach(function (f) {
      const prov = nombreProv(f.proveedor);
      if (f.compra > 0 && !f.duplicada) {
        const t = /^(FACTURA|FACT|IVA FACTURA)$/.test(f.tipo) ? 'FACTURA' : /DEBITO/.test(f.tipo) ? 'NOTA_DEBITO' : f.tipo === 'AJUSTE' ? 'AJUSTE' : 'NOTA';
        movs.push({ c: 'C', f: f, prov: prov, tipo: t, monto: redondear_(f.compra) });
      }
      if (f.pago < 0) movs.push({ c: 'C', f: f, prov: prov, tipo: 'AJUSTE', monto: redondear_(-f.pago) });
      if (f.compra < 0) movs.push({ c: 'A', f: f, prov: prov, tipo: /DES/i.test(f.docu + ' ' + f.observacion) ? 'DESCUENTO' : 'NOTA_CREDITO', monto: redondear_(-f.compra) });
      if (f.pago > 0) {
        const t = /^(NC|DEVOLUCION)$/.test(f.tipo) ? 'NOTA_CREDITO' : f.tipo === 'AJUSTE' ? 'AJUSTE' : 'PAGO';
        movs.push({ c: 'A', f: f, prov: prov, tipo: t, monto: redondear_(f.pago) });
      }
    });
    const nC = movs.filter(function (m) { return m.c === 'C'; }).length, nA = movs.length - nC;
    let idC = Repo.reservar('CXP_DOC', nC), idA = Repo.reservar('CXP_ABONO', nA);
    const cz = codigoZona_(z.codigo), pref = { PAGO: 'PP', NOTA_CREDITO: 'NC', DESCUENTO: 'NC', AJUSTE: 'AJ' }, sec = {};
    ['PP', 'NC', 'AJ'].forEach(function (p) {
      const n = movs.filter(function (m) { return m.c === 'A' && pref[m.tipo] === p; }).length;
      sec[p] = n ? Repo.reservar(p + '_' + cz, n) : 0;
    });
    const docs = [], abonos = [], aplica = [], abiertos = {}, pendientes = {};
    const aplicar = function (a, doc, monto) {
      doc.PAGADO = redondear_(doc.PAGADO + monto); doc.SALDO = redondear_(doc.SALDO - monto); if (doc.SALDO <= TOL_CXP) { doc.SALDO = Math.max(0, doc.SALDO); doc.ESTADO = 'PAGADO'; }
      a.APLICADO = redondear_(a.APLICADO + monto); a.SIN_APLICAR = redondear_(a.SIN_APLICAR - monto);
      aplica.push({ FECHA: a.FECHA, ABONO_ID: a.ID, DOC_ID: doc.ID, MONTO: monto, USUARIO: ses.usuario, ESTADO: 'ACTIVO' });
    };
    const fifo = function (a, lista) {
      lista.forEach(function (doc) {
        if (a.SIN_APLICAR <= TOL_CXP || doc.SALDO <= TOL_CXP) return;
        aplicar(a, doc, redondear_(Math.min(a.SIN_APLICAR, doc.SALDO)));
      });
    };
    movs.forEach(function (m) {
      const f = m.f, fecha = fechaDia_(f.fecha);
      const ab = abiertos[m.prov] = abiertos[m.prov] || [], pe = pendientes[m.prov] = pendientes[m.prov] || [];
      if (m.c === 'C') {
        const dias = f.dias === '' || isNaN(f.dias) ? '' : Math.max(0, Math.floor(f.dias));
        const doc = { ID: ++idC, FECHA: fecha, ZONA: z.codigo, SEDE: '', PROVEEDOR: m.prov, TIPO: m.tipo, DOCUMENTO: f.docu.toUpperCase(), COMPRA_ID: '',
          MONTO: m.monto, PAGADO: 0, SALDO: m.monto, DIAS: dias, VENCE: f.vence ? fechaDia_(f.vence) : dias === '' ? '' : sumarDias_(fecha, dias),
          ESTADO: 'PENDIENTE', CONCILIADO: f.conciliado, OBSERVACION: [f.tipo, f.observacion].filter(String).join(' · '), ORIGEN: 'IMPORTACION',
          USUARIO: ses.usuario, CREADO: new Date() };
        docs.push(doc); ab.push(doc);
        pe.forEach(function (a) { if (a.SIN_APLICAR > TOL_CXP) fifo(a, [doc]); });
      } else {
        const p = pref[m.tipo];
        const cta = m.tipo === 'PAGO' && f.tipoPago ? idCuenta[f.tipoPago] : null;
        // En las hojas los pagos en dólares también traen su equivalente en Bs: la moneda la decide la cuenta.
        const bs = m.tipo === 'PAGO' && f.bolivares > 0 && (!cta || cta.moneda === 'BS');
        const a = { ID: ++idA, NUMERO: p + '-' + cz + '-' + ('000000' + (++sec[p])).slice(-6), FECHA: fecha, ZONA: z.codigo, PROVEEDOR: m.prov, TIPO: m.tipo,
          CUENTA_ID: cta ? cta.id : '', CUENTA: cta ? cta.nombre : m.tipo === 'PAGO' ? 'NO INDICADA' : '', MONEDA: bs ? 'BS' : 'USD',
          MONTO_MONEDA: bs ? redondear_(f.bolivares) : m.monto, TASA: bs ? f.tasa : '', BCV: bs ? f.bcv : '', MONTO_USD: m.monto,
          PAGO_BCV: bs ? (f.pagoBcv || (f.bcv ? redondear_(f.bolivares / f.bcv) : '')) : '',
          DIFERENCIA: bs ? (f.diferencia !== null && !isNaN(f.diferencia) ? redondear_(f.diferencia) : (f.bcv ? redondear_(f.bolivares / f.bcv - m.monto) : '')) : '',
          REFERENCIA: '', DOCUMENTO: f.docu.toUpperCase(), APLICADO: 0, SIN_APLICAR: m.monto, ESTADO: 'ACTIVO', CONCILIADO: f.conciliado,
          OBSERVACION: [f.tipo, f.observacion].filter(String).join(' · '), ORIGEN: 'IMPORTACION', USUARIO: ses.usuario, CREADO: new Date() };
        abonos.push(a); pe.push(a);
        // Primero al documento que indica la fila (DOCU), luego del más antiguo al más nuevo.
        if (f.docu) fifo(a, ab.filter(function (x) { return x.DOCUMENTO === f.docu.toUpperCase(); }));
        fifo(a, ab);
      }
      abiertos[m.prov] = ab.filter(function (x) { return x.SALDO > TOL_CXP; });
      pendientes[m.prov] = pe.filter(function (x) { return x.SIN_APLICAR > TOL_CXP; });
    });
    const baseAp = Repo.reservar('CXP_APLICA', aplica.length);
    aplica.forEach(function (x, i) { x.ID = baseAp + i + 1; });
    Repo.insertarLotes('CXP_DOCS', docs);
    Repo.insertarLotes('CXP_ABONOS', abonos);
    Repo.insertarLotes('CXP_APLICA', aplica);
    const saldos = {};
    docs.forEach(function (x) { saldos[x.PROVEEDOR] = redondear_((saldos[x.PROVEEDOR] || 0) + x.MONTO); });
    abonos.forEach(function (x) { saldos[x.PROVEEDOR] = redondear_((saldos[x.PROVEEDOR] || 0) - x.MONTO_USD); });
    auditar_(ses, 'CXP', 'IMPORTAR', z.nombre, { cargos: docs.length, abonos: abonos.length, proveedoresNuevos: nuevosProv.length, desde: desde, hasta: hasta, omitidasDuplicadas: duplicadas.length });
    return Object.assign(analisis, { importado: true, cargos: docs.length, abonos: abonos.length, aplicaciones: aplica.length, proveedoresNuevos: nuevosProv.length, saldos: saldos });
  });
}

/** Borra lo importado de una zona (para repetir la importación). Solo si nada posterior se aplicó sobre ello. */
function deshacerImportacionCxp(token, zona) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const z = exigirZona_(ses, zona);
  return conLock_(function () {
    const docs = Repo.filas('CXP_DOCS'), abonos = Repo.filas('CXP_ABONOS'), ap = Repo.filas('CXP_APLICA');
    const idsD = {}, idsA = {};
    docs.forEach(function (x) { if (txt_(x.ZONA) === z.codigo && txt_(x.ORIGEN) === 'IMPORTACION') idsD[num_(x.ID)] = 1; });
    abonos.forEach(function (x) { if (txt_(x.ZONA) === z.codigo && txt_(x.ORIGEN) === 'IMPORTACION') idsA[num_(x.ID)] = 1; });
    const mixtas = ap.filter(function (x) { return (idsD[num_(x.DOC_ID)] ? 1 : 0) !== (idsA[num_(x.ABONO_ID)] ? 1 : 0) && txt_(x.ESTADO) === 'ACTIVO'; });
    if (mixtas.length) throw new Error('Hay pagos o compras nuevas aplicadas sobre el histórico importado: no se puede deshacer.');
    const n = reescribirSin_('CXP_DOCS', docs, function (x) { return idsD[num_(x.ID)]; }) + reescribirSin_('CXP_ABONOS', abonos, function (x) { return idsA[num_(x.ID)]; });
    reescribirSin_('CXP_APLICA', ap, function (x) { return idsD[num_(x.DOC_ID)] || idsA[num_(x.ABONO_ID)]; });
    auditar_(ses, 'CXP', 'DESHACER_IMPORTACION', z.nombre, { movimientos: n });
    return n;
  });
}

/** Reescribe una tabla sin las filas que cumplen el filtro. Devuelve cuántas quitó. */
function reescribirSin_(tabla, filas, quitar) {
  const quedan = filas.filter(function (x) { return !quitar(x); });
  const n = filas.length - quedan.length;
  if (!n) return 0;
  Repo.vaciar(tabla);
  const h = Repo.encabezados(tabla);
  if (quedan.length) {
    const sh = Repo.hoja(tabla);
    sh.getRange(2, 1, quedan.length, h.length).setValues(quedan.map(function (o) { return h.map(function (k) { return o[k] === undefined || o[k] === null ? '' : o[k]; }); }));
  }
  return n;
}
