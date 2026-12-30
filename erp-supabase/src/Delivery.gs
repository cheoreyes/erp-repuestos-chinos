/**
 * ERP Repuestos Chinos v3.5 — Delivery con motorizados.
 *
 *  Cada delivery (de una venta o sin venta) queda en DELIVERIES con su motorizado y quién lo paga:
 *   TIENDA  → gasto operativo DELIVERY de la tienda.
 *   CLIENTE → se le cobró al cliente con la nota: la salida al motorizado es por cuenta del cliente (no es gasto).
 *   DIRECTO → el cliente le pagó directo al motorizado: solo informativo (para el reporte).
 *  Modo INMEDIATO: se le paga en el momento (caja o cuenta). ACUMULADO: queda pendiente y se le paga después todo lo
 *  pendiente (o hasta una fecha) desde «Pagar al motorizado».
 */

const TIPOS_DELIVERY = { VENTA: 'Venta', NOTA_PREVIA: 'Entrega de una nota ya cobrada', TRASLADO: 'Traslado entre tiendas',
  PROVEEDOR: 'Buscar mercancía a un proveedor', DILIGENCIA: 'Diligencia' };

function motorizados_() {
  return Repo.filas('MOTORIZADOS').filter(function (m) { return num_(m.ID); }).map(function (m) {
    return { id: num_(m.ID), nombre: txt_(m.NOMBRE), cedula: txt_(m.CEDULA), telefono: txt_(m.TELEFONO), pagoMovil: txt_(m.PAGO_MOVIL),
      zona: txt_(m.ZONA), activo: m.ACTIVO === '' ? true : bool_(m.ACTIVO) };
  }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre); });
}
function motorizado_(id) {
  const m = motorizados_().find(function (x) { return x.id === num_(id); });
  if (!m) throw new Error('Elige el motorizado.');
  return m;
}

/** Motorizados con lo que se les debe (pendiente acumulado de las tiendas que el usuario ve). */
function listarMotorizados(token) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['delivery', 'delivery_pagar', 'venta_crear']);
  const pend = {};
  Repo.filas('DELIVERIES').forEach(function (d) {
    if (txt_(d.ESTADO) !== 'PENDIENTE' || !tieneSede_(ses, txt_(d.SEDE))) return;
    const k = num_(d.MOTORIZADO_ID);
    pend[k] = pend[k] || { monto: 0, n: 0 };
    pend[k].monto += num_(d.MONTO_USD); pend[k].n++;
  });
  return motorizados_().map(function (m) {
    const p = pend[m.id] || { monto: 0, n: 0 };
    return Object.assign(m, { pendiente: redondear_(p.monto), pendientes: p.n });
  });
}

function guardarMotorizado(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'delivery_pagar');
  d = d || {};
  const nombre = txt_(d.nombre).toUpperCase().replace(/\s+/g, ' ');
  if (nombre.length < 3) throw new Error('Indica el nombre del motorizado.');
  const cedula = txt_(d.cedula).toUpperCase().replace(/[^VEJ0-9]/g, '');
  return conLock_(function () {
    const todos = Repo.filas('MOTORIZADOS');
    if (cedula && todos.some(function (m) { return txt_(m.CEDULA) === cedula && num_(m.ID) !== num_(d.id); })) throw new Error('Ya hay un motorizado con la cédula ' + cedula + '.');
    const fila = { NOMBRE: nombre, CEDULA: cedula, TELEFONO: txt_(d.telefono), PAGO_MOVIL: txt_(d.pagoMovil), ZONA: txt_(d.zona).toUpperCase(), ACTIVO: d.activo !== false };
    let id = num_(d.id);
    if (id) {
      const m = Repo.buscar('MOTORIZADOS', 'ID', id);
      if (!m) throw new Error('El motorizado no existe.');
      Repo.actualizar('MOTORIZADOS', m._fila, fila);
    } else {
      id = fila.ID = Repo.siguiente('MOTORIZADO');
      fila.CREADO = new Date();
      Repo.insertar('MOTORIZADOS', [fila]);
    }
    auditar_(ses, 'DELIVERY', 'MOTORIZADO', nombre, fila);
    return { id: id };
  });
}

