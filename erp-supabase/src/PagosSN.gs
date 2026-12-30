/**
 * Pagos de clientes sin notificar (v3.7, Entrega 3).
 *
 * El cliente paga por pago móvil, transferencia o Zelle sin avisar. Administración (permiso Bancos) registra el ingreso: suma en la cuenta
 * que lo recibió y queda pendiente. Al cobrar (venta nueva o abono a una nota a crédito), quien está en caja lo valida con el banco que envía,
 * la cuenta que recibe y la referencia, y lo usa como forma de pago: no pasa por la caja (el dinero ya está en el banco).
 * Los Bs se toman a la BCV del día del pago. Lo que sobra queda pendiente para otra nota o pasa a saldo a favor del cliente.
 */

/**
 * Crea las hojas y los métodos de pago de este módulo si todavía no existen (por si no se ha ejecutado instalar después de publicar).
 * Devuelve false si no hay hojas y no se pidió crearlas.
 */
function asegurarPagosSN_(crear) {
  if (Repo.existe('PAGOS_SN') && Repo.existe('PAGOS_SN_USOS')) return true;
  if (!crear) return false;
  const ss = Repo.libro();
  if (Repo.encabezados('NOTAS').indexOf('AJUSTE_CUADRE_USD') < 0) crearTabla_(ss, 'NOTAS', TABLAS.NOTAS, COLUMNAS_TEXTO.NOTAS);
  ['PAGOS_SN', 'PAGOS_SN_USOS'].forEach(function (t) { if (!ss.getSheetByName(t)) crearTabla_(ss, t, TABLAS[t], COLUMNAS_TEXTO[t]); });
  const metCod = Repo.filas('METODOS_PAGO').map(function (m) { return txt_(m.CODIGO); });
  const nuevos = METODOS_INICIALES.filter(function (m) { return m[4] === 'SIN_NOTIFICAR' && metCod.indexOf(m[0]) < 0; });
  if (nuevos.length) {
    Repo.insertar('METODOS_PAGO', nuevos.map(function (m) { return { CODIGO: m[0], NOMBRE: m[1], GRUPO: m[2], MONEDA: m[3], TIPO: m[4], PIDE: m[5], ACTIVO: m[6], ORDEN: m[7] }; }));
    CacheService.getScriptCache().remove('METODOS');
  }
  return true;
}

/** BCV (con su ajuste manual) del día iso yyyy-mm-dd: la última cargada ese día o antes; sin ninguna antes, la primera cargada. */
function tasaBcvDia_(iso) {
  const sh = Repo.hoja('TASAS');
  const n = sh.getLastRow();
  if (n < 2) return 0;
  const v = sh.getRange(2, 1, n - 1, 3).getValues();
  let t = 0, primera = 0;
  v.forEach(function (r) {
    const d = isoDia_(r[0]), x = num_(r[2]) || num_(r[1]);
    if (!(x > 0)) return;
    if (!primera) primera = x;
    if (d && d <= iso) t = x;
  });
  return t || primera;
}

/** Referencia para comparar: solo letras y dígitos, en mayúsculas. */
function normRef_(r) { return txt_(r).toUpperCase().replace(/[^0-9A-Z]/g, ''); }

/** La referencia escrita coincide con la registrada: igual, o una termina en la otra (al menos 4 caracteres: los bancos muestran las últimas cifras). */
function mismaRef_(a, b) {
  a = normRef_(a); b = normRef_(b);
  if (!a || !b) return false;
  if (a === b) return true;
  const corta = a.length < b.length ? a : b, larga = corta === a ? b : a;
  return corta.length >= 4 && larga.slice(-corta.length) === corta;
}
function mismoBanco_(a, b) {
  a = normBusqueda_(a).replace(/[^a-z0-9]/g, ''); b = normBusqueda_(b).replace(/[^a-z0-9]/g, '');
  return !!a && !!b && (a === b || a.indexOf(b) >= 0 || b.indexOf(a) >= 0);
}

