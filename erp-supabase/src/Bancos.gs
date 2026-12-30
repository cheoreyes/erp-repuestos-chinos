/**
 * ERP Repuestos Chinos v2 — Bancos (Fase 3): cuentas bancarias, puntos de venta, conciliación de lotes
 * y Zelle que los clientes envían directo a un proveedor.
 *
 * Conciliación: los cobros por punto de venta de un día y un terminal forman un lote "en tránsito".
 * Cuando llega el abono del banco se anota el monto liquidado; la diferencia queda como comisión.
 */

/* ───────────── Cuentas y puntos de venta (Configuración) ───────────── */

/** Cobros de clientes que entran a una cuenta (según el método): la cuenta marca cuáles recibe en su zona. */
const COBROS_A_CUENTA = { ZELLE: 'Zelle', USDT: 'USDT', PAGO_MOVIL: 'Pago móvil', TRANSFERENCIA: 'Transferencia' };
const TIPOS_CUENTA = { BANCO: 'Banco', ZELLE: 'Zelle', EFECTIVO: 'Efectivo', CRIPTO: 'Cripto (USDT / Binance)', OTRO: 'Otro (intercambio, cruce…)' };

/** Cuentas de la empresa. nombre = alias o "banco número". zona vacía = sirve a todas las zonas. */
function cuentasBanco_() {
  return Repo.filas('CUENTAS_BANCO').filter(function (c) { return num_(c.ID); }).map(function (c) {
    const tipo = TIPOS_CUENTA[txt_(c.TIPO)] ? txt_(c.TIPO) : 'BANCO';
    const banco = txt_(c.BANCO), numero = txt_(c.NUMERO), alias = txt_(c.ALIAS);
    return { id: num_(c.ID), banco: banco, numero: numero, titular: txt_(c.TITULAR), moneda: txt_(c.MONEDA) === 'USD' ? 'USD' : 'BS', activa: bool_(c.ACTIVA),
      alias: alias, tipo: tipo, zona: txt_(c.ZONA), nombre: alias || [banco, numero].filter(String).join(' '),
      recibe: txt_(c.RECIBE).toUpperCase().split(',').map(function (x) { return x.trim(); }).filter(String),
      saldoInicial: num_(c.SALDO_INICIAL), fechaSaldo: isoDia_(c.FECHA_SALDO) };
  });
}

function puntosVenta_() {
  const cuentas = {};
  cuentasBanco_().forEach(function (c) { cuentas[c.id] = c; });
  return Repo.filas('PUNTOS_VENTA').filter(function (p) { return txt_(p.TERMINAL); }).map(function (p) {
    const c = cuentas[num_(p.CUENTA_ID)];
    return { id: num_(p.ID), terminal: txt_(p.TERMINAL), sede: txt_(p.SEDE), cuentaId: num_(p.CUENTA_ID), cuenta: c ? c.nombre : '',
      descripcion: txt_(p.DESCRIPCION), activo: bool_(p.ACTIVO), comisionPct: num_(p.COMISION_PCT) };
  });
}

function guardarCuentaBanco(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  d = d || {};
  const tipo = TIPOS_CUENTA[txt_(d.tipo)] ? txt_(d.tipo) : 'BANCO';
  const banco = txt_(d.banco), numero = txt_(d.numero).replace(/\s+/g, ''), alias = txt_(d.alias).toUpperCase().replace(/\s+/g, ' ');
  if (tipo === 'BANCO' && !banco) throw new Error('Indica el banco.');
  if (!alias && !(banco && numero)) throw new Error('Indica un nombre corto para la cuenta (ej. BANESCO J) o el banco y el número.');
  return conLock_(function () {
    return guardarCuenta_(ses, { id: num_(d.id), banco: banco, numero: numero, alias: alias, tipo: tipo, titular: txt_(d.titular),
      moneda: txt_(d.moneda) === 'USD' || ['ZELLE', 'CRIPTO'].indexOf(tipo) >= 0 ? 'USD' : 'BS', activa: d.activa !== false, zona: txt_(d.zona).toUpperCase(),
      recibe: [].concat(d.recibe || []).join(',').toUpperCase().split(',').map(function (x) { return x.trim(); }).filter(function (x) { return COBROS_A_CUENTA[x]; }).join(','),
      saldoInicial: d.saldoInicial === undefined ? undefined : redondear_(num_(d.saldoInicial)),
      fechaSaldo: d.fechaSaldo === undefined ? undefined : txt_(d.fechaSaldo).slice(0, 10) });
  });
}

/** Guarda una cuenta (dentro de conLock_). Valida que no se repitan el número ni el nombre corto. */
function guardarCuenta_(ses, x) {
  const todas = Repo.filas('CUENTAS_BANCO');
  if (x.numero) {
    const otra = todas.find(function (c) { return txt_(c.NUMERO) === x.numero && num_(c.ID) !== x.id; });
    if (otra) throw new Error('La cuenta ' + x.numero + ' ya está registrada (' + (txt_(otra.ALIAS) || otra.BANCO) + ').');
  }
  if (x.alias) {
    const otra = todas.find(function (c) { return txt_(c.ALIAS).toUpperCase() === x.alias && num_(c.ID) !== x.id; });
    if (otra) throw new Error('Ya hay una cuenta llamada ' + x.alias + '.');
  }
  const fila = { BANCO: x.banco, NUMERO: x.numero, TITULAR: x.titular || '', MONEDA: x.moneda, ACTIVA: x.activa !== false, ALIAS: x.alias, TIPO: x.tipo, ZONA: x.zona || '' };
  if (x.recibe !== undefined) fila.RECIBE = x.recibe;
  if (x.saldoInicial !== undefined) fila.SALDO_INICIAL = x.saldoInicial;
  if (x.fechaSaldo !== undefined) {
    if (x.fechaSaldo && !/^\d{4}-\d{2}-\d{2}$/.test(x.fechaSaldo)) throw new Error('Fecha del saldo inicial inválida.');
    fila.FECHA_SALDO = x.fechaSaldo;
  }
  let id = x.id;
  if (id) {
    const c = Repo.buscar('CUENTAS_BANCO', 'ID', id);
    if (!c) throw new Error('La cuenta no existe.');
    Repo.actualizar('CUENTAS_BANCO', c._fila, fila);
  } else {
    id = fila.ID = Repo.siguiente('CUENTA_BANCO');
    Repo.insertar('CUENTAS_BANCO', [fila]);
  }
  auditar_(ses, 'CONFIG', 'CUENTA_BANCO', x.alias || x.banco + ' ' + x.numero, fila);
  return id;
}