/**
 * Paga ya un delivery (dentro del lock): egreso de la caja abierta o pago desde una cuenta; queda como gasto DELIVERY.
 * x: {sede, paga, monto, origen CAJA|CUENTA, moneda, cuentaId, referencia, beneficiario, desc, documento, caja, tasa}
 */
function pagarDeliveryAhora_(ses, x) {
  const cg = cuentaDelivery_(x.paga);
  if (x.origen === 'CAJA') {
    const caja = x.caja || cajaAbiertaSede_(x.sede);
    if (!caja) throw new Error('La caja de ' + x.sede + ' no está abierta: ábrela o paga desde una cuenta.');
    const montoMon = x.moneda === 'BS' ? redondear_(x.monto * x.tasa) : x.monto;
    if (!x.caja) {
      const hay = estadoCaja_(caja).esperado[x.moneda];
      if (montoMon > hay + TOL_CAJA) throw new Error('En la caja hay ' + (x.moneda === 'USD' ? '$ ' : 'Bs ') + redondear_(hay).toFixed(2) + ' en efectivo: no alcanza para pagar el delivery.');
    }
    const mov = { ID: Repo.siguiente('CAJA_MOV'), CAJA_ID: num_(caja.ID), FECHA: new Date(), SEDE: caja.SEDE, TIPO: 'EGRESO', MONEDA: x.moneda, MONTO: montoMon,
      MOTIVO: x.desc, DOCUMENTO: x.documento, USUARIO: ses.usuario, ESTADO: 'ACTIVO', GASTO_ID: '', DESTINO: 'GASTO' };
    const g = gastoDeEgreso_(ses, caja, mov, cg.id);
    mov.GASTO_ID = g.id;
    Repo.insertar('CAJA_MOV', [mov]);
    return { cuenta: 'CAJA ' + txt_(caja.NUMERO), gastoId: g.id, cajaMovId: mov.ID };
  }
  const zona = zonaDeSede_(x.sede);
  const pago = pagoDesdeCuenta_({ cuentaId: x.cuentaId, zona: zona, montoUsd: x.monto, tasa: x.tasa });
  pago.referencia = x.referencia; pago.fecha = diaISO_(new Date());
  const g = crearGasto_(ses, { zona: zona, cuenta: cg, reparto: [{ sede: x.sede, pct: 100 }], descripcion: x.desc, beneficiario: x.beneficiario, documento: x.documento,
    fecha: diaISO_(new Date()), moneda: 'USD', montoMoneda: x.monto, tasa: '', montoUsd: x.monto, origen: 'DELIVERY', pago: pago });
  return { cuenta: pago.cuenta, gastoId: g.id };
}

/** Inserta la fila del delivery (dentro del lock). */
function insertarDelivery_(ses, x) {
  const id = Repo.siguiente('DELIVERY');
  const numero = correlativo_('DL', x.sede);
  Repo.insertar('DELIVERIES', [{
    ID: id, NUMERO: numero, FECHA: new Date(), SEDE: x.sede, ZONA: zonaDeSede_(x.sede), MOTORIZADO_ID: x.motorizado ? x.motorizado.id : '',
    MOTORIZADO: x.motorizado ? x.motorizado.nombre : txt_(x.beneficiario), TIPO: x.tipo, DOCUMENTO: txt_(x.documento).toUpperCase(), DESCRIPCION: txt_(x.descripcion),
    PAGA: x.paga, MONTO_USD: x.monto, MODO: x.modo, ESTADO: x.estado, PAGO_ID: '', GASTO_ID: x.gastoId || '', NOTA_ID: x.notaId || '', USUARIO: ses.usuario, CREADO: new Date(),
  }]);
  return { id: id, numero: numero };
}

/**
 * Delivery sin venta (o de una nota ya cobrada). d: {sede, tipo, documento, descripcion, motorizadoId, monto, paga, modo, origen, moneda, cuentaId, referencia}
 */