function psnTolerancia_() { return num_(config_('PSN_TOLERANCIA_PCT', '2')); }

function psnObj_(x, usos) {
  const moneda = txt_(x.MONEDA) === 'USD' ? 'USD' : 'BS', tasa = num_(x.TASA), saldo = num_(x.SALDO), fecha = isoDia_(x.FECHA);
  const estado = txt_(x.ESTADO);
  const dias = estado === 'PENDIENTE' && fecha ? Math.max(0, Math.round((Date.parse(diaISO_(new Date())) - Date.parse(fecha)) / 86400000)) : 0;
  return {
    id: num_(x.ID), numero: txt_(x.NUMERO), fecha: fecha, zona: txt_(x.ZONA), cuentaId: num_(x.CUENTA_ID), cuenta: txt_(x.CUENTA), moneda: moneda,
    monto: num_(x.MONTO), tasa: tasa, usd: num_(x.MONTO_USD), bancoOrigen: txt_(x.BANCO_ORIGEN), referencia: txt_(x.REFERENCIA), remitente: txt_(x.REMITENTE),
    observacion: txt_(x.OBSERVACION), saldo: saldo, saldoUsd: redondear_(moneda === 'BS' ? (tasa > 0 ? saldo / tasa : 0) : saldo), estado: estado, dias: dias,
    usuario: txt_(x.USUARIO), creado: fechaTxt_(x.CREADO), anuladoPor: txt_(x.ANULADO_POR), motivoAnulacion: txt_(x.MOTIVO_ANULACION),
    usos: (usos || []).map(function (u) {
      return { fecha: fechaTxt_(u.FECHA), destino: txt_(u.DESTINO), documento: txt_(u.DOCUMENTO), sede: txt_(u.SEDE), monto: num_(u.MONTO), usd: num_(u.MONTO_USD),
        estado: txt_(u.ESTADO), usuario: txt_(u.USUARIO), notaId: num_(u.NOTA_ID) };
    }),
  };
}

function usosPagoSN_() {
  const r = {};
  Repo.filas('PAGOS_SN_USOS').forEach(function (u) { const k = num_(u.PAGO_SN_ID); (r[k] = r[k] || []).push(u); });
  return r;
}

