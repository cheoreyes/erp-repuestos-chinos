/**
 * ERP Repuestos Chinos v2 — Caja (Fase 3): una caja por cajero y por día.
 * Apertura con fondo contado por billetes ($ y Bs), cobros asociados a la caja abierta, egresos,
 * cierre con arqueo (solo efectivo) y revisión de los cierres con diferencia.
 *
 * Efectivo esperado por moneda = fondo + cobros en efectivo − vueltos entregados − egresos − devoluciones.
 */

const MONEDAS_CAJA = ['USD', 'BS'];
const TOL_CAJA = 0.009;

function diaISO_(d) { d = fecha_(d); return d ? Utilities.formatDate(d, zona_(), 'yyyy-MM-dd') : ''; }

/** Billetes que se cuentan, desde CONFIG. */
function denominaciones_() {
  const lee = function (clave, def) {
    return txt_(config_(clave, def)).split(',').map(function (x) { return num_(x.trim()); })
      .filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
  };
  return { USD: lee('CAJA_DENOM_USD', '1,2,5,10,20,50,100'), BS: lee('CAJA_DENOM_BS', '10,20,50,100,200,500') };
}

/**
 * Valida un conteo {USD: {"20": 3, otros: 1.5}, BS: {...}} y devuelve el detalle limpio y los totales.
 * "otros" es un monto libre (monedas o billetes que no están en la lista).
 */
function contarEfectivo_(conteo) {
  conteo = conteo || {};
  const den = denominaciones_();
  const det = {}, tot = {};
  MONEDAS_CAJA.forEach(function (m) {
    const c = conteo[m] || {};
    det[m] = {}; tot[m] = 0;
    den[m].forEach(function (d) {
      const q = num_(c[String(d)]);
      if (q < 0 || Math.floor(q) !== q) throw new Error('Cantidad de billetes inválida (' + (m === 'USD' ? '$ ' : 'Bs ') + d + ').');
      if (q) { det[m][String(d)] = q; tot[m] += q * d; }
    });
    const otros = redondear_(num_(c.otros));
    if (otros < 0) throw new Error('El monto en "otros" no puede ser negativo.');
    if (otros) { det[m].otros = otros; tot[m] += otros; }
    tot[m] = redondear_(tot[m]);
  });
  return { det: det, USD: tot.USD, BS: tot.BS };
}

/** Caja abierta de una tienda: hay una sola por tienda y por día, y en ella cobran todos los usuarios de la tienda. */
function cajaAbiertaSede_(sede) {
  return Repo.buscarTodos('CAJAS', 'SEDE', txt_(sede)).filter(function (c) { return c.ESTADO === 'ABIERTA'; })
    .sort(function (a, b) { return num_(a.ID) - num_(b.ID); })[0] || null;
}

/** Tienda con la que trabaja el usuario: la indicada (si tiene acceso) o la primera de las suyas. */
function sedeCaja_(ses, sede) {
  sede = txt_(sede);
  if (sede) { exigirSede_(ses, sede); return sede; }
  const s = sedes_().find(function (x) { return x.activa && tieneSede_(ses, x.codigo); });
  if (!s) throw new Error('No tienes tiendas asignadas.');
  return s.codigo;
}

/** Cajas abiertas de las tiendas del usuario: {sede: resumen}. */
function cajasDelUsuario_(ses) {
  const r = {};
  Repo.filas('CAJAS').forEach(function (c) {
    if (c.ESTADO !== 'ABIERTA' || !tieneSede_(ses, txt_(c.SEDE))) return;
    const k = txt_(c.SEDE);
    if (!r[k] || num_(c.ID) < r[k].id) r[k] = cajaResumen_(c);
  });
  return r;
}

/** Quién cerró la caja (o quién la abrió, en los cierres viejos). */
function cerroCaja_(c) { return txt_(c.CERRADA_POR) || txt_(c.USUARIO); }

function caja_(id) {
  const c = Repo.buscar('CAJAS', 'ID', num_(id));
  if (!c) throw new Error('La caja no existe.');
  return c;
}

/** Datos mínimos de la caja abierta para la barra y el punto de venta. */
function cajaResumen_(c) {
  if (!c) return null;
  return { id: num_(c.ID), numero: txt_(c.NUMERO), sede: txt_(c.SEDE), apertura: fechaTxt_(c.FECHA_APERTURA),
    deHoy: diaISO_(c.FECHA_APERTURA) === diaISO_(new Date()), usuario: txt_(c.USUARIO) };
}

/**
 * La caja con la que se cobra en una tienda. Exige el permiso, una caja abierta en esa tienda y que sea de hoy.
 */
function exigirCaja_(ses, sede) {
  if (!puede_(ses, 'caja')) throw new Error('Para cobrar necesitas el permiso de caja. Pídeselo al administrador.');
  const faltan = tasaActual_().faltan;
  if (faltan.length) throw new Error('TASAS|Antes de vender hay que cargar las tasas del día: ' + faltan.join(', ') + '.');
  const c = cajaAbiertaSede_(sede);
  if (!c) throw new Error('Abre la caja de ' + sede + ' para cobrar (menú Caja).');
  if (diaISO_(c.FECHA_APERTURA) !== diaISO_(new Date())) throw new Error('La caja ' + c.NUMERO + ' es del ' + diaTxt_(c.FECHA_APERTURA) + ': ciérrala y abre la de hoy.');
  return c;
}