function registrarDeliveryLibre(token, d) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['delivery', 'delivery_pagar']);
  d = d || {};
  const sede = txt_(d.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const tipo = txt_(d.tipo).toUpperCase();
  if (!TIPOS_DELIVERY[tipo] || tipo === 'VENTA') throw new Error('Indica qué tipo de delivery es.');
  const m = motorizado_(d.motorizadoId);
  if (!m.activo) throw new Error('El motorizado ' + m.nombre + ' está inactivo.');
  const monto = redondear_(num_(d.monto));
  if (!(monto > 0)) throw new Error('Indica el monto del delivery.');
  const paga = tipo === 'NOTA_PREVIA' && PAGA_DELIVERY[txt_(d.paga).toUpperCase()] ? txt_(d.paga).toUpperCase() : 'TIENDA';
  const modo = paga === 'DIRECTO' ? 'DIRECTO' : txt_(d.modo).toUpperCase() === 'ACUMULADO' ? 'ACUMULADO' : 'INMEDIATO';
  const descripcion = txt_(d.descripcion);
  if (tipo === 'DILIGENCIA' && descripcion.length < 3) throw new Error('Describe la diligencia.');
  if ((tipo === 'NOTA_PREVIA' || tipo === 'TRASLADO') && !txt_(d.documento)) throw new Error('Indica el número de ' + (tipo === 'TRASLADO' ? 'traslado' : 'la nota') + '.');
  let notaId = '';
  if (tipo === 'NOTA_PREVIA') {
    const n = Repo.buscar('NOTAS', 'NUMERO', txt_(d.documento).toUpperCase());
    if (!n || txt_(n.TIPO) !== 'VENTA') throw new Error('No existe la nota ' + txt_(d.documento).toUpperCase() + '.');
    notaId = num_(n.ID);
  }
  const origen = txt_(d.origen).toUpperCase() === 'CUENTA' ? 'CUENTA' : 'CAJA';
  const moneda = txt_(d.moneda).toUpperCase() === 'BS' ? 'BS' : 'USD';
  if (modo === 'INMEDIATO' && origen === 'CUENTA' && !num_(d.cuentaId)) throw new Error('Indica de qué cuenta se le paga al motorizado.');
  const tv = tasasVenta_();
  return conLock_(function () {
    const desc = TIPOS_DELIVERY[tipo] + (txt_(d.documento) ? ' ' + txt_(d.documento).toUpperCase() : '') + (descripcion ? ' · ' + descripcion : '') + ' · ' + m.nombre;
    let pagoAhora = null;
    if (modo === 'INMEDIATO') pagoAhora = pagarDeliveryAhora_(ses, { sede: sede, paga: paga, monto: monto, origen: origen, moneda: moneda, cuentaId: d.cuentaId,
      referencia: txt_(d.referencia).toUpperCase(), beneficiario: m.nombre, desc: 'Delivery: ' + desc, documento: txt_(d.documento).toUpperCase(), tasa: tv.bcv });
    const r = insertarDelivery_(ses, { sede: sede, motorizado: m, tipo: tipo, documento: d.documento, descripcion: descripcion, paga: paga, monto: monto, modo: modo,
      estado: modo === 'DIRECTO' ? 'INFORMATIVO' : modo === 'ACUMULADO' ? 'PENDIENTE' : 'PAGADO', gastoId: pagoAhora ? pagoAhora.gastoId : '', notaId: notaId });
    auditar_(ses, 'DELIVERY', 'REGISTRAR', r.numero, { tipo: tipo, motorizado: m.nombre, paga: paga, modo: modo, monto: monto, pagadoDesde: pagoAhora ? pagoAhora.cuenta : '' });
    return Object.assign(r, { modo: modo, cuenta: pagoAhora ? pagoAhora.cuenta : '' });
  });
}

/** Anula un delivery que todavía no se le pagó al motorizado (pendiente o informativo). */
function anularDelivery(token, id, motivo) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['delivery', 'delivery_pagar']);
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const x = Repo.buscar('DELIVERIES', 'ID', num_(id));
    if (!x) throw new Error('El delivery no existe.');
    exigirSede_(ses, txt_(x.SEDE));
    const est = txt_(x.ESTADO);
    if (est === 'PAGADO') throw new Error('El delivery ' + x.NUMERO + ' ya se le pagó al motorizado' + (num_(x.PAGO_ID) ? ': anula primero ese pago.' : ': anula el egreso o el gasto del pago.'));
    if (est === 'ANULADO') throw new Error('El delivery ya está anulado.');
    Repo.actualizar('DELIVERIES', x._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: txt_(motivo) });
    auditar_(ses, 'DELIVERY', 'ANULAR', txt_(x.NUMERO), { motivo: txt_(motivo) });
    return { numero: txt_(x.NUMERO) };
  });
}