function guardarPuntoVenta(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  d = d || {};
  const terminal = txt_(d.terminal).toUpperCase();
  if (!terminal) throw new Error('Indica el número o nombre del terminal.');
  if (!sedes_().some(function (s) { return s.codigo === txt_(d.sede); })) throw new Error('Elige la tienda del punto de venta.');
  if (num_(d.cuentaId) && !Repo.buscar('CUENTAS_BANCO', 'ID', num_(d.cuentaId))) throw new Error('La cuenta bancaria no existe.');
  const pct = num_(d.comisionPct);
  if (pct < 0 || pct > 20) throw new Error('La comisión del punto debe estar entre 0 y 20 %.');
  asegurarConciliacion_();
  return conLock_(function () {
    const otro = Repo.filas('PUNTOS_VENTA').find(function (p) { return txt_(p.TERMINAL).toUpperCase() === terminal && num_(p.ID) !== num_(d.id); });
    if (otro) throw new Error('El terminal ' + terminal + ' ya está registrado en ' + otro.SEDE + '.');
    const fila = { TERMINAL: terminal, SEDE: txt_(d.sede), CUENTA_ID: num_(d.cuentaId) || '', DESCRIPCION: txt_(d.descripcion), ACTIVO: d.activo !== false, COMISION_PCT: pct || '' };
    let id = num_(d.id);
    if (id) {
      const p = Repo.buscar('PUNTOS_VENTA', 'ID', id);
      if (!p) throw new Error('El punto de venta no existe.');
      Repo.actualizar('PUNTOS_VENTA', p._fila, fila);
    } else {
      id = fila.ID = Repo.siguiente('PUNTO_VENTA');
      Repo.insertar('PUNTOS_VENTA', [fila]);
    }
    auditar_(ses, 'CONFIG', 'PUNTO_VENTA', terminal, fila);
    return id;
  });
}

/* ───────────── Conciliación de puntos de venta ───────────── */

/**
 * Lotes por tienda + terminal + día, con su liquidación si existe.
 * filtro {sede, desde, hasta, estado: PENDIENTE | LIQUIDADO | DIFERENCIA | CONCILIADO (= liquidados, con o sin diferencia)}.
 * DIFERENCIA: el banco abonó distinto de lo esperado con la comisión del punto (fuera de la tolerancia) o el lote cambió después.
 */
function listarLotes(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  return lotes_(ses, filtro);
}

function loteClave_(cuentaId) { return 'CUENTA:' + (num_(cuentaId) || 0); }

function lotes_(ses, filtro) {
  filtro = filtro || {};
  const desde = filtro.desde || diaISO_(sumarDias_(new Date(), -60));
  const hasta = filtro.hasta || diaISO_(new Date());
  const tipos = {};
  metodosPago_().forEach(function (m) { tipos[m.codigo] = m.tipo; });
  const puntos = {};
  puntosVenta_().forEach(function (p) { puntos[p.terminal] = p; });
  const lotes = {};
  Repo.anuales('PAGOS').forEach(function (h) {
    Repo.filas(h).forEach(function (p) {
      if (p.ESTADO !== 'ACTIVO' || tipos[txt_(p.METODO)] !== 'PDV') return;
      const sede = txt_(p.SEDE);
      if (!visibleSede_(ses, sede) || (filtro.sede && sede !== filtro.sede)) return;
      const dia = diaISO_(p.FECHA);
      if (dia < desde || dia > hasta) return;
      // E17: un lote por tienda, día y cuenta que abona (todos los terminales de esa cuenta juntos: el banco abona el total del día).
      const terminal = txt_(p.TERMINAL).toUpperCase(), pv = puntos[terminal];
      const ck = loteClave_(pv ? pv.cuentaId : 0), k = sede + '|' + ck + '|' + dia;
      const l = lotes[k] = lotes[k] || { clave: k, sede: sede, lote: ck, terminales: [], porTerminal: {}, fecha: dia, monto: 0, usd: 0, n: 0,
        cuenta: pv ? pv.cuenta : '', cuentaId: pv ? pv.cuentaId : 0 };
      if (l.terminales.indexOf(terminal) < 0) l.terminales.push(terminal);
      l.porTerminal[terminal] = (l.porTerminal[terminal] || 0) + num_(p.MONTO);
      l.monto += num_(p.MONTO); l.usd += num_(p.MONTO_USD); l.n++;
    });
  });
  // Liquidaciones: las nuevas se guardan por lote (CUENTA:id); las de antes, por terminal, se suman al lote de su cuenta.
  const liq = {};
  Repo.filas('LIQUIDACIONES').forEach(function (x) {
    if (x.ESTADO !== 'ACTIVA') return;
    const t = txt_(x.TERMINAL).toUpperCase(), ck = /^CUENTA:/.test(t) ? t : loteClave_(puntos[t] ? puntos[t].cuentaId : num_(x.CUENTA_ID));
    const k = txt_(x.SEDE) + '|' + ck + '|' + txt_(x.FECHA_LOTE);
    const a = liq[k] = liq[k] || { ids: [], MONTO_LOTE: 0, MONTO_LIQUIDADO: 0, COMISION: 0, x: x };
    a.ids.push(num_(x.ID)); a.MONTO_LOTE += num_(x.MONTO_LOTE); a.MONTO_LIQUIDADO += num_(x.MONTO_LIQUIDADO); a.COMISION += num_(x.COMISION);
  });
  const hoy = diaISO_(new Date());
  const tolPct = num_(config_('PDV_TOLERANCIA_PCT', '0.1')), diasAviso = num_(config_('PDV_DIAS_AVISO', '2'));
  const orden = { PENDIENTE: 0, DIFERENCIA: 1, LIQUIDADO: 2 };
  const cajaAbierta = {};
  return Object.keys(lotes).map(function (k) {
    const l = lotes[k], a = liq[k];
    l.monto = redondear_(l.monto); l.usd = redondear_(l.usd);
    l.terminales.sort();
    l.terminal = l.terminales.join(', ');
    // Abierto mientras la caja de la tienda siga abierta ese día; al cerrar la caja queda «Cerrado: por liquidar».
    if (cajaAbierta[l.sede] === undefined) cajaAbierta[l.sede] = !!cajaAbiertaSede_(l.sede);
    l.abierto = l.fecha === hoy && cajaAbierta[l.sede];
    l.cerradoHoy = l.fecha === hoy && !l.abierto;
    // Comisión esperada: la de cada terminal sobre lo cobrado en él.
    const neto = Object.keys(l.porTerminal).reduce(function (s, t) { return s + l.porTerminal[t] * (1 - (puntos[t] ? puntos[t].comisionPct : 0) / 100); }, 0);
    l.comisionPct = l.monto ? redondear_((1 - neto / l.monto) * 100, 4) : 0;
    delete l.porTerminal;
    if (a) {
      const x = a.x, lote = redondear_(a.MONTO_LOTE), liquidado = redondear_(a.MONTO_LIQUIDADO);
      l.liquidacion = { id: a.ids[0], ids: a.ids, montoLote: lote, liquidado: liquidado, comision: redondear_(a.COMISION),
        fecha: diaTxt_(x.FECHA_LIQUIDACION), referencia: txt_(x.REFERENCIA), usuario: txt_(x.USUARIO), gastoId: num_(x.GASTO_ID) };
      l.cambio = Math.abs(l.monto - lote) > TOL_CAJA;
      l.esperado = redondear_(lote * (1 - l.comisionPct / 100));
      l.diferencia = l.comisionPct ? redondear_(liquidado - l.esperado) : 0;
      l.estado = l.cambio || Math.abs(l.diferencia) > Math.max(1, lote * tolPct / 100) ? 'DIFERENCIA' : 'LIQUIDADO';
    } else {
      l.estado = 'PENDIENTE';
      l.esperado = redondear_(l.monto * (1 - l.comisionPct / 100));
      l.diasHabiles = l.abierto ? 0 : diasHabiles_(l.fecha, hoy);
      l.atrasado = !l.abierto && l.diasHabiles > diasAviso;
    }
    return l;
  }).filter(function (l) {
    const e = filtro.estado;
    return !e || (e === 'CONCILIADO' ? l.estado !== 'PENDIENTE' : l.estado === e);
  }).sort(function (a, b) {
    return orden[a.estado] - orden[b.estado] || (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.cuenta < b.cuenta ? -1 : 1);
  });
}