/** Cálculo del efectivo esperado y resumen de los demás métodos de una caja. */
function estadoCaja_(c) {
  const id = num_(c.ID);
  const metodos = {};
  metodosPago_().forEach(function (m) { metodos[m.codigo] = m; });
  const efectivo = { USD: 0, BS: 0 }, vueltos = { USD: 0, BS: 0 }, egresos = { USD: 0, BS: 0 }, devoluciones = { USD: 0, BS: 0 }, ingresos = { USD: 0, BS: 0 };
  const porMetodo = {};
  const pagos = pagosDe_('CAJA_ID', id).filter(function (p) { return p.ESTADO === 'ACTIVO'; });
  pagos.forEach(function (p) {
    const m = metodos[txt_(p.METODO)] || { nombre: txt_(p.METODO), tipo: '', moneda: txt_(p.MONEDA) };
    const k = txt_(p.METODO);
    const x = porMetodo[k] = porMetodo[k] || { metodo: k, nombre: m.nombre, moneda: txt_(p.MONEDA) === 'BS' ? 'BS' : 'USD', efectivo: m.tipo === 'EFECTIVO', retencion: m.tipo === 'RETENCION', monto: 0, usd: 0, n: 0 };
    x.monto += num_(p.MONTO); x.usd += num_(p.MONTO_USD); x.n++;
    if (m.tipo === 'EFECTIVO') efectivo[x.moneda] += num_(p.MONTO);
  });
  Repo.buscarTodos('NOTAS', 'CAJA_ID', id).forEach(function (n) {
    if (n.ESTADO === 'ANULADA' || txt_(n.VUELTO_DESTINO) !== 'ENTREGADO' || !(num_(n.VUELTO_USD) > 0)) return;
    if (txt_(n.VUELTO_MONEDA) === 'BS') vueltos.BS += num_(n.VUELTO_USD) * num_(n.TASA); else vueltos.USD += num_(n.VUELTO_USD);
  });
  const movs = Repo.buscarTodos('CAJA_MOV', 'CAJA_ID', id);
  const post = { USD: 0, BS: 0 };
  movs.forEach(function (m) {
    if (m.ESTADO !== 'ACTIVO') return;
    if (m.TIPO === 'EGRESO_POST') { post[txt_(m.MONEDA)] += num_(m.MONTO); return; }
    // El ajuste de apertura ya está en el fondo contado: solo queda como registro.
    if (m.TIPO === 'AJUSTE') return;
    if (m.TIPO === 'INGRESO') { ingresos[txt_(m.MONEDA)] += num_(m.MONTO); return; }
    (m.TIPO === 'DEVOLUCION' ? devoluciones : egresos)[txt_(m.MONEDA)] += num_(m.MONTO);
  });
  const fondo = { USD: num_(c.FONDO_USD), BS: num_(c.FONDO_BS) };
  const esperado = {};
  MONEDAS_CAJA.forEach(function (k) {
    efectivo[k] = redondear_(efectivo[k]); vueltos[k] = redondear_(vueltos[k]); egresos[k] = redondear_(egresos[k]); devoluciones[k] = redondear_(devoluciones[k]);
    ingresos[k] = redondear_(ingresos[k]);
    esperado[k] = redondear_(fondo[k] + efectivo[k] + ingresos[k] - vueltos[k] - egresos[k] - devoluciones[k]);
  });
  return {
    fondo: fondo, efectivo: efectivo, vueltos: vueltos, egresos: egresos, devoluciones: devoluciones, ingresos: ingresos, esperado: esperado,
    postCierre: { USD: redondear_(post.USD), BS: redondear_(post.BS) },
    metodos: Object.keys(porMetodo).map(function (k) { const x = porMetodo[k]; x.monto = redondear_(x.monto); x.usd = redondear_(x.usd); return x; })
      .sort(function (a, b) { return b.usd - a.usd; }),
    cobros: pagos.length,
    movimientos: movs.map(function (m) {
      return { id: num_(m.ID), fecha: fechaTxt_(m.FECHA), tipo: txt_(m.TIPO), moneda: txt_(m.MONEDA), monto: num_(m.MONTO), motivo: txt_(m.MOTIVO),
        documento: txt_(m.DOCUMENTO), usuario: txt_(m.USUARIO), estado: txt_(m.ESTADO), destino: txt_(m.DESTINO), proveedor: txt_(m.PROVEEDOR), cuenta: txt_(m.CUENTA),
        autorizo: txt_(m.AUTORIZO) };
    }),
  };
}

function cajaObj_(c) {
  const parse = function (v) { try { return v ? JSON.parse(v) : null; } catch (e) { return null; } };
  return {
    id: num_(c.ID), numero: txt_(c.NUMERO), sede: txt_(c.SEDE), usuario: txt_(c.USUARIO), cerradaPor: txt_(c.CERRADA_POR), apertura: fechaTxt_(c.FECHA_APERTURA),
    dia: diaTxt_(c.FECHA_APERTURA), deHoy: diaISO_(c.FECHA_APERTURA) === diaISO_(new Date()), estado: txt_(c.ESTADO),
    fondo: { USD: num_(c.FONDO_USD), BS: num_(c.FONDO_BS) }, fondoDet: parse(c.FONDO_DET),
    cierre: fechaTxt_(c.FECHA_CIERRE), conteoDet: parse(c.CONTEO_DET),
    esperado: { USD: num_(c.ESPERADO_USD), BS: num_(c.ESPERADO_BS) }, contado: { USD: num_(c.CONTADO_USD), BS: num_(c.CONTADO_BS) },
    diferencia: { USD: num_(c.DIF_USD), BS: num_(c.DIF_BS) }, conDiferencia: Math.abs(num_(c.DIF_USD)) > TOL_CAJA || Math.abs(num_(c.DIF_BS)) > TOL_CAJA,
    observacion: txt_(c.OBSERVACION), resumen: parse(c.RESUMEN), revisadaPor: txt_(c.REVISADA_POR), fechaRevision: fechaTxt_(c.FECHA_REVISION),
    comentarioRevision: txt_(c.COMENTARIO_REVISION), correcciones: parse(c.CORRECCIONES) || [],
    apertura2: txt_(c.APERTURA_ESPERADO_USD) === '' ? null : { esperado: { USD: num_(c.APERTURA_ESPERADO_USD), BS: num_(c.APERTURA_ESPERADO_BS) },
      diferencia: { USD: num_(c.APERTURA_DIF_USD), BS: num_(c.APERTURA_DIF_BS) }, observacion: txt_(c.APERTURA_OBS), autorizo: txt_(c.AUTORIZO_APERTURA) },
    autorizoCierre: txt_(c.AUTORIZO_CIERRE),
  };
}