/** Registra un pago sin notificar. d: {fecha (yyyy-mm-dd), cuentaId, monto, bancoOrigen, referencia, remitente, observacion}. */
function registrarPagoSN(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  asegurarPagosSN_(true);
  d = d || {};
  const cuenta = cuentasVisibles_(ses).find(function (c) { return c.id === num_(d.cuentaId); });
  if (!cuenta || !cuenta.activa) throw new Error('Elige la cuenta de la empresa que recibió el pago.');
  const hoy = diaISO_(new Date());
  const fecha = isoDia_(d.fecha);
  if (!fecha) throw new Error('Indica la fecha del pago.');
  if (fecha > hoy) throw new Error('La fecha del pago no puede ser futura.');
  const monto = redondear_(num_(d.monto));
  if (!(monto > 0)) throw new Error('Indica el monto recibido.');
  const ref = txt_(d.referencia).toUpperCase(), banco = txt_(d.bancoOrigen).toUpperCase(), remitente = txt_(d.remitente).toUpperCase();
  if (normRef_(ref).length < 4) throw new Error('Escribe la referencia del pago (al menos 4 cifras).');
  if (cuenta.moneda === 'BS' && !banco) throw new Error('Indica el banco desde el que transfirió el cliente.');
  if (cuenta.moneda === 'USD' && !banco && !remitente) throw new Error('Indica el banco o el nombre de quien envió el Zelle.');
  const tasa = tasaBcvDia_(fecha);
  if (!(tasa > 0)) throw new Error('No hay tasa BCV cargada para calcular el equivalente.');
  return conLock_(function () {
    // Sin duplicados: la misma referencia en la misma cuenta ya registrada, o ya cobrada en una nota.
    const dup = Repo.filas('PAGOS_SN').find(function (x) { return num_(x.CUENTA_ID) === cuenta.id && txt_(x.ESTADO) !== 'ANULADO' && mismaRef_(x.REFERENCIA, ref) && normRef_(x.REFERENCIA).length === normRef_(ref).length; });
    if (dup) throw new Error('Ese pago ya está registrado: ' + dup.NUMERO + ' (referencia ' + dup.REFERENCIA + ').');
    const cobrado = [];
    Repo.anuales('PAGOS').slice(-2).forEach(function (h) {
      Repo.filas(h).forEach(function (p) {
        if (txt_(p.ESTADO) === 'ACTIVO' && txt_(p.MONEDA) === cuenta.moneda && normRef_(p.REFERENCIA).length >= 6 && normRef_(p.REFERENCIA) === normRef_(ref)) cobrado.push(txt_(p.NUMERO));
      });
    });
    if (cobrado.length) throw new Error('Esa referencia ya se cobró en ' + cobrado.join(', ') + '. Revisa antes de registrarla como pago sin notificar.');
    const id = Repo.siguiente('PAGO_SN');
    const fila = {
      ID: id, NUMERO: 'PSN-' + ('000000' + id).slice(-6), FECHA: fechaDia_(fecha), ZONA: cuenta.zona, CUENTA_ID: cuenta.id, CUENTA: cuenta.nombre, MONEDA: cuenta.moneda,
      MONTO: monto, TASA: tasa, MONTO_USD: redondear_(cuenta.moneda === 'BS' ? monto / tasa : monto), BANCO_ORIGEN: banco, REFERENCIA: ref, REMITENTE: remitente,
      OBSERVACION: txt_(d.observacion), SALDO: monto, ESTADO: 'PENDIENTE', USUARIO: ses.usuario, CREADO: new Date(),
    };
    Repo.insertar('PAGOS_SN', [fila]);
    auditar_(ses, 'BANCOS', 'PAGO_SN', fila.NUMERO, { cuenta: cuenta.nombre, monto: monto, moneda: cuenta.moneda, fecha: fecha, referencia: ref, banco: banco });
    return psnObj_(fila);
  });
}

/** Lista de pagos sin notificar. f: {estado: PENDIENTE (por defecto) | CRUZADO | ANULADO | TODOS, desde, hasta, q}. */
function listarPagosSN(token, f) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['bancos', 'caja', 'cxc']);
  asegurarPagosSN_(true);
  f = f || {};
  const estado = txt_(f.estado) || 'PENDIENTE', q = normRef_(f.q), qb = normBusqueda_(f.q);
  const usos = usosPagoSN_();
  const l = Repo.filas('PAGOS_SN').filter(function (x) {
    if (!num_(x.ID)) return false;
    if (estado !== 'TODOS' && txt_(x.ESTADO) !== estado) return false;
    if (txt_(x.ZONA) && !visibleZona_(ses, txt_(x.ZONA))) return false;
    const d = isoDia_(x.FECHA);
    if (f.desde && d < f.desde) return false;
    if (f.hasta && d > f.hasta) return false;
    if (q && normRef_(x.REFERENCIA).indexOf(q) < 0 && normRef_(x.NUMERO).indexOf(q) < 0 &&
      [x.BANCO_ORIGEN, x.REMITENTE, x.CUENTA].every(function (v) { return normBusqueda_(v).indexOf(qb) < 0; })) return false;
    return true;
  }).map(function (x) { return psnObj_(x, usos[num_(x.ID)]); });
  l.sort(function (a, b) { return estado === 'PENDIENTE' ? (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id) : b.id - a.id; });
  return { lista: l.slice(0, 500), toleranciaPct: psnTolerancia_(), diasAviso: num_(config_('PSN_DIAS_AVISO', '3')), puedeRegistrar: puede_(ses, 'bancos') };
}

/**
 * Busca un pago pendiente para usarlo en un cobro. q: {cuentaId, banco (que envía), referencia}.
 * Devuelve los pagos que coinciden (normalmente uno). Si la referencia ya se usó o se anuló, lo dice.
 */