/** La comisión que el banco descontó de un lote queda como gasto de la tienda (cuenta COMISION PDV), ya pagado. Devuelve su id o ''. */
function gastoComisionPdv_(ses, x) {
  const cg = gastoCuentas_().find(function (g) { return g.activa && g.cuenta.toUpperCase() === 'COMISION PDV'; });
  if (!cg || !(x.comision > 0)) return '';
  const tasa = tasaBcvDia_(x.fecha) || tasaActual_().bcv;
  const m = montoMoneda_('BS', x.comision, tasa);
  const zona = zonaDeSede_(x.sede);
  const r = crearGasto_(ses, { zona: zona, cuenta: cg, reparto: repartoGasto_(zona, [{ sede: x.sede, pct: 100 }]),
    descripcion: 'Comisión punto de venta ' + x.terminal + ' · total del día ' + x.fechaLote.split('-').reverse().join('/'),
    beneficiario: txt_(x.cuenta).toUpperCase(), documento: txt_(x.referencia).toUpperCase(), fecha: x.fecha,
    moneda: 'BS', montoMoneda: m.montoMoneda, tasa: m.tasa, montoUsd: m.montoUsd, vence: x.fecha, origen: 'PDV',
    pago: { cuentaId: 0, cuenta: 'Descontada por el banco' + (x.cuenta ? ' (' + x.cuenta + ')' : ''), moneda: 'BS', montoMoneda: m.montoMoneda,
      tasa: m.tasa, montoUsd: m.montoUsd, fecha: x.fecha, referencia: txt_(x.referencia), conciliado: true } });
  return r.id;
}

/** Registra lo que el banco abonó por un lote (el total del día de una cuenta). d = {sede, lote (CUENTA:id) o terminal (cualquiera del lote), fecha (aaaa-mm-dd), liquidado (Bs), fechaLiquidacion, referencia}. */
function liquidarLote(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  d = d || {};
  const sede = txt_(d.sede), cual = txt_(d.lote || d.terminal).toUpperCase(), fecha = txt_(d.fecha);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const liquidado = redondear_(num_(d.liquidado));
  if (!(liquidado > 0)) throw new Error('Indica el monto que abonó el banco.');
  asegurarConciliacion_();
  return conLock_(function () {
    const l = lotes_(ses, { sede: sede, desde: fecha, hasta: fecha }).find(function (x) { return x.lote === cual || x.terminal === cual || x.terminales.indexOf(cual) >= 0; });
    if (!l) throw new Error('No hay cobros por punto de venta (' + cual + ') el ' + fecha + '.');
    const terminal = l.terminal;
    if (l.estado !== 'PENDIENTE') throw new Error('Ese lote ya está liquidado.');
    if (liquidado > l.monto + TOL_CAJA) throw new Error('El banco no puede abonar más que el lote (Bs ' + l.monto.toFixed(2) + '). Revisa el monto.');
    const fl = d.fechaLiquidacion ? new Date(d.fechaLiquidacion + 'T12:00:00') : new Date();
    const id = Repo.siguiente('LIQUIDACION');
    const comision = redondear_(l.monto - liquidado);
    const gastoId = gastoComisionPdv_(ses, { sede: sede, terminal: terminal, fechaLote: fecha, fecha: diaISO_(fl), comision: comision, cuenta: l.cuenta, referencia: d.referencia });
    Repo.insertar('LIQUIDACIONES', [{ ID: id, SEDE: sede, TERMINAL: l.lote, FECHA_LOTE: fecha, CUENTA_ID: l.cuentaId || '', MONTO_LOTE: l.monto,
      MONTO_LIQUIDADO: liquidado, COMISION: comision, FECHA_LIQUIDACION: fl, REFERENCIA: txt_(d.referencia).toUpperCase(), USUARIO: ses.usuario, ESTADO: 'ACTIVA', GASTO_ID: gastoId }]);
    auditar_(ses, 'BANCOS', 'LIQUIDACION', (l.cuenta || 'sin cuenta') + ' ' + fecha, { terminales: terminal, lote: l.monto, liquidado: liquidado, comision: comision, gasto: gastoId });
    const dif = l.comisionPct ? redondear_(liquidado - l.esperado) : 0;
    return { id: id, comision: comision, comisionPct: l.monto ? redondear_(comision / l.monto * 100) : 0, esperado: l.esperado, diferencia: dif,
      conDiferencia: Math.abs(dif) > Math.max(1, l.monto * num_(config_('PDV_TOLERANCIA_PCT', '0.1')) / 100), gasto: !!gastoId };
  });
}