function puedeVerCaja_(ses, c) {
  if (mismoUsuario_(c.USUARIO, ses.usuario) || mismoUsuario_(c.CERRADA_POR, ses.usuario)) return true;
  if (puede_(ses, 'caja') && tieneSede_(ses, txt_(c.SEDE))) return true;
  return puede_(ses, 'caja_supervisar') && visibleSede_(ses, txt_(c.SEDE));
}

/* ───────────── Operaciones del cajero ───────────── */

/** La caja de la tienda: la abierta con su estado al momento, o null; más los billetes que se cuentan. */
function miCaja(token, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'caja');
  const c = cajaAbiertaSede_(sedeCaja_(ses, sede));
  const r = { denominaciones: denominaciones_(), caja: null, ultimoCierre: null, faltanTasas: tasaActual_().faltan };
  if (c) { r.caja = cajaObj_(c); r.caja.estadoActual = estadoCaja_(c); }
  else r.ultimoCierre = ultimoCierreObj_(ultimoCierre_(sedeCaja_(ses, sede)));
  if (r.caja) r.caja.autorizar = !r.caja.deHoy && !puede_(ses, 'descuento_autorizar');
  return r;
}

/** Última caja cerrada de una tienda (la que entrega el efectivo a la siguiente apertura). */
function ultimoCierre_(sede) {
  return Repo.buscarTodos('CAJAS', 'SEDE', txt_(sede)).filter(function (c) { return c.ESTADO === 'CERRADA'; })
    .sort(function (a, b) { return num_(b.ID) - num_(a.ID); })[0] || null;
}

/** Lo contado al cierre anterior, menos lo que salió después del cierre: es lo que debe haber al abrir. */
function ultimoCierreObj_(c) {
  if (!c) return null;
  const o = cajaObj_(c), e = estadoCaja_(c);
  o.postCierre = e.postCierre;
  o.movimientosPost = e.movimientos.filter(function (m) { return m.tipo === 'EGRESO_POST'; });
  o.esperadoApertura = { USD: redondear_(o.contado.USD - e.postCierre.USD), BS: redondear_(o.contado.BS - e.postCierre.BS) };
  return o;
}

function abrirCaja(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'caja');
  datos = datos || {};
  const sede = txt_(datos.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const conteo = contarEfectivo_(datos.conteo);
  const obs = txt_(datos.observacion);
  const faltan = tasaActual_().faltan;
  if (faltan.length) throw new Error('TASAS|Antes de abrir la caja hay que cargar las tasas del día: ' + faltan.join(', ') + '.');
  return conLock_(function () {
    const ya = cajaAbiertaSede_(sede);
    if (ya) throw new Error('La caja ' + ya.NUMERO + ' de ' + sede + ' ya está abierta (la abrió ' + ya.USUARIO + '). Todos cobran en ella.');
    // El efectivo al abrir debe coincidir con lo contado al cierre anterior (menos lo que salió después del cierre).
    const ant = ultimoCierreObj_(ultimoCierre_(sede));
    let dif = null, aut = null;
    if (ant) {
      dif = { USD: redondear_(conteo.USD - ant.esperadoApertura.USD), BS: redondear_(conteo.BS - ant.esperadoApertura.BS) };
      if (Math.abs(dif.USD) > TOL_CAJA || Math.abs(dif.BS) > TOL_CAJA) {
        // Ajuste de caja: la diferencia queda registrada como sobrante (ingreso) o faltante (egreso, gasto de la tienda), con su motivo,
        // y la autoriza un administrador.
        if (obs.length < 5) throw new Error('DIF_APERTURA|El efectivo no coincide con el cierre de la caja ' + ant.numero + ': escribe el motivo del ajuste de caja.');
        aut = leerAutorizacion_(ses, datos.autorizacion, 'AJUSTE_CAJA');
        if (!aut) throw new Error('DIF_APERTURA|El efectivo no coincide con el cierre de la caja ' + ant.numero + ': un administrador debe autorizar el ajuste de caja.');
      }
    }
    const c = {
      ID: Repo.siguiente('CAJA'), NUMERO: correlativo_('CJ', sede), SEDE: sede, USUARIO: ses.usuario, FECHA_APERTURA: new Date(),
      FONDO_USD: conteo.USD, FONDO_BS: conteo.BS, FONDO_DET: JSON.stringify(conteo.det), ESTADO: 'ABIERTA',
      CAJA_ANTERIOR_ID: ant ? ant.id : '', APERTURA_ESPERADO_USD: ant ? ant.esperadoApertura.USD : '', APERTURA_ESPERADO_BS: ant ? ant.esperadoApertura.BS : '',
      APERTURA_DIF_USD: dif ? dif.USD : '', APERTURA_DIF_BS: dif ? dif.BS : '', APERTURA_OBS: obs, AUTORIZO_APERTURA: aut ? aut.usuario : '',
    };
    Repo.insertar('CAJAS', [c]);
    if (aut) ajustesApertura_(ses, c, dif, obs, aut.usuario);
    gastarAutorizacion_(aut);
    auditar_(ses, 'CAJA', aut ? 'APERTURA_CON_DIFERENCIA' : 'APERTURA', c.NUMERO, { fondoUsd: conteo.USD, fondoBs: conteo.BS, anterior: ant ? ant.numero : '',
      esperado: ant ? ant.esperadoApertura : '', diferencia: dif || '', observacion: obs, autorizo: aut ? aut.usuario : '' });
    const r = cajaResumen_(c);
    r.diferencia = aut ? dif : null;
    return r;
  });
}

/**
 * Ajuste de caja al abrir con diferencia: un movimiento AJUSTE por moneda (no cambia el efectivo esperado, que ya es lo contado).
 * Faltante: gasto de la tienda en «DIFERENCIAS DE CAJA · FALTANTE DE CAJA». Sobrante: queda como ingreso de la caja.
 */