function buscarPagoSN(token, q) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['caja', 'cxc']);
  asegurarPagosSN_(true);
  q = q || {};
  const cuentaId = num_(q.cuentaId), ref = txt_(q.referencia), banco = txt_(q.banco);
  if (!cuentaId) throw new Error('Elige la cuenta de la empresa que recibió el pago.');
  if (normRef_(ref).length < 4) throw new Error('Escribe la referencia del pago (al menos 4 cifras).');
  const cuenta = cuentasBanco_().find(function (c) { return c.id === cuentaId; });
  if (cuenta && cuenta.moneda === 'BS' && !banco) throw new Error('Indica el banco desde el que transfirió el cliente.');
  const usos = usosPagoSN_();
  const cands = Repo.filas('PAGOS_SN').filter(function (x) {
    if (num_(x.CUENTA_ID) !== cuentaId || !mismaRef_(x.REFERENCIA, ref)) return false;
    if (!banco) return true;
    return mismoBanco_(x.BANCO_ORIGEN, banco) || mismoBanco_(x.REMITENTE, banco);
  });
  const pend = cands.filter(function (x) { return txt_(x.ESTADO) === 'PENDIENTE' && num_(x.SALDO) > TOL_COBRO; });
  if (pend.length) return pend.map(function (x) { return psnObj_(x, usos[num_(x.ID)]); });
  const usado = cands.find(function (x) { return txt_(x.ESTADO) === 'CRUZADO'; });
  if (usado) {
    const docs = (usos[num_(usado.ID)] || []).filter(function (u) { return txt_(u.ESTADO) === 'ACTIVO'; }).map(function (u) { return txt_(u.DOCUMENTO); });
    throw new Error('El pago ' + usado.NUMERO + ' (ref. ' + usado.REFERENCIA + ') ya se usó completo' + (docs.length ? ' en ' + docs.join(', ') : '') + '.');
  }
  const anulado = cands.find(function (x) { return txt_(x.ESTADO) === 'ANULADO'; });
  if (anulado) throw new Error('El pago ' + anulado.NUMERO + ' (ref. ' + anulado.REFERENCIA + ') fue anulado por administración.');
  throw new Error('No hay un pago sin notificar registrado con esa cuenta, banco y referencia. Pide a administración que lo registre.');
}

/** Pasa lo que queda de un pago sin notificar a saldo a favor del cliente. d: {id, clienteId, sede, monto (en la moneda del pago; por defecto todo el saldo)}. */
function pagoSNaFavor(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'cxc');
  asegurarPagosSN_(true);
  d = d || {};
  const sede = txt_(d.sede);
  exigirSede_(ses, sede);
  return conLock_(function () {
    const x = Repo.buscar('PAGOS_SN', 'ID', num_(d.id));
    if (!x || txt_(x.ESTADO) !== 'PENDIENTE') throw new Error('Ese pago sin notificar ya no está pendiente.');
    if (txt_(x.ZONA) && !visibleZona_(ses, txt_(x.ZONA))) throw new Error('Ese pago es de otra zona.');
    const c = clienteFila_(d.clienteId);
    const saldo = num_(x.SALDO), monto = d.monto === undefined || d.monto === '' ? saldo : redondear_(num_(d.monto));
    if (!(monto > 0)) throw new Error('Indica el monto que pasa a saldo a favor.');
    if (monto > saldo + TOL_COBRO) throw new Error('Al pago ' + x.NUMERO + ' solo le quedan ' + (txt_(x.MONEDA) === 'BS' ? 'Bs ' : '$ ') + saldo.toFixed(2) + '.');
    const usd = redondear_(txt_(x.MONEDA) === 'BS' ? monto / num_(x.TASA) : monto);
    moverSaldoFavor_(ses, c.ID, usd, 'PAGO_SN', x.NUMERO, 'Pago sin notificar ref. ' + txt_(x.REFERENCIA), { sede: sede });
    gastarPagoSN_(ses, x, monto, usd, { destino: 'SALDO_FAVOR', documento: x.NUMERO, sede: sede, clienteId: num_(c.ID) });
    auditar_(ses, 'CXC', 'PAGO_SN_A_FAVOR', x.NUMERO, { cliente: num_(c.ID), monto: monto, usd: usd });
    return { numero: x.NUMERO, usd: usd, cliente: txt_(c.NOMBRE) };
  });
}