function anularLiquidacion(token, id) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  return conLock_(function () {
    const x = Repo.buscar('LIQUIDACIONES', 'ID', num_(id));
    if (!x || x.ESTADO !== 'ACTIVA') throw new Error('La liquidación no existe o ya está anulada.');
    exigirSede_(ses, txt_(x.SEDE));
    exigirNoConciliado_(['LQ:' + num_(x.ID)]);
    ses.sede = txt_(x.SEDE);
    Repo.actualizar('LIQUIDACIONES', x._fila, { ESTADO: 'ANULADA', ANULADA_POR: ses.usuario });
    if (num_(x.GASTO_ID)) anularGastoInterno_(ses, num_(x.GASTO_ID), 'Liquidación del lote de puntos de venta ' + txt_(x.SEDE) + ' ' + txt_(x.FECHA_LOTE) + ' anulada');
    auditar_(ses, 'BANCOS', 'ANULAR_LIQUIDACION', txt_(x.TERMINAL) + ' ' + txt_(x.FECHA_LOTE), { liquidado: num_(x.MONTO_LIQUIDADO) });
    return true;
  });
}

/** Por cuenta bancaria: lo que está en tránsito y lo liquidado y cobrado de comisión en el mes. */
function resumenBancos(token, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  const lotes = listarLotes(token, { sede: sede || '' });
  const iniMes = diaISO_(new Date()).slice(0, 8) + '01';
  const cuentas = {};
  const de = function (id, nombre) {
    return cuentas[id] = cuentas[id] || { cuentaId: id, cuenta: nombre || 'Sin cuenta asignada', transito: 0, lotesPendientes: 0, liquidadoMes: 0, comisionMes: 0 };
  };
  cuentasBanco_().forEach(function (c) { if (c.activa) de(c.id, c.banco + ' ' + c.numero); });
  lotes.forEach(function (l) {
    const c = de(l.cuentaId || 0, l.cuenta);
    if (l.estado === 'PENDIENTE') { c.transito += l.monto; c.lotesPendientes++; }
    else if (l.liquidacion && l.fecha >= iniMes) { c.liquidadoMes += l.liquidacion.liquidado; c.comisionMes += l.liquidacion.comision; }
  });
  return Object.keys(cuentas).map(function (k) {
    const c = cuentas[k];
    ['transito', 'liquidadoMes', 'comisionMes'].forEach(function (x) { c[x] = redondear_(c[x]); });
    return c;
  }).filter(function (c) { return c.cuentaId || c.lotesPendientes || c.liquidadoMes; });
}

/* ───────────── Zelle de clientes a proveedores ───────────── */

/** Pagos "Zelle a proveedor" con lo ya aplicado a facturas de compra. filtro {pendientes, proveedor}. */
function listarZelleProveedor(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'zelle_aplicar');
  filtro = filtro || {};
  const tipos = {};
  metodosPago_().forEach(function (m) { tipos[m.codigo] = m.tipo; });
  const aplic = {};
  Repo.filas('CXP_ABONOS').forEach(function (p) {
    const id = num_(p.PAGO_ID);
    if (!id || txt_(p.ESTADO) !== 'ACTIVO') return;
    (aplic[id] = aplic[id] || []).push({ compra: txt_(p.DOCUMENTO), abono: txt_(p.NUMERO), zona: txt_(p.ZONA), monto: num_(p.MONTO_USD), fecha: fechaTxt_(p.CREADO || p.FECHA), usuario: txt_(p.USUARIO) });
  });
  const r = [];
  Repo.anuales('PAGOS').forEach(function (h) {
    Repo.filas(h).forEach(function (p) {
      if (p.ESTADO !== 'ACTIVO' || tipos[txt_(p.METODO)] !== 'ZELLE_PROVEEDOR' || !visibleSede_(ses, txt_(p.SEDE))) return;
      if (filtro.proveedor && txt_(p.PROVEEDOR) !== filtro.proveedor) return;
      const ap = aplic[num_(p.ID)] || [];
      const aplicado = redondear_(ap.reduce(function (s, a) { return s + a.monto; }, 0));
      const monto = num_(p.MONTO_USD);
      const o = { id: num_(p.ID), fecha: fechaTxt_(p.FECHA), nota: txt_(p.NUMERO), sede: txt_(p.SEDE), proveedor: txt_(p.PROVEEDOR), remitente: txt_(p.REMITENTE),
        referencia: txt_(p.REFERENCIA), monto: monto, aplicado: aplicado, pendiente: redondear_(Math.max(0, monto - aplicado)), aplicaciones: ap };
      if (!filtro.pendientes || o.pendiente > TOL_CAJA) r.push(o);
    });
  });
  return r.sort(function (a, b) { return b.id - a.id; });
}