function deliveryObj_(d) {
  return { id: num_(d.ID), numero: txt_(d.NUMERO), fecha: diaTxt_(d.FECHA), fechaISO: diaISO_(d.FECHA), sede: txt_(d.SEDE), motorizadoId: num_(d.MOTORIZADO_ID),
    motorizado: txt_(d.MOTORIZADO), tipo: txt_(d.TIPO), documento: txt_(d.DOCUMENTO), descripcion: txt_(d.DESCRIPCION), paga: txt_(d.PAGA), monto: num_(d.MONTO_USD),
    modo: txt_(d.MODO), estado: txt_(d.ESTADO), pagoId: num_(d.PAGO_ID), usuario: txt_(d.USUARIO), motivoAnulacion: txt_(d.MOTIVO_ANULACION) };
}

/** f: {desde, hasta, motorizadoId, estado, sede} */
function listarDeliveries(token, f) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['delivery', 'delivery_pagar']);
  f = f || {};
  const desde = txt_(f.desde) || '0000', hasta = txt_(f.hasta) || '9999';
  return Repo.filas('DELIVERIES').filter(function (d) {
    const dia = diaISO_(d.FECHA);
    return tieneSede_(ses, txt_(d.SEDE)) && (!f.sede || txt_(d.SEDE) === f.sede) && (!num_(f.motorizadoId) || num_(d.MOTORIZADO_ID) === num_(f.motorizadoId))
      && (!f.estado || txt_(d.ESTADO) === f.estado) && (f.estado === 'PENDIENTE' || (dia >= desde && dia <= hasta));
  }).map(deliveryObj_).reverse();
}

/**
 * Paga al motorizado lo acumulado: todo lo pendiente o hasta una fecha (o los deliveries elegidos).
 * d: {motorizadoId, hasta, ids, origen CAJA|CUENTA, sede (caja), moneda (caja), cuentaId, tasa, referencia}
 * Se crea un gasto por tienda y por quién paga (TIENDA = gasto operativo; CLIENTE = por cuenta del cliente).
 */