function ajustesApertura_(ses, c, dif, motivo, autorizo) {
  asegurarE10_();
  const movs = [];
  MONEDAS_CAJA.forEach(function (k) {
    if (Math.abs(dif[k]) <= TOL_CAJA) return;
    movs.push({ ID: Repo.siguiente('CAJA_MOV'), CAJA_ID: num_(c.ID), FECHA: new Date(), SEDE: c.SEDE, TIPO: 'AJUSTE', MONEDA: k, MONTO: Math.abs(dif[k]),
      MOTIVO: motivo, DOCUMENTO: txt_(c.NUMERO), USUARIO: ses.usuario, ESTADO: 'ACTIVO', GASTO_ID: '', DESTINO: dif[k] > 0 ? 'SOBRANTE' : 'FALTANTE',
      AUTORIZO: autorizo });
  });
  movs.forEach(function (m) {
    if (m.DESTINO === 'FALTANTE') m.GASTO_ID = gastoDeEgreso_(ses, c, m, cuentaDiferenciaCaja_().id).id;
  });
  if (movs.length) Repo.insertar('CAJA_MOV', movs);
  auditar_(ses, 'CAJA', 'AJUSTE_CAJA', c.NUMERO, { diferencia: dif, motivo: motivo, autorizo: autorizo });
}

/** Cuenta de gasto de los faltantes de caja (la crea si no existe). */
function cuentaDiferenciaCaja_() {
  const buscar = function () { return gastoCuentas_().find(function (x) { return x.categoria === 'DIFERENCIAS DE CAJA' && x.cuenta === 'FALTANTE DE CAJA'; }); };
  if (!buscar()) {
    Repo.insertar('GASTO_CUENTAS', [{ ID: Repo.siguiente('GASTO_CUENTA'), CATEGORIA: 'DIFERENCIAS DE CAJA', CUENTA: 'FALTANTE DE CAJA', NATURALEZA: 'OPERATIVO', ACTIVA: true,
      OBSERVACION: 'Creada por los ajustes de caja' }]);
  }
  return buscar();
}

/**
 * Traslado de la caja mayor a la caja de ventas (dar sencillo o completar el efectivo). Lo registra quien tiene la caja,
 * contando los billetes, con la autorización de un gerente o administración. Sale de la cuenta de efectivo (caja mayor).
 */
function registrarIngresoCaja(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'caja');
  datos = datos || {};
  const moneda = txt_(datos.moneda) === 'BS' ? 'BS' : 'USD';
  const monto = redondear_(num_(datos.monto));
  if (!(monto > 0)) throw new Error('Indica el monto que entra a la caja.');
  if (!num_(datos.cuentaId)) throw new Error('Elige la caja mayor de la que sale el efectivo.');
  const k = cuentasBanco_().find(function (x) { return x.id === num_(datos.cuentaId); });
  if (!k || !k.activa) throw new Error('La cuenta elegida no existe o está inactiva.');
  if (k.moneda !== moneda) throw new Error('La cuenta ' + k.nombre + ' es en ' + (k.moneda === 'USD' ? 'dólares' : 'bolívares') + ': el traslado debe ser en esa moneda.');
  const billetes = datos.billetes && typeof datos.billetes === 'object' ? JSON.stringify(datos.billetes) : '';
  const aut = leerAutorizacion_(ses, datos.autorizacion, 'TRASLADO_CAJA');
  if (!aut) throw new Error('TRASLADO_CAJA|Pasar efectivo de la caja mayor a la caja lo autoriza un gerente o administración.');
  asegurarE10_();
  return conLock_(function () {
    const sede = sedeCaja_(ses, datos.sede);
    const c = cajaAbiertaSede_(sede);
    if (!c) throw new Error('La caja de ' + sede + ' no está abierta.');
    ses.sede = txt_(c.SEDE);
    const id = Repo.siguiente('CAJA_MOV');
    const mov = { ID: id, CAJA_ID: num_(c.ID), FECHA: new Date(), SEDE: c.SEDE, TIPO: 'INGRESO', MONEDA: moneda, MONTO: monto,
      MOTIVO: txt_(datos.motivo) || 'Traslado desde ' + k.nombre, DOCUMENTO: txt_(datos.documento).toUpperCase(), USUARIO: ses.usuario, ESTADO: 'ACTIVO', GASTO_ID: '',
      DESTINO: 'CAJA_MAYOR', CUENTA_ID: k.id, CUENTA: k.nombre, BILLETES: billetes, AUTORIZO: aut.usuario !== ses.usuario ? aut.usuario : '' };
    Repo.insertar('CAJA_MOV', [mov]);
    gastarAutorizacion_(aut);
    auditar_(ses, 'CAJA', 'TRASLADO_DESDE_CAJA_MAYOR', c.NUMERO, { moneda: moneda, monto: monto, cuenta: k.nombre, autorizo: aut.usuario });
    return { id: id, caja: c.NUMERO, cuenta: k.nombre };
  });
}