/** Compras a crédito con saldo de un proveedor (para elegir a cuál aplicar un Zelle). */
function comprasPendientesProveedor(token, proveedor) {
  const ses = sesion_(token);
  exigir_(ses, 'zelle_aplicar');
  return Repo.filas('COMPRAS').filter(function (c) {
    return c.ESTADO === 'POR_PAGAR' && txt_(c.PROVEEDOR) === txt_(proveedor) && visibleSede_(ses, txt_(c.SEDE));
  }).map(compraResumen_).sort(function (a, b) { return a.id - b.id; });
}

/**
 * Aplica (todo o parte de) un Zelle de cliente al proveedor.
 * Con compraId: a esa factura de compra. Sin compraId: se reparte entre las deudas del proveedor en la zona de la venta,
 * de la más antigua a la más nueva; lo que sobre (o todo, si no hay compras) queda como anticipo y se cruza con las próximas compras.
 */
function aplicarZelleProveedor(token, pagoId, compraId, monto) {
  const ses = sesion_(token);
  exigir_(ses, 'zelle_aplicar');
  monto = redondear_(num_(monto));
  if (!(monto > 0)) throw new Error('Indica el monto a aplicar.');
  return conLock_(function () {
    const z = listarZelleProveedor(token, {}).find(function (x) { return x.id === num_(pagoId); });
    if (!z) throw new Error('El pago Zelle no existe o está anulado.');
    if (monto > z.pendiente + TOL_CAJA) throw new Error('Del Zelle quedan $ ' + z.pendiente.toFixed(2) + ' por aplicar.');
    if (!num_(compraId)) {
      const zonaA = zonaDeSede_(z.sede);
      if (!proveedor_(z.proveedor)) throw new Error('El proveedor ' + z.proveedor + ' no está registrado.');
      ses.sede = z.sede;
      const abA = crearAbono_(ses, { tipo: 'PAGO', cuenta: 'ZELLE CLIENTE', moneda: 'USD', montoMoneda: monto, montoUsd: monto, zona: zonaA, proveedor: z.proveedor,
        fecha: new Date(), referencia: z.referencia, documento: '', observacion: 'Zelle de ' + z.remitente + ' en la venta ' + z.nota, origen: 'ZELLE_CLIENTE', pagoId: z.id });
      auditar_(ses, 'CXP', 'ZELLE_CLIENTE', abA.numero, { nota: z.nota, remitente: z.remitente, monto: monto, aplicado: abA.aplicado, anticipo: abA.sinAplicar });
      return { compra: '', abono: abA.numero, aplicaciones: abA.aplicaciones, anticipo: abA.sinAplicar, saldo: saldoProveedor_(zonaA, z.proveedor), pendienteZelle: redondear_(z.pendiente - monto) };
    }
    const c = compra_(compraId);
    if (c.ESTADO !== 'POR_PAGAR') throw new Error('La compra ' + c.NUMERO + ' no tiene saldo por pagar.');
    if (txt_(c.PROVEEDOR) !== z.proveedor) throw new Error('La compra ' + c.NUMERO + ' es de ' + c.PROVEEDOR + ' y el Zelle se envió a ' + z.proveedor + '.');
    const doc = docDeCompra_(num_(c.ID));
    const saldo = doc ? num_(doc.SALDO) : num_(c.SALDO);
    if (monto > saldo + TOL_CAJA) throw new Error('La compra ' + c.NUMERO + ' debe $ ' + saldo.toFixed(2) + '.');
    ses.sede = txt_(c.SEDE);
    const zona = zonaDeSede_(c.SEDE);
    const ab = crearAbono_(ses, { tipo: 'PAGO', cuenta: 'ZELLE CLIENTE', moneda: 'USD', montoMoneda: monto, montoUsd: monto, zona: zona, proveedor: txt_(c.PROVEEDOR),
      fecha: new Date(), referencia: z.referencia, documento: c.NUMERO, observacion: 'Zelle de ' + z.remitente + ' en la venta ' + z.nota, origen: 'ZELLE_CLIENTE',
      pagoId: z.id, compraId: num_(c.ID), reparto: [{ docId: num_(doc.ID), monto: monto }] });
    const nuevo = redondear_(Math.max(0, saldo - monto));
    auditar_(ses, 'CXP', 'ZELLE_CLIENTE', c.NUMERO, { abono: ab.numero, nota: z.nota, remitente: z.remitente, monto: monto, saldo: nuevo });
    return { compra: c.NUMERO, saldo: nuevo, pendienteZelle: redondear_(z.pendiente - monto) };
  });
}

/* ───────────── v3.5: traslados entre cuentas y movimientos por cuenta ───────────── */

/**
 * Traslado entre dos cuentas de la empresa (también $ ↔ Bs). d: {fecha, origenId, montoOrigen, destinoId, montoDestino, bcv, referencia, observacion}
 * La tasa del cambio = Bs ÷ $. La diferencia contra la BCV (en $) queda para el diferencial cambiario: positiva = se ganó.
 */