function pagarMotorizado(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'delivery_pagar');
  d = d || {};
  const m = motorizado_(d.motorizadoId);
  const hasta = txt_(d.hasta) || diaISO_(new Date());
  const ids = (d.ids || []).map(num_).filter(Boolean);
  const origen = txt_(d.origen).toUpperCase() === 'CUENTA' ? 'CUENTA' : 'CAJA';
  const moneda = txt_(d.moneda).toUpperCase() === 'BS' ? 'BS' : 'USD';
  const tasa = num_(d.tasa) || tasasVenta_().bcv;
  return conLock_(function () {
    const pend = Repo.filas('DELIVERIES').filter(function (x) {
      return txt_(x.ESTADO) === 'PENDIENTE' && num_(x.MOTORIZADO_ID) === m.id && tieneSede_(ses, txt_(x.SEDE))
        && (ids.length ? ids.indexOf(num_(x.ID)) >= 0 : diaISO_(x.FECHA) <= hasta);
    });
    if (!pend.length) throw new Error('No hay deliveries pendientes de ' + m.nombre + (ids.length ? ' entre los elegidos.' : ' hasta el ' + hasta.split('-').reverse().join('/') + '.'));
    const zonas = pend.map(function (x) { return txt_(x.ZONA); }).filter(function (z, i, a) { return a.indexOf(z) === i; });
    if (zonas.length > 1) throw new Error('Los deliveries son de varias zonas: paga cada zona por separado (elígelos).');
    const zona = zonas[0];
    const total = redondear_(pend.reduce(function (s, x) { return s + num_(x.MONTO_USD); }, 0));
    let caja = null, sedeCaja = '';
    if (origen === 'CAJA') {
      sedeCaja = txt_(d.sede) || ses.sede;
      exigirSede_(ses, sedeCaja);
      if (zonaDeSede_(sedeCaja) !== zona) throw new Error('La caja de ' + sedeCaja + ' es de otra zona.');
      caja = cajaAbiertaSede_(sedeCaja);
      if (!caja) throw new Error('La caja de ' + sedeCaja + ' no está abierta: ábrela o paga desde una cuenta.');
      const montoMon = moneda === 'BS' ? redondear_(total * tasa) : total;
      const hay = estadoCaja_(caja).esperado[moneda];
      if (montoMon > hay + TOL_CAJA) throw new Error('En la caja hay ' + (moneda === 'USD' ? '$ ' : 'Bs ') + redondear_(hay).toFixed(2) + ' en efectivo: no alcanza para pagar $ ' + total.toFixed(2) + '.');
    } else {
      if (!num_(d.cuentaId)) throw new Error('Indica de qué cuenta se le paga al motorizado.');
      pagoDesdeCuenta_({ cuentaId: d.cuentaId, zona: zona, montoUsd: total, tasa: tasa });
    }
    const id = Repo.siguiente('PAGO_MOTORIZADO');
    const numero = correlativo_('PM', codigoZona_(zona));
    // Un gasto por tienda y por quién paga.
    const grupos = {};
    pend.forEach(function (x) {
      const k = txt_(x.PAGA) + '|' + txt_(x.SEDE);
      grupos[k] = grupos[k] || { paga: txt_(x.PAGA), sede: txt_(x.SEDE), monto: 0, n: 0 };
      grupos[k].monto += num_(x.MONTO_USD); grupos[k].n++;
    });
    const gastoIds = [], movIds = [];
    let cuentaTxt = '', montoMonedaTotal = 0;
    Object.keys(grupos).forEach(function (k) {
      const g = grupos[k], monto = redondear_(g.monto), cg = cuentaDelivery_(g.paga);
      const desc = 'Pago a ' + m.nombre + ' (' + numero + '): ' + g.n + ' delivery(s) de ' + g.sede + (g.paga === 'CLIENTE' ? ' cobrados al cliente' : '');
      if (origen === 'CAJA') {
        const montoMon = moneda === 'BS' ? redondear_(monto * tasa) : monto;
        const mov = { ID: Repo.siguiente('CAJA_MOV'), CAJA_ID: num_(caja.ID), FECHA: new Date(), SEDE: caja.SEDE, TIPO: 'EGRESO', MONEDA: moneda, MONTO: montoMon,
          MOTIVO: desc, DOCUMENTO: numero, USUARIO: ses.usuario, ESTADO: 'ACTIVO', GASTO_ID: '', DESTINO: 'GASTO' };
        const mm = montoMoneda_(moneda, montoMon, 0, 0);
        const gg = crearGasto_(ses, { zona: zona, cuenta: cg, reparto: [{ sede: g.sede, pct: 100 }], descripcion: desc, beneficiario: m.nombre, documento: numero,
          fecha: diaISO_(new Date()), moneda: mm.moneda, montoMoneda: mm.montoMoneda, tasa: mm.tasa, montoUsd: monto, origen: 'DELIVERY', cajaMovId: mov.ID,
          pago: { cuentaId: 0, cuenta: 'CAJA ' + txt_(caja.NUMERO), moneda: mm.moneda, montoMoneda: mm.montoMoneda, tasa: mm.tasa, montoUsd: monto, fecha: diaISO_(new Date()), conciliado: true } });
        mov.GASTO_ID = gg.id;
        Repo.insertar('CAJA_MOV', [mov]);
        gastoIds.push(gg.id); movIds.push(mov.ID);
        cuentaTxt = 'CAJA ' + txt_(caja.NUMERO); montoMonedaTotal += montoMon;
      } else {
        const pago = pagoDesdeCuenta_({ cuentaId: d.cuentaId, zona: zona, montoUsd: monto, tasa: tasa });
        pago.referencia = txt_(d.referencia).toUpperCase(); pago.fecha = diaISO_(new Date());
        const gg = crearGasto_(ses, { zona: zona, cuenta: cg, reparto: [{ sede: g.sede, pct: 100 }], descripcion: desc, beneficiario: m.nombre, documento: numero,
          fecha: diaISO_(new Date()), moneda: 'USD', montoMoneda: monto, tasa: '', montoUsd: monto, origen: 'DELIVERY', pago: pago });
        gastoIds.push(gg.id);
        cuentaTxt = pago.cuenta; montoMonedaTotal += pago.montoMoneda;
      }
    });
    const cuentaObj = origen === 'CUENTA' ? cuentasBanco_().find(function (c) { return c.id === num_(d.cuentaId); }) : null;
    Repo.insertar('PAGOS_MOTORIZADO', [{
      ID: id, NUMERO: numero, FECHA: new Date(), ZONA: zona, MOTORIZADO_ID: m.id, MOTORIZADO: m.nombre, HASTA: ids.length ? '' : hasta, CANTIDAD: pend.length, MONTO_USD: total,
      ORIGEN: origen, CAJA_ID: caja ? num_(caja.ID) : '', CUENTA_ID: cuentaObj ? cuentaObj.id : '', CUENTA: cuentaTxt,
      MONEDA: origen === 'CAJA' ? moneda : cuentaObj.moneda, MONTO_MONEDA: redondear_(montoMonedaTotal), TASA: tasa, REFERENCIA: txt_(d.referencia).toUpperCase(),
      GASTO_IDS: gastoIds.join(','), CAJA_MOV_IDS: movIds.join(','), ESTADO: 'ACTIVO', USUARIO: ses.usuario, CREADO: new Date(),
    }]);
    pend.forEach(function (x) { Repo.actualizar('DELIVERIES', x._fila, { ESTADO: 'PAGADO', PAGO_ID: id }); });
    auditar_(ses, 'DELIVERY', 'PAGAR_MOTORIZADO', numero, { motorizado: m.nombre, deliveries: pend.length, monto: total, origen: cuentaTxt });
    return { id: id, numero: numero, cantidad: pend.length, monto: total, cuenta: cuentaTxt, pagoMovil: m.pagoMovil };
  });
}