/** Egreso (salida de efectivo) de la caja propia abierta. No necesita autorización: queda en la auditoría. */
function registrarEgreso(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'caja');
  datos = datos || {};
  const moneda = txt_(datos.moneda) === 'BS' ? 'BS' : 'USD';
  const monto = redondear_(num_(datos.monto));
  const motivo = txt_(datos.motivo);
  if (!(monto > 0)) throw new Error('Indica el monto del egreso.');
  if (motivo.length < 3) throw new Error('Explica el motivo del egreso.');
  // Destino del retiro: GASTO (con su cuenta de gasto) · PROVEEDOR (pago a su cuenta) · CAJA_MAYOR (traslado a una cuenta de efectivo) · OTRO.
  const destino = ['GASTO', 'PROVEEDOR', 'CAJA_MAYOR', 'OTRO'].indexOf(txt_(datos.destino)) >= 0 ? txt_(datos.destino) : (num_(datos.cuentaGastoId) ? 'GASTO' : 'OTRO');
  if (destino === 'GASTO' && !num_(datos.cuentaGastoId)) throw new Error('Elige la cuenta de gasto.');
  if (destino === 'PROVEEDOR' && !txt_(datos.proveedor)) throw new Error('Elige el proveedor al que se le paga.');
  if (destino === 'CAJA_MAYOR' && !num_(datos.cuentaId)) throw new Error('Elige la caja mayor (cuenta de efectivo) a la que va el dinero.');
  const billetes = datos.billetes && typeof datos.billetes === 'object' ? JSON.stringify(datos.billetes) : '';
  return conLock_(function () {
    const sede = sedeCaja_(ses, datos.sede);
    let c = cajaAbiertaSede_(sede), post = false, disponible;
    if (c) disponible = estadoCaja_(c).esperado[moneda];
    else if (datos.postCierre) {
      // Retiro después del cierre (antes de abrir la siguiente): queda en la caja cerrada para que la apertura cuadre.
      c = ultimoCierre_(sede);
      if (!c) throw new Error('La tienda ' + sede + ' no tiene cajas cerradas.');
      post = true;
      disponible = ultimoCierreObj_(c).esperadoApertura[moneda];
    }
    if (!c) throw new Error('La caja de ' + sede + ' no está abierta.');
    ses.sede = txt_(c.SEDE);
    if (monto > disponible + TOL_CAJA) {
      throw new Error((post ? 'Del cierre de la caja ' + c.NUMERO + ' quedan ' : 'En la caja hay ') + (moneda === 'USD' ? '$ ' : 'Bs ') + disponible.toFixed(2) + ' en efectivo: el egreso no puede ser mayor.');
    }
    const id = Repo.siguiente('CAJA_MOV');
    const mov = { ID: id, CAJA_ID: num_(c.ID), FECHA: new Date(), SEDE: c.SEDE, TIPO: post ? 'EGRESO_POST' : 'EGRESO', MONEDA: moneda, MONTO: monto,
      MOTIVO: motivo, DOCUMENTO: txt_(datos.documento).toUpperCase(), USUARIO: ses.usuario, ESTADO: 'ACTIVO', GASTO_ID: '', DESTINO: destino, BILLETES: billetes };
    let gasto = null, abono = null;
    if (destino === 'GASTO') { gasto = gastoDeEgreso_(ses, c, mov, datos.cuentaGastoId, datos.tasa); mov.GASTO_ID = gasto.id; }
    if (destino === 'PROVEEDOR') {
      // Pago al proveedor con el efectivo de la caja: se abona a su cuenta de la zona (de la factura más vieja a la más nueva).
      const x = validarAbono_(ses, { zona: zonaDeSede_(c.SEDE), proveedor: datos.proveedor, tipo: 'PAGO', cuenta: 'CAJA ' + txt_(c.NUMERO), moneda: moneda,
        monto: monto, tasa: datos.tasa, fecha: diaISO_(new Date()), referencia: mov.DOCUMENTO, observacion: motivo });
      abono = crearAbono_(ses, Object.assign(x, { origen: 'CAJA' }));
      mov.PROVEEDOR = x.proveedor; mov.ABONO_ID = abono.id;
    }
    if (destino === 'CAJA_MAYOR') {
      const k = cuentasBanco_().find(function (x) { return x.id === num_(datos.cuentaId); });
      if (!k || !k.activa) throw new Error('La cuenta elegida no existe o está inactiva.');
      if (k.moneda !== moneda) throw new Error('La cuenta ' + k.nombre + ' es en ' + (k.moneda === 'USD' ? 'dólares' : 'bolívares') + ': el traslado debe ser en esa moneda.');
      mov.CUENTA_ID = k.id; mov.CUENTA = k.nombre;
    }
    Repo.insertar('CAJA_MOV', [mov]);
    auditar_(ses, 'CAJA', post ? 'EGRESO_POST_CIERRE' : 'EGRESO', c.NUMERO, { destino: destino, moneda: moneda, monto: monto, motivo: motivo, gasto: gasto ? gasto.numero : '', pago: abono ? abono.numero : '', cuenta: mov.CUENTA || '' });
    return { id: id, caja: c.NUMERO, gasto: gasto ? gasto.numero : '', pago: abono ? abono.numero : '', cuenta: mov.CUENTA || '' };
  });
}

function anularEgreso(token, id) {
  const ses = sesion_(token);
  exigir_(ses, 'caja');
  return conLock_(function () {
    const m = Repo.buscar('CAJA_MOV', 'ID', num_(id));
    if (!m || ['EGRESO', 'EGRESO_POST', 'INGRESO'].indexOf(m.TIPO) < 0 || m.ESTADO !== 'ACTIVO') throw new Error('El movimiento no existe o ya está anulado.');
    if (m.TIPO === 'INGRESO') {
      // Anular un traslado desde la caja mayor: el efectivo debe seguir en la caja.
      const cj = caja_(m.CAJA_ID);
      if (cj.ESTADO === 'ABIERTA' && estadoCaja_(cj).esperado[txt_(m.MONEDA)] < num_(m.MONTO) - TOL_CAJA) throw new Error('Ese efectivo ya salió de la caja: no se puede anular el traslado.');
    }
    const c = caja_(m.CAJA_ID);
    if (m.TIPO === 'EGRESO_POST') {
      const ult = ultimoCierre_(txt_(c.SEDE));
      if (!tieneSede_(ses, txt_(c.SEDE)) || cajaAbiertaSede_(txt_(c.SEDE)) || !ult || num_(ult.ID) !== num_(c.ID)) throw new Error('Este retiro ya quedó en una apertura: no se puede anular.');
    } else if (!tieneSede_(ses, txt_(c.SEDE)) || c.ESTADO !== 'ABIERTA') throw new Error('Solo se anulan egresos de la caja abierta de tu tienda.');
    if (txt_(m.DESTINO) === 'CAJA_MAYOR') exigirNoConciliado_(['CM:' + num_(m.ID)]);
    if (num_(m.ABONO_ID)) exigirFilaNoConciliada_(Repo.buscar('CXP_ABONOS', 'ID', num_(m.ABONO_ID)));
    ses.sede = txt_(c.SEDE);
    Repo.actualizar('CAJA_MOV', m._fila, { ESTADO: 'ANULADO' });
    if (num_(m.GASTO_ID)) anularGastoInterno_(ses, num_(m.GASTO_ID), 'Egreso de caja anulado (' + c.NUMERO + ')');
    if (num_(m.ABONO_ID)) { const a = Repo.buscar('CXP_ABONOS', 'ID', num_(m.ABONO_ID)); if (a && txt_(a.ESTADO) !== 'ANULADO') anularAbono_(ses, a, 'Egreso de caja anulado (' + c.NUMERO + ')'); }
    auditar_(ses, 'CAJA', m.TIPO === 'INGRESO' ? 'ANULAR_TRASLADO' : 'ANULAR_EGRESO', c.NUMERO, { moneda: m.MONEDA, monto: num_(m.MONTO), motivo: m.MOTIVO });
    return true;
  });
}