function registrarTrasladoCuenta(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  d = d || {};
  const cs = cuentasBanco_();
  const o = cs.find(function (c) { return c.id === num_(d.origenId); }), t = cs.find(function (c) { return c.id === num_(d.destinoId); });
  if (!o || !t) throw new Error('Elige la cuenta de origen y la de destino.');
  if (o.id === t.id) throw new Error('El origen y el destino deben ser cuentas distintas.');
  if (!o.activa || !t.activa) throw new Error('La cuenta ' + (!o.activa ? o.nombre : t.nombre) + ' está inactiva.');
  [o, t].forEach(function (c) { if (c.zona && !visibleZona_(ses, c.zona)) throw new Error('No tienes acceso a las cuentas de ' + nombreZona_(c.zona) + '.'); });
  const mo = redondear_(num_(d.montoOrigen));
  const md = o.moneda === t.moneda && !(num_(d.montoDestino) > 0) ? mo : redondear_(num_(d.montoDestino));
  if (!(mo > 0) || !(md > 0)) throw new Error('Indica el monto que sale y el que entra.');
  const fecha = fechaDia_(d.fecha);
  if (esFutura_(fecha)) throw new Error('La fecha no puede ser futura.');
  const bcv = num_(d.bcv) || tasaActual_().bcv || tasaActual_().usada;
  let tasa = '', usd = 0, dif = 0;
  if (o.moneda !== t.moneda) {
    tasa = o.moneda === 'USD' ? redondear_(md / mo, 4) : redondear_(mo / md, 4);
    usd = o.moneda === 'USD' ? mo : md;
    // USD → Bs: lo recibido en Bs a la BCV menos los $ que salieron. Bs → USD: los $ recibidos menos los Bs que salieron a la BCV.
    dif = bcv ? (o.moneda === 'USD' ? redondear_(md / bcv - mo) : redondear_(md - mo / bcv)) : 0;
  } else usd = o.moneda === 'USD' ? mo : (bcv ? redondear_(mo / bcv) : 0);
  return conLock_(function () {
    const id = Repo.siguiente('TRASLADO_CUENTA');
    const numero = correlativo_('TC', codigoZona_(o.zona || t.zona || 'GEN'));
    Repo.insertar('TRASLADOS_CUENTA', [{
      ID: id, NUMERO: numero, FECHA: fecha, ORIGEN_ID: o.id, ORIGEN: o.nombre, MONEDA_ORIGEN: o.moneda, MONTO_ORIGEN: mo,
      DESTINO_ID: t.id, DESTINO: t.nombre, MONEDA_DESTINO: t.moneda, MONTO_DESTINO: md, TASA: tasa, BCV: bcv || '', MONTO_USD: usd, DIFERENCIA_USD: dif || '',
      REFERENCIA: txt_(d.referencia).toUpperCase(), OBSERVACION: txt_(d.observacion), ESTADO: 'ACTIVO', USUARIO: ses.usuario, CREADO: new Date(),
    }]);
    auditar_(ses, 'BANCOS', 'TRASLADO', numero, { origen: o.nombre, montoOrigen: mo, destino: t.nombre, montoDestino: md, tasa: tasa, bcv: bcv, diferencia: dif });
    return { id: id, numero: numero, tasa: tasa, diferencia: dif };
  });
}

function anularTrasladoCuenta(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const x = Repo.buscar('TRASLADOS_CUENTA', 'ID', num_(id));
    if (!x || txt_(x.ESTADO) !== 'ACTIVO') throw new Error('El traslado no existe o ya está anulado.');
    exigirNoConciliado_(['TC:' + num_(x.ID) + ':O', 'TC:' + num_(x.ID) + ':D']);
    Repo.actualizar('TRASLADOS_CUENTA', x._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: txt_(motivo) });
    auditar_(ses, 'BANCOS', 'ANULAR_TRASLADO', txt_(x.NUMERO), { motivo: txt_(motivo) });
    return { numero: txt_(x.NUMERO) };
  });
}

/** Día yyyy-mm-dd de una fecha o de un texto que ya viene así (sin correrlo por la zona horaria). */
function isoDia_(v) {
  if (!v) return '';
  if (!(v instanceof Date) && /^\d{4}-\d{2}-\d{2}/.test(txt_(v))) return txt_(v).slice(0, 10);
  return diaISO_(v);
}

function visibleZona_(ses, zona) {
  return esAdmin_(ses) || sedes_().some(function (s) { return s.zona === zona && tieneSede_(ses, s.codigo); });
}

/** Cuentas que el usuario puede ver (las de sus zonas y las de todas las zonas). */
function cuentasVisibles_(ses) {
  return cuentasBanco_().filter(function (c) { return !c.zona || visibleZona_(ses, c.zona); });
}

/**
 * Todos los movimientos de dinero de las cuentas, en la moneda de cada cuenta: {cuentaId, fecha (iso), orden, tipo, documento, detalle, monto (+ entra, − sale)}.
 * Entradas: cobros de clientes que la cuenta recibe (Zelle, USDT, pago móvil, transferencia), lotes de punto de venta conciliados, efectivo
 * trasladado desde la caja, desembolsos de préstamos recibidos, cobros de préstamos dados y traslados que llegan.
 * Salidas: pagos a proveedores, pagos de gastos (incluye delivery y motorizados), pagos y desembolsos de préstamos y traslados que salen.
 */