/** Anula un pago sin notificar mal registrado (solo si no se ha usado). */
function anularPagoSN(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'bancos');
  asegurarPagosSN_(true);
  motivo = txt_(motivo);
  if (motivo.length < 5) throw new Error('Escribe el motivo de la anulación.');
  return conLock_(function () {
    const x = Repo.buscar('PAGOS_SN', 'ID', num_(id));
    if (!x || txt_(x.ESTADO) === 'ANULADO') throw new Error('Ese pago ya está anulado.');
    const usos = Repo.buscarTodos('PAGOS_SN_USOS', 'PAGO_SN_ID', num_(id)).filter(function (u) { return txt_(u.ESTADO) === 'ACTIVO'; });
    exigirNoConciliado_(['PSN:' + num_(x.ID)]);
    if (usos.length) throw new Error('No se puede anular: ya se usó en ' + usos.map(function (u) { return txt_(u.DOCUMENTO); }).join(', ') + '. Anula primero esos cobros.');
    Repo.actualizar('PAGOS_SN', x._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: motivo });
    auditar_(ses, 'BANCOS', 'ANULAR_PAGO_SN', x.NUMERO, { motivo: motivo });
    return { numero: x.NUMERO };
  });
}

/** Descuenta monto (en la moneda del pago) del saldo del pago sin notificar x y deja la traza del uso. */
function gastarPagoSN_(ses, x, monto, usd, u) {
  let saldo = redondear_(num_(x.SALDO) - monto);
  if (saldo < TOL_COBRO) saldo = 0;
  Repo.actualizar('PAGOS_SN', x._fila, { SALDO: saldo, ESTADO: saldo > 0 ? 'PENDIENTE' : 'CRUZADO' });
  x.SALDO = saldo;
  Repo.insertar('PAGOS_SN_USOS', [{ ID: Repo.siguiente('PAGO_SN_USO'), PAGO_SN_ID: num_(x.ID), FECHA: new Date(), DESTINO: u.destino, NOTA_ID: u.notaId || '',
    DOCUMENTO: u.documento, SEDE: u.sede, CLIENTE_ID: u.clienteId || '', MONTO: redondear_(monto), MONTO_USD: redondear_(usd, 4), ESTADO: 'ACTIVO', USUARIO: ses.usuario }]);
}

/** Línea de cobro con un pago sin notificar: valida que siga pendiente y alcance, y toma su tasa (la BCV del día del pago). */
function lineaPagoSN_(o, p, m) {
  const x = Repo.buscar('PAGOS_SN', 'ID', num_(p.psnId));
  if (!x) throw new Error('Pago sin notificar: elige el pago validado con su banco, cuenta y referencia.');
  if (txt_(x.ESTADO) !== 'PENDIENTE') throw new Error('El pago ' + x.NUMERO + ' ya no está pendiente.');
  if ((txt_(x.MONEDA) === 'USD' ? 'USD' : 'BS') !== m.moneda) throw new Error('El pago ' + x.NUMERO + ' es en ' + (m.moneda === 'BS' ? 'dólares' : 'bolívares') + '.');
  if (o.monto > num_(x.SALDO) + TOL_COBRO) throw new Error('Al pago ' + x.NUMERO + ' solo le quedan ' + (m.moneda === 'BS' ? 'Bs ' : '$ ') + num_(x.SALDO).toFixed(2) + '.');
  const t = num_(x.TASA);
  Object.assign(o, { tasa: m.moneda === 'BS' ? t : o.tasa, usd: m.moneda === 'BS' ? o.monto / t : o.monto, referencia: txt_(x.REFERENCIA), banco: txt_(x.BANCO_ORIGEN),
    cuenta: txt_(x.CUENTA), remitente: txt_(x.REMITENTE), psnId: num_(x.ID), psnNumero: txt_(x.NUMERO), sinCaja: true });
  return o;
}