/** Cierre con arqueo: se cuentan los billetes; si hay diferencia, la observación es obligatoria. */
function cerrarCaja(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'caja');
  datos = datos || {};
  const conteo = contarEfectivo_(datos.conteo);
  const obs = txt_(datos.observacion);
  return conLock_(function () {
    // El administrador puede cerrar la caja abierta de otro usuario: cuenta el efectivo y explica por qué.
    // La caja es de la tienda: la cierra cualquier usuario con caja en esa tienda. Desde «Cajas abiertas (todas)», el administrador
    // explica por qué la cierra (porAdmin).
    let c, ajena = false;
    if (num_(datos.cajaId)) {
      c = caja_(datos.cajaId);
      if (c.ESTADO !== 'ABIERTA') throw new Error('La caja ' + c.NUMERO + ' ya está cerrada.');
      if (!tieneSede_(ses, txt_(c.SEDE))) throw new Error('No tienes acceso a la caja de ' + c.SEDE + '.');
      ajena = !!datos.porAdmin && !mismoUsuario_(c.USUARIO, ses.usuario);
      if (ajena && !esAdmin_(ses)) throw new Error('Solo el administrador cierra cajas desde «Cajas abiertas».');
      if (ajena && obs.length < 5) throw new Error('Explica en la observación por qué cierras la caja de ' + c.USUARIO + '.');
    } else c = cajaAbiertaSede_(sedeCaja_(ses, datos.sede));
    if (!c) throw new Error('La caja de la tienda no está abierta.');
    ses.sede = txt_(c.SEDE);
    // Una caja de un día anterior la cierra el Asistente con la clave de un gerente o de administración.
    let autCierre = null;
    if (diaISO_(c.FECHA_APERTURA) !== diaISO_(new Date()) && !ajena) {
      autCierre = leerAutorizacion_(ses, datos.autorizacion, 'CAJA_ANTERIOR');
      if (!autCierre) throw new Error('CAJA_ANTERIOR|La caja ' + c.NUMERO + ' es del ' + diaTxt_(c.FECHA_APERTURA) + ': un gerente o administración debe autorizar su cierre.');
    }
    const e = estadoCaja_(c);
    const dif = { USD: redondear_(conteo.USD - e.esperado.USD), BS: redondear_(conteo.BS - e.esperado.BS) };
    const hayDif = Math.abs(dif.USD) > TOL_CAJA || Math.abs(dif.BS) > TOL_CAJA;
    if (hayDif && obs.length < 5) throw new Error('El conteo no coincide con lo esperado: explica la diferencia en la observación.');
    const resumen = { efectivo: e.efectivo, vueltos: e.vueltos, egresos: e.egresos, devoluciones: e.devoluciones, metodos: e.metodos, cobros: e.cobros, ventas: ventasCaja_(c) };
    Repo.actualizar('CAJAS', c._fila, {
      ESTADO: 'CERRADA', FECHA_CIERRE: new Date(), CONTEO_DET: JSON.stringify(conteo.det), ESPERADO_USD: e.esperado.USD, ESPERADO_BS: e.esperado.BS,
      CONTADO_USD: conteo.USD, CONTADO_BS: conteo.BS, DIF_USD: dif.USD, DIF_BS: dif.BS, OBSERVACION: obs, RESUMEN: JSON.stringify(resumen),
      CERRADA_POR: ses.usuario, AUTORIZO_CIERRE: autCierre && autCierre.usuario !== ses.usuario ? autCierre.usuario : '',
    });
    gastarAutorizacion_(autCierre);
    auditar_(ses, 'CAJA', ajena ? 'CIERRE_POR_ADMIN' : 'CIERRE', c.NUMERO, { esperado: e.esperado, contado: { USD: conteo.USD, BS: conteo.BS }, diferencia: dif, observacion: obs, cajero: ajena ? txt_(c.USUARIO) : '', autorizo: autCierre ? autCierre.usuario : '' });
    return { id: num_(c.ID), numero: txt_(c.NUMERO), esperado: e.esperado, contado: { USD: conteo.USD, BS: conteo.BS }, diferencia: dif, conDiferencia: hayDif };
  });
}

/** Opciones para un retiro de la caja: cuentas de gasto, proveedores y cajas mayores (cuentas de efectivo de la zona). */
function opcionesEgreso(token, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'caja');
  const zona = zonaDeSede_(sedeCaja_(ses, sede));
  return {
    gastos: cuentasGastoCaja(token),
    proveedores: proveedores_().filter(function (p) { return p.activo; }).map(function (p) { return p.nombre; }),
    cajasMayor: cuentasBanco_().filter(function (k) { return k.activa && k.tipo === 'EFECTIVO' && (!k.zona || k.zona === zona); })
      .map(function (k) { return { id: k.id, nombre: k.nombre, moneda: k.moneda }; }),
    tasa: tasaActual_().bcv,
  };
}

/** Cajas abiertas de todas las tiendas (solo el administrador), con lo que debe haber en efectivo. */
function listarCajasAbiertas(token) {
  const ses = sesion_(token);
  if (!esAdmin_(ses)) throw new Error('Solo el administrador ve las cajas abiertas de todos.');
  return Repo.filas('CAJAS').filter(function (c) { return c.ESTADO === 'ABIERTA'; }).map(function (c) {
    const e = estadoCaja_(c);
    return { id: num_(c.ID), numero: txt_(c.NUMERO), sede: txt_(c.SEDE), usuario: txt_(c.USUARIO), apertura: fechaTxt_(c.FECHA_APERTURA),
      esperado: e.esperado, propia: mismoUsuario_(c.USUARIO, ses.usuario) };
  }).sort(function (a, b) { return a.sede.localeCompare(b.sede) || a.numero.localeCompare(b.numero); });
}