/** Anula el pago a un motorizado: anula sus gastos y egresos de caja (si la caja sigue abierta) y los deliveries vuelven a pendientes. */
function anularPagoMotorizado(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'delivery_pagar');
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const p = Repo.buscar('PAGOS_MOTORIZADO', 'ID', num_(id));
    if (!p || txt_(p.ESTADO) !== 'ACTIVO') throw new Error('El pago no existe o ya está anulado.');
    if (txt_(p.ORIGEN) === 'CAJA') {
      const c = caja_(p.CAJA_ID);
      if (c.ESTADO !== 'ABIERTA') throw new Error('La caja ' + c.NUMERO + ' ya se cerró: el pago no se puede anular desde aquí. Registra un ingreso o ajusta el cierre.');
      txt_(p.CAJA_MOV_IDS).split(',').filter(String).forEach(function (mid) {
        const mv = Repo.buscar('CAJA_MOV', 'ID', num_(mid));
        if (mv && mv.ESTADO === 'ACTIVO') Repo.actualizar('CAJA_MOV', mv._fila, { ESTADO: 'ANULADO' });
      });
    }
    const mot = 'Pago a motorizado ' + p.NUMERO + ' anulado: ' + txt_(motivo);
    txt_(p.GASTO_IDS).split(',').filter(String).forEach(function (gid) { anularGastoInterno_(ses, num_(gid), mot); });
    Repo.buscarTodos('DELIVERIES', 'PAGO_ID', num_(p.ID)).forEach(function (x) { Repo.actualizar('DELIVERIES', x._fila, { ESTADO: 'PENDIENTE', PAGO_ID: '' }); });
    Repo.actualizar('PAGOS_MOTORIZADO', p._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: txt_(motivo) });
    auditar_(ses, 'DELIVERY', 'ANULAR_PAGO', txt_(p.NUMERO), { motivo: txt_(motivo) });
    return { numero: txt_(p.NUMERO) };
  });
}