function movimientosCuentas_(ids) {
  const cs = cuentasBanco_().filter(function (c) { return !ids || ids.indexOf(c.id) >= 0; });
  const porId = {};
  cs.forEach(function (c) { porId[c.id] = c; });
  const L = [];
  // extra: {clave (única del movimiento, para conciliarlo), conc (tilde guardado en la propia hoja), ref}
  const add = function (id, f, tipo, doc, det, monto, moneda, extra) {
    const c = porId[num_(id)];
    if (!c || !monto) return;
    if (moneda && moneda !== c.moneda) return;
    extra = extra || {};
    L.push({ cuentaId: c.id, fecha: isoDia_(f), orden: (fecha_(f) || new Date(0)).getTime(), tipo: tipo, documento: txt_(doc), detalle: txt_(det), monto: redondear_(monto),
      clave: extra.clave || '', conc: extra.conc, ref: txt_(extra.ref) });
  };
  Repo.filas('TRASLADOS_CUENTA').forEach(function (x) {
    if (txt_(x.ESTADO) !== 'ACTIVO') return;
    add(x.ORIGEN_ID, x.FECHA, 'TRASLADO', x.NUMERO, 'Traslado a ' + txt_(x.DESTINO) + (x.TASA ? ' · tasa ' + num_(x.TASA) : ''), -num_(x.MONTO_ORIGEN), '', { clave: 'TC:' + num_(x.ID) + ':O', ref: x.REFERENCIA });
    add(x.DESTINO_ID, x.FECHA, 'TRASLADO', x.NUMERO, 'Traslado desde ' + txt_(x.ORIGEN) + (x.TASA ? ' · tasa ' + num_(x.TASA) : ''), num_(x.MONTO_DESTINO), '', { clave: 'TC:' + num_(x.ID) + ':D', ref: x.REFERENCIA });
  });
  // Pagos de clientes sin notificar: entran a la cuenta el día del pago, aunque todavía no se sepa a qué nota van.
  if (asegurarPagosSN_(false)) Repo.filas('PAGOS_SN').forEach(function (x) {
    if (txt_(x.ESTADO) === 'ANULADO' || !num_(x.ID)) return;
    add(x.CUENTA_ID, x.FECHA, 'SIN_NOTIFICAR', x.NUMERO, 'Pago sin notificar · ref. ' + txt_(x.REFERENCIA) + (x.BANCO_ORIGEN ? ' · ' + txt_(x.BANCO_ORIGEN) : ''), num_(x.MONTO), txt_(x.MONEDA), { clave: 'PSN:' + num_(x.ID), ref: x.REFERENCIA });
  });
  Repo.filas('LIQUIDACIONES').forEach(function (x) {
    if (txt_(x.ESTADO) === 'ANULADA') return;
    add(x.CUENTA_ID, x.FECHA_LIQUIDACION, 'PUNTO_VENTA', /^CUENTA:/.test(txt_(x.TERMINAL)) ? 'PDV ' + txt_(x.SEDE) : txt_(x.TERMINAL), 'Lote ' + txt_(x.SEDE) + ' ' + isoDia_(x.FECHA_LOTE), num_(x.MONTO_LIQUIDADO), 'BS', { clave: 'LQ:' + num_(x.ID), ref: x.REFERENCIA });
  });
  Repo.filas('CAJA_MOV').forEach(function (x) {
    if (txt_(x.ESTADO) !== 'ACTIVO' || txt_(x.DESTINO) !== 'CAJA_MAYOR') return;
    const entra = txt_(x.TIPO) !== 'INGRESO';
    add(x.CUENTA_ID, x.FECHA, 'CAJA', txt_(x.DOCUMENTO) || 'CAJA ' + txt_(x.SEDE), entra ? 'Efectivo desde la caja de ' + txt_(x.SEDE) : 'Efectivo a la caja de ' + txt_(x.SEDE),
      entra ? num_(x.MONTO) : -num_(x.MONTO), txt_(x.MONEDA), { clave: 'CM:' + num_(x.ID) });
  });
  // Reintegros a clientes enviados desde una cuenta (cambios y devoluciones).
  if (Repo.encabezados('DEVOLUCIONES').indexOf('CUENTA_ID') >= 0) Repo.filas('DEVOLUCIONES').forEach(function (x) {
    if (!num_(x.CUENTA_ID) || !num_(x.REINTEGRO_MONTO)) return;
    add(x.CUENTA_ID, x.FECHA, 'REINTEGRO', x.NUMERO, 'Reintegro a ' + txt_(x.BENEFICIARIO) + (x.BANCO_DESTINO ? ' · ' + txt_(x.BANCO_DESTINO) : '') + ' · ' + txt_(x.NOTA_NUMERO),
      -num_(x.REINTEGRO_MONTO), txt_(x.REINTEGRO_MONEDA), { clave: 'DV:' + num_(x.ID), ref: x.REFERENCIA });
  });
  Repo.filas('CXP_ABONOS').forEach(function (x) {
    if (txt_(x.ESTADO) !== 'ACTIVO' || !num_(x.CUENTA_ID)) return;
    add(x.CUENTA_ID, x.FECHA, 'PROVEEDOR', x.NUMERO, 'Pago a ' + txt_(x.PROVEEDOR), -num_(x.MONTO_MONEDA), txt_(x.MONEDA), { clave: 'CXP:' + num_(x.ID), conc: bool_(x.CONCILIADO), ref: x.REFERENCIA });
  });
  const gastos = {};
  Repo.filas('GASTOS_PAGOS').forEach(function (x) {
    if (txt_(x.ESTADO) !== 'ACTIVO' || !num_(x.CUENTA_ID) || txt_(x.ORIGEN) === 'PRESTAMO') return;
    if (!gastos.cargado) { Repo.filas('GASTOS').forEach(function (g) { gastos[num_(g.ID)] = g; }); gastos.cargado = true; }
    const g = gastos[num_(x.GASTO_ID)] || {};
    add(x.CUENTA_ID, x.FECHA, 'GASTO', txt_(g.NUMERO), txt_(g.CUENTA) + (g.DESCRIPCION ? ' · ' + txt_(g.DESCRIPCION) : ''), -num_(x.MONTO_MONEDA), txt_(x.MONEDA), { clave: 'GP:' + num_(x.ID), conc: bool_(x.CONCILIADO), ref: x.REFERENCIA });
  });
  const prest = {};
  Repo.filas('PRESTAMOS').forEach(function (p) { prest[num_(p.ID)] = p; });
  Repo.filas('PRESTAMOS_MOVS').forEach(function (x) {
    if (txt_(x.ESTADO) !== 'ACTIVO' || !num_(x.CUENTA_ID)) return;
    const p = prest[num_(x.PRESTAMO_ID)] || {}, recibido = txt_(p.TIPO) === 'RECIBIDO', des = txt_(x.TIPO) === 'DESEMBOLSO';
    const entra = recibido ? des : !des;
    const m = num_(x.MONTO_MONEDA) || num_(x.MONTO_USD);
    add(x.CUENTA_ID, x.FECHA, 'PRESTAMO', txt_(p.NUMERO), (des ? 'Desembolso ' : recibido ? 'Pago ' : 'Cobro ') + txt_(p.CONTRAPARTE), entra ? m : -m, txt_(x.MONEDA) || 'USD', { clave: 'PM:' + num_(x.ID), conc: bool_(x.CONCILIADO), ref: x.REFERENCIA });
  });
  // Cobros de clientes: la cuenta que recibe ese método en la zona de la tienda (Zelle: la que coincide con la cuenta escrita).
  const receptoras = cs.filter(function (c) { return c.recibe.length; });
  if (receptoras.length) {
    const met = {};
    metodosPago_().forEach(function (m) { met[m.codigo] = m; });
    Repo.anuales('PAGOS').forEach(function (h) {
      Repo.filas(h).forEach(function (x) {
        if (txt_(x.ESTADO) !== 'ACTIVO') return;
        const m = met[txt_(x.METODO)];
        if (!m || !COBROS_A_CUENTA[m.tipo]) return;
        const zona = zonaDeSede_(txt_(x.SEDE));
        const cands = receptoras.filter(function (c) { return c.recibe.indexOf(m.tipo) >= 0 && (!c.zona || c.zona === zona) && c.moneda === m.moneda; });
        let c = cands[0];
        const escrita = txt_(x.CUENTA).toUpperCase();
        if (escrita && cands.length > 1) c = cands.find(function (k) { return txt_(k.nombre).toUpperCase() === escrita; }) || cands.find(function (k) { return [k.nombre, k.numero, k.alias, k.titular].some(function (v) { v = txt_(v).toUpperCase(); return v && (escrita.indexOf(v) >= 0 || v.indexOf(escrita) >= 0); }); }) || c;
        if (c) add(c.id, x.FECHA, 'COBRO', x.NUMERO, m.nombre + ' · ' + txt_(x.SEDE) + (x.REFERENCIA ? ' · ref. ' + txt_(x.REFERENCIA) : ''), num_(x.MONTO), m.moneda, { clave: 'PG:' + num_(x.ID), ref: x.REFERENCIA });
      });
    });
  }
  return L.sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.orden - b.orden; });
}