/** Cierre del día de ventas de una caja: notas (contado y crédito), tipo de precio, devoluciones y cambios. */
function ventasCaja_(c) {
  const id = num_(c.ID);
  const v = { notas: 0, total: 0, contado: 0, contadoN: 0, credito: 0, creditoN: 0, p1: 0, p1N: 0, p2: 0, p2N: 0, anuladas: 0, abonos: 0, postventa: 0, postventaN: 0 };
  Repo.buscarTodos('NOTAS', 'CAJA_ID', id).forEach(function (n) {
    if (n.TIPO !== 'VENTA') return;
    if (n.ESTADO === 'ANULADA') { v.anuladas++; return; }
    const t = num_(n.TOTAL_USD);
    v.notas++; v.total += t;
    if (txt_(n.CONDICION) === 'CREDITO') { v.credito += t; v.creditoN++; } else { v.contado += t; v.contadoN++; }
    if (txt_(n.TIPO_PRECIO) === 'P1') { v.p1 += t; v.p1N++; } else if (txt_(n.TIPO_PRECIO) === 'P2') { v.p2 += t; v.p2N++; }
  });
  pagosDe_('CAJA_ID', id).forEach(function (p) { if (p.ESTADO === 'ACTIVO' && p.TIPO === 'ABONO') v.abonos += num_(p.MONTO_USD); });
  Repo.buscarTodos('DEVOLUCIONES', 'CAJA_ID', id).forEach(function (d) { v.postventa += num_(d.DIFERENCIA); v.postventaN++; });
  Object.keys(v).forEach(function (k) { if (!/N$|notas|anuladas/.test(k)) v[k] = redondear_(v[k]); });
  return v;
}

/**
 * Un gerente reabre un cierre para corregirlo: nuevo conteo, observación y egresos anulados.
 * Recalcula lo esperado y la diferencia; guarda lo anterior en CORRECCIONES y el cierre vuelve a quedar por revisar.
 * datos {conteo, observacion, motivo, anularEgresos: [id de CAJA_MOV]}
 */
function corregirCierre(token, id, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'caja_supervisar');
  datos = datos || {};
  const motivo = txt_(datos.motivo);
  if (motivo.length < 5) throw new Error('Explica por qué se corrige el cierre.');
  return conLock_(function () {
    const c = caja_(id);
    if (c.ESTADO !== 'CERRADA') throw new Error('La caja ' + c.NUMERO + ' no está cerrada.');
    if (!puedeVerCaja_(ses, c)) throw new Error('No tienes acceso a la caja ' + c.NUMERO + '.');
    if (mismoUsuario_(cerroCaja_(c), ses.usuario) && !esAdmin_(ses)) throw new Error('No puedes corregir tu propio cierre: lo hace otro supervisor.');
    ses.sede = txt_(c.SEDE);
    const anular = (datos.anularEgresos || []).map(num_);
    const movs = Repo.buscarTodos('CAJA_MOV', 'CAJA_ID', num_(c.ID));
    exigirNoConciliado_(movs.filter(function (x) { return anular.indexOf(num_(x.ID)) >= 0 && txt_(x.DESTINO) === 'CAJA_MAYOR'; }).map(function (x) { return 'CM:' + num_(x.ID); }));
    anular.forEach(function (mid) {
      const m = movs.find(function (x) { return num_(x.ID) === mid; });
      if (!m || m.TIPO !== 'EGRESO' || m.ESTADO !== 'ACTIVO') throw new Error('El egreso ' + mid + ' no se puede anular.');
      Repo.actualizar('CAJA_MOV', m._fila, { ESTADO: 'ANULADO' });
      if (num_(m.GASTO_ID)) anularGastoInterno_(ses, num_(m.GASTO_ID), 'Egreso anulado al corregir el cierre de ' + c.NUMERO + ': ' + motivo);
    });
    const conteo = datos.conteo ? contarEfectivo_(datos.conteo) : { det: JSON.parse(txt_(c.CONTEO_DET) || '{}'), USD: num_(c.CONTADO_USD), BS: num_(c.CONTADO_BS) };
    const e = estadoCaja_(c);
    const dif = { USD: redondear_(conteo.USD - e.esperado.USD), BS: redondear_(conteo.BS - e.esperado.BS) };
    const obs = datos.observacion === undefined ? txt_(c.OBSERVACION) : txt_(datos.observacion);
    const hayDif = Math.abs(dif.USD) > TOL_CAJA || Math.abs(dif.BS) > TOL_CAJA;
    if (hayDif && obs.length < 5) throw new Error('Sigue habiendo diferencia: explícala en la observación.');
    const hist = JSON.parse(txt_(c.CORRECCIONES) || '[]');
    hist.push({ fecha: fechaTxt_(new Date()), usuario: ses.usuario, nombre: ses.nombre, motivo: motivo, egresosAnulados: anular,
      antes: { contado: { USD: num_(c.CONTADO_USD), BS: num_(c.CONTADO_BS) }, esperado: { USD: num_(c.ESPERADO_USD), BS: num_(c.ESPERADO_BS) },
        diferencia: { USD: num_(c.DIF_USD), BS: num_(c.DIF_BS) }, observacion: txt_(c.OBSERVACION) } });
    const resumen = { efectivo: e.efectivo, vueltos: e.vueltos, egresos: e.egresos, devoluciones: e.devoluciones, metodos: e.metodos, cobros: e.cobros, ventas: ventasCaja_(c) };
    Repo.actualizar('CAJAS', c._fila, {
      CONTEO_DET: JSON.stringify(conteo.det), ESPERADO_USD: e.esperado.USD, ESPERADO_BS: e.esperado.BS, CONTADO_USD: conteo.USD, CONTADO_BS: conteo.BS,
      DIF_USD: dif.USD, DIF_BS: dif.BS, OBSERVACION: obs, RESUMEN: JSON.stringify(resumen), CORRECCIONES: JSON.stringify(hist),
      REVISADA_POR: '', FECHA_REVISION: '', COMENTARIO_REVISION: '',
    });
    auditar_(ses, 'CAJA', 'CORRIGE_CIERRE', c.NUMERO, { motivo: motivo, antes: hist[hist.length - 1].antes, despues: { contado: { USD: conteo.USD, BS: conteo.BS }, diferencia: dif }, egresosAnulados: anular });
    return cajaObj_(Repo.buscar('CAJAS', 'ID', num_(c.ID)));
  });
}