/** Pagos hechos a motorizados. f: {motorizadoId} */
function listarPagosMotorizado(token, f) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['delivery', 'delivery_pagar']);
  f = f || {};
  return Repo.filas('PAGOS_MOTORIZADO').filter(function (p) {
    return visibleZona_(ses, txt_(p.ZONA)) && (!num_(f.motorizadoId) || num_(p.MOTORIZADO_ID) === num_(f.motorizadoId));
  }).map(function (p) {
    return { id: num_(p.ID), numero: txt_(p.NUMERO), fecha: fechaTxt_(p.FECHA), motorizado: txt_(p.MOTORIZADO), cantidad: num_(p.CANTIDAD), monto: num_(p.MONTO_USD),
      cuenta: txt_(p.CUENTA), moneda: txt_(p.MONEDA), montoMoneda: num_(p.MONTO_MONEDA), referencia: txt_(p.REFERENCIA), estado: txt_(p.ESTADO), usuario: txt_(p.USUARIO) };
  }).reverse();
}

/**
 * Reporte de delivery de una semana (lunes a domingo) o rango: por motorizado y por tienda, con lo pagado por clientes y por la tienda.
 * f: {desde, hasta} (por defecto la semana actual)
 */
function reporteDelivery(token, f) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['delivery', 'delivery_pagar', 'reportes']);
  f = f || {};
  let desde = txt_(f.desde), hasta = txt_(f.hasta);
  if (!desde) {
    const h = new Date(); h.setHours(12, 0, 0, 0);
    const lunes = new Date(h.getTime() - ((h.getDay() + 6) % 7) * 86400000);
    desde = diaISO_(lunes); hasta = diaISO_(new Date(lunes.getTime() + 6 * 86400000));
  }
  if (!hasta) hasta = desde;
  const L = Repo.filas('DELIVERIES').filter(function (d) {
    const dia = diaISO_(d.FECHA);
    return txt_(d.ESTADO) !== 'ANULADO' && tieneSede_(ses, txt_(d.SEDE)) && dia >= desde && dia <= hasta;
  }).map(deliveryObj_);
  const vacio = function () { return { cantidad: 0, total: 0, tienda: 0, cliente: 0, directo: 0, pagado: 0, pendiente: 0 }; };
  const sumar = function (o, d) {
    o.cantidad++; o.total += d.monto;
    if (d.paga === 'TIENDA') o.tienda += d.monto; else if (d.paga === 'CLIENTE') o.cliente += d.monto; else o.directo += d.monto;
    if (d.estado === 'PAGADO') o.pagado += d.monto; else if (d.estado === 'PENDIENTE') o.pendiente += d.monto;
  };
  const porMot = {}, porSede = {}, tot = vacio();
  L.forEach(function (d) {
    const k = d.motorizado || '(sin motorizado)';
    porMot[k] = porMot[k] || Object.assign(vacio(), { motorizado: k, motorizadoId: d.motorizadoId });
    porSede[d.sede] = porSede[d.sede] || Object.assign(vacio(), { sede: d.sede });
    sumar(porMot[k], d); sumar(porSede[d.sede], d); sumar(tot, d);
  });
  const red = function (o) { ['total', 'tienda', 'cliente', 'directo', 'pagado', 'pendiente'].forEach(function (k) { o[k] = redondear_(o[k]); }); return o; };
  return { desde: desde, hasta: hasta, totales: red(tot),
    motorizados: Object.keys(porMot).map(function (k) { return red(porMot[k]); }).sort(function (a, b) { return b.total - a.total; }),
    tiendas: Object.keys(porSede).sort().map(function (k) { return red(porSede[k]); }), detalle: L.reverse() };
}

/** Datos para la pantalla de delivery: motorizados, cuentas y tipos. */
function datosDelivery(token) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['delivery', 'delivery_pagar']);
  return { motorizados: listarMotorizados(token), tipos: TIPOS_DELIVERY, paga: PAGA_DELIVERY,
    cuentas: cuentasVisibles_(ses).filter(function (c) { return c.activa; }).map(function (c) { return { id: c.id, nombre: c.nombre, moneda: c.moneda, zona: c.zona }; }),
    zonas: zonas_().map(function (z) { return z.codigo; }) };
}