/** Saldo de cada cuenta: saldo inicial + movimientos desde la fecha del saldo inicial. */
function saldosCuentas_(cs) {
  const movs = movimientosCuentas_(cs.map(function (c) { return c.id; }));
  const r = {};
  cs.forEach(function (c) { r[c.id] = { saldo: c.saldoInicial, entradasMes: 0, salidasMes: 0, ultimo: '' }; });
  const iniMes = diaISO_(new Date()).slice(0, 8) + '01';
  movs.forEach(function (m) {
    const c = cs.find(function (k) { return k.id === m.cuentaId; }), x = r[m.cuentaId];
    if (c.fechaSaldo && m.fecha < c.fechaSaldo) return;
    x.saldo += m.monto;
    if (m.fecha >= iniMes) { if (m.monto > 0) x.entradasMes += m.monto; else x.salidasMes -= m.monto; }
    x.ultimo = m.fecha;
  });
  Object.keys(r).forEach(function (k) { ['saldo', 'entradasMes', 'salidasMes'].forEach(function (y) { r[k][y] = redondear_(r[k][y]); }); });
  return r;
}

/** Saldos de las cuentas que el usuario ve. */
function saldosBancos(token) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  const cs = cuentasVisibles_(ses).filter(function (c) { return c.activa; });
  const s = saldosCuentas_(cs);
  return cs.map(function (c) {
    return { id: c.id, nombre: c.nombre, tipo: c.tipo, moneda: c.moneda, zona: c.zona, recibe: c.recibe, saldoInicial: c.saldoInicial, fechaSaldo: c.fechaSaldo,
      saldo: s[c.id].saldo, entradasMes: s[c.id].entradasMes, salidasMes: s[c.id].salidasMes, ultimo: s[c.id].ultimo };
  });
}

/** Movimientos de una cuenta entre dos fechas con saldo corrido. f: {cuentaId, desde, hasta} */
function movimientosCuenta(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  f = f || {};
  const c = cuentasVisibles_(ses).find(function (k) { return k.id === num_(f.cuentaId); });
  if (!c) throw new Error('Elige una cuenta.');
  const hoy = diaISO_(new Date());
  const hasta = txt_(f.hasta) || hoy, desde = txt_(f.desde) || hoy.slice(0, 8) + '01';
  let saldo = c.saldoInicial, entradas = 0, salidas = 0;
  const filas = [];
  movimientosCuentas_([c.id]).forEach(function (m) {
    if (c.fechaSaldo && m.fecha < c.fechaSaldo) return;
    if (m.fecha > hasta) return;
    if (m.fecha < desde) { saldo += m.monto; return; }
    if (!filas.length) filas.saldoAnterior = redondear_(saldo);
    saldo += m.monto;
    if (m.monto > 0) entradas += m.monto; else salidas -= m.monto;
    filas.push({ fecha: m.fecha, tipo: m.tipo, documento: m.documento, detalle: m.detalle, entrada: m.monto > 0 ? m.monto : 0, salida: m.monto < 0 ? -m.monto : 0, saldo: redondear_(saldo) });
  });
  const anterior = filas.length ? filas.saldoAnterior : redondear_(saldo);
  return { cuenta: { id: c.id, nombre: c.nombre, moneda: c.moneda, saldoInicial: c.saldoInicial, fechaSaldo: c.fechaSaldo }, desde: desde, hasta: hasta,
    saldoAnterior: anterior, entradas: redondear_(entradas), salidas: redondear_(salidas), saldoFinal: redondear_(saldo), movimientos: filas };
}

/** Traslados entre cuentas. f: {desde, hasta} */
function listarTrasladosCuenta(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  f = f || {};
  const vis = {};
  cuentasVisibles_(ses).forEach(function (c) { vis[c.id] = true; });
  const desde = txt_(f.desde) || '0000', hasta = txt_(f.hasta) || '9999';
  return Repo.filas('TRASLADOS_CUENTA').filter(function (x) {
    const d = isoDia_(x.FECHA);
    return (vis[num_(x.ORIGEN_ID)] || vis[num_(x.DESTINO_ID)]) && d >= desde && d <= hasta;
  }).map(function (x) {
    return { id: num_(x.ID), numero: txt_(x.NUMERO), fecha: diaTxt_(x.FECHA), origen: txt_(x.ORIGEN), monedaOrigen: txt_(x.MONEDA_ORIGEN), montoOrigen: num_(x.MONTO_ORIGEN),
      destino: txt_(x.DESTINO), monedaDestino: txt_(x.MONEDA_DESTINO), montoDestino: num_(x.MONTO_DESTINO), tasa: num_(x.TASA), bcv: num_(x.BCV),
      diferencia: num_(x.DIFERENCIA_USD), referencia: txt_(x.REFERENCIA), observacion: txt_(x.OBSERVACION), estado: txt_(x.ESTADO), usuario: txt_(x.USUARIO),
      motivoAnulacion: txt_(x.MOTIVO_ANULACION) };
  }).reverse();
}