/* ───────────── Consultas y supervisión ───────────── */

/** Cajas: las propias siempre; con "caja_supervisar", las de las tiendas visibles. filtro {sede, desde, hasta, estado, pendientes}. */
function listarCajas(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['caja', 'caja_supervisar']);
  filtro = filtro || {};
  const desde = filtro.desde ? new Date(filtro.desde + 'T00:00:00') : null;
  const hasta = filtro.hasta ? sumarDias_(new Date(filtro.hasta + 'T00:00:00'), 1) : null;
  return Repo.filas('CAJAS').filter(function (c) {
    if (!txt_(c.NUMERO) || !puedeVerCaja_(ses, c)) return false;
    if (filtro.sede && c.SEDE !== filtro.sede) return false;
    if (filtro.estado && c.ESTADO !== filtro.estado) return false;
    const f = fecha_(c.FECHA_APERTURA);
    if (desde && f < desde) return false;
    if (hasta && f >= hasta) return false;
    return true;
  }).map(cajaObj_).filter(function (c) { return !filtro.pendientes || (c.estado === 'CERRADA' && c.conDiferencia && !c.revisadaPor); })
    .sort(function (a, b) { return b.id - a.id; });
}

function getCaja(token, id) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['caja', 'caja_supervisar']);
  const c = caja_(id);
  if (!puedeVerCaja_(ses, c)) throw new Error('No tienes acceso a la caja ' + c.NUMERO + '.');
  const r = cajaObj_(c);
  r.estadoActual = estadoCaja_(c);
  r.pagos = pagosDe_('CAJA_ID', num_(c.ID)).map(function (p) {
    return { fecha: fechaTxt_(p.FECHA), numero: txt_(p.NUMERO), tipo: txt_(p.TIPO), metodo: txt_(p.METODO), moneda: txt_(p.MONEDA), monto: num_(p.MONTO),
      usd: num_(p.MONTO_USD), referencia: txt_(p.REFERENCIA), terminal: txt_(p.TERMINAL), estado: txt_(p.ESTADO) };
  });
  r.vueltos = Repo.buscarTodos('NOTAS', 'CAJA_ID', num_(c.ID)).filter(function (n) {
    return n.ESTADO !== 'ANULADA' && txt_(n.VUELTO_DESTINO) === 'ENTREGADO' && num_(n.VUELTO_USD) > 0;
  }).map(function (n) {
    const enBs = txt_(n.VUELTO_MONEDA) === 'BS';
    return { numero: txt_(n.NUMERO), moneda: enBs ? 'BS' : 'USD', monto: redondear_(enBs ? num_(n.VUELTO_USD) * num_(n.TASA) : num_(n.VUELTO_USD)) };
  });
  return r;
}

/** Un supervisor revisa un cierre con diferencia (no el suyo, salvo el administrador). */
function revisarCierre(token, id, comentario) {
  const ses = sesion_(token);
  exigir_(ses, 'caja_supervisar');
  comentario = txt_(comentario);
  return conLock_(function () {
    const c = caja_(id);
    if (!puedeVerCaja_(ses, c)) throw new Error('No tienes acceso a la caja ' + c.NUMERO + '.');
    if (c.ESTADO !== 'CERRADA') throw new Error('La caja ' + c.NUMERO + ' todavía está abierta.');
    if (txt_(c.REVISADA_POR)) throw new Error('El cierre ya fue revisado por ' + c.REVISADA_POR + '.');
    if (mismoUsuario_(cerroCaja_(c), ses.usuario) && !esAdmin_(ses)) throw new Error('Tu propio cierre lo revisa otro supervisor.');
    ses.sede = txt_(c.SEDE);
    Repo.actualizar('CAJAS', c._fila, { REVISADA_POR: ses.usuario, FECHA_REVISION: new Date(), COMENTARIO_REVISION: comentario });
    auditar_(ses, 'CAJA', 'REVISION', c.NUMERO, { comentario: comentario, difUsd: num_(c.DIF_USD), difBs: num_(c.DIF_BS) });
    return true;
  });
}

/**
 * Efectivo que se le devuelve al cliente al anular una venta cuyos cobros ya salieron de una caja cerrada.
 * Si la caja original sigue abierta no hace falta: los pagos anulados dejan de sumar en su arqueo.
 * Devuelve {USD, BS} con montos positivos.
 */
function devolucionEfectivo_(nota, pagos) {
  const abiertas = {};
  const abierta = function (id) {
    id = num_(id);
    if (!id) return false;
    if (abiertas[id] === undefined) { const c = Repo.buscar('CAJAS', 'ID', id); abiertas[id] = !!c && c.ESTADO === 'ABIERTA'; }
    return abiertas[id];
  };
  const tipos = {};
  metodosPago_().forEach(function (m) { tipos[m.codigo] = m.tipo; });
  const r = { USD: 0, BS: 0 };
  pagos.forEach(function (p) {
    if (tipos[txt_(p.METODO)] !== 'EFECTIVO' || abierta(p.CAJA_ID)) return;
    r[txt_(p.MONEDA) === 'BS' ? 'BS' : 'USD'] += num_(p.MONTO);
  });
  if (txt_(nota.VUELTO_DESTINO) === 'ENTREGADO' && num_(nota.VUELTO_USD) > 0 && !abierta(nota.CAJA_ID)) {
    if (txt_(nota.VUELTO_MONEDA) === 'BS') r.BS -= num_(nota.VUELTO_USD) * num_(nota.TASA); else r.USD -= num_(nota.VUELTO_USD);
  }
  return { USD: Math.max(0, redondear_(r.USD)), BS: Math.max(0, redondear_(r.BS)) };
}