/** Tras insertar los pagos de un documento: descuenta los pagos sin notificar usados. */
function consumirPagosSN_(ses, pagos, nota) {
  const usados = pagos.filter(function (p) { return p.psnId; });
  if (!usados.length) return;
  const porId = {};
  usados.forEach(function (p) { porId[p.psnId] = porId[p.psnId] || { monto: 0, usd: 0 }; porId[p.psnId].monto += p.monto; porId[p.psnId].usd += p.usd; });
  Object.keys(porId).forEach(function (id) {
    const x = Repo.buscar('PAGOS_SN', 'ID', num_(id));
    if (porId[id].monto > num_(x.SALDO) + TOL_COBRO) throw new Error('Al pago ' + x.NUMERO + ' solo le quedan ' + num_(x.SALDO).toFixed(2) + '.');
    gastarPagoSN_(ses, x, porId[id].monto, porId[id].usd, { destino: 'NOTA', notaId: nota.ID, documento: nota.NUMERO, sede: nota.SEDE, clienteId: nota.CLIENTE_ID });
  });
}

/** Al anular una nota: los pagos sin notificar que la cobraron vuelven a quedar pendientes. */
function revertirPagosSN_(ses, numero) {
  if (!asegurarPagosSN_(false)) return;
  Repo.buscarTodos('PAGOS_SN_USOS', 'DOCUMENTO', txt_(numero)).forEach(function (u) {
    if (txt_(u.ESTADO) !== 'ACTIVO' || txt_(u.DESTINO) !== 'NOTA') return;
    const x = Repo.buscar('PAGOS_SN', 'ID', num_(u.PAGO_SN_ID));
    if (x) Repo.actualizar('PAGOS_SN', x._fila, { SALDO: redondear_(num_(x.SALDO) + num_(u.MONTO)), ESTADO: 'PENDIENTE' });
    Repo.actualizar('PAGOS_SN_USOS', u._fila, { ESTADO: 'ANULADO' });
    auditar_(ses, 'BANCOS', 'PAGO_SN_DEVUELTO', x ? x.NUMERO : '', { nota: numero, monto: num_(u.MONTO) });
  });
}

/**
 * «Cuadrar»: cierra el cobro con lo recibido cuando la diferencia es pequeña (hasta PSN_TOLERANCIA_PCT % del total) y se cobra con un pago sin notificar.
 * dif = lo que falta (+) o lo que sobra (−) en $. Devuelve el ajuste: + se cobró menos que la nota, − se cobró más.
 */
function ajusteCuadre_(pagos, total, dif) {
  const usdPsn = pagos.filter(function (p) { return p.psnId; }).reduce(function (s, p) { return s + p.usd; }, 0);
  if (!(usdPsn > 0)) throw new Error('«Cuadrar» solo se usa al cobrar con un pago sin notificar.');
  const pct = psnTolerancia_(), tope = redondear_(total * pct / 100);
  if (Math.abs(dif) > tope + TOL_COBRO) {
    throw new Error('La diferencia ($ ' + Math.abs(dif).toFixed(2) + ') supera el ' + pct + ' % que se puede cuadrar ($ ' + tope.toFixed(2) + '). ' +
      (dif > 0 ? 'Completa el pago o déjalo a crédito.' : 'Usa menos del pago: lo que sobre queda para otra nota o como saldo a favor.'));
  }
  if (dif < 0 && -dif > usdPsn + TOL_COBRO) throw new Error('Lo que sobra no viene del pago sin notificar: da el vuelto o déjalo como saldo a favor.');
  return redondear_(dif);
}
