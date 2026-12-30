/**
 * ERP Repuestos Chinos v2 — Traslados entre tiendas con almacén de tránsito.
 *
 *  Solicitar (tienda que necesita la mercancía): estado SOLICITADO, no mueve existencias.
 *  Aprobar la solicitud (almacén de la tienda que la tiene): igual que emitir, puede enviar menos de lo pedido.
 *  Rechazar la solicitud: el almacén de origen la rechaza o quien la pidió la retira.
 *  Emitir:   ORIGEN −q  →  TRANSITO +q            (estado EN_TRANSITO; la mercancía ya no se puede vender)
 *  Recibir:  TRANSITO −recibido → DESTINO +recibido (estado RECIBIDO; cuenta interempresa a costo)
 *            si llegó menos, la diferencia queda en TRANSITO (estado RECIBIDO_CON_DIFERENCIA)
 *  Resolver diferencia (supervisor): PERDIDA (sale de TRANSITO) o DEVOLVER al origen (TRANSITO → ORIGEN).
 *  Anular (solo EN_TRANSITO): TRANSITO → ORIGEN.
 */

function emitirTraslado(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'traslado_emitir');
  const origen = txt_(datos.origen), destino = txt_(datos.destino);
  exigirSede_(ses, origen);
  ses.sede = origen;
  if (!destino || destino === origen) throw new Error('Selecciona una tienda destino distinta al origen.');
  if (!sedes_().some(function (s) { return s.codigo === destino && s.activa; })) throw new Error('La tienda destino no existe o está inactiva.');
  const items = agruparItems_(datos.items);
  if (!items.length) throw new Error('Agrega al menos un artículo con cantidad mayor a cero.');

  return conLock_(function () {
    const info = itemsPorId_(items.map(function (i) { return i.itemId; }));
    const id = Repo.siguiente('TRASLADO');
    const numero = correlativo_('TR', origen);
    let total = 0;
    const movs = [], det = [];
    items.forEach(function (i) {
      const it = info[String(i.itemId)];
      if (!it) throw new Error('No existe el ítem ' + i.itemId + '.');
      const costo = num_(it.COSTO_1);
      total += costo * i.cantidad;
      det.push({ TRASLADO_ID: id, ITEM_ID: i.itemId, CANT_ENVIADA: i.cantidad, CANT_RECIBIDA: '', COSTO: costo });
      movs.push({ itemId: i.itemId, almacen: origen, cantidad: -i.cantidad, tipo: 'TRASLADO_SALIDA', documento: numero, costo: costo, obs: 'Hacia ' + destino, etiqueta: etiquetaItem_(it) });
      movs.push({ itemId: i.itemId, almacen: ALMACEN_TRANSITO, cantidad: i.cantidad, tipo: 'TRANSITO_ENTRADA', documento: numero, costo: costo, obs: origen + ' → ' + destino });
    });
    moverStock_(movs, ses);
    Repo.insertar('TRASLADOS', [{
      ID: id, NUMERO: numero, FECHA: new Date(), ORIGEN: origen, DESTINO: destino, ESTADO: 'EN_TRANSITO',
      EMITIDO_POR: ses.usuario, OBSERVACION: txt_(datos.observacion), TOTAL_COSTO: redondear_(total),
    }]);
    Repo.insertar('TRASLADOS_DET', det);
    auditar_(ses, 'TRASLADOS', 'EMITIR', numero, { destino: destino, items: items });
    return { id: id, numero: numero };
  });
}

/**
 * Una tienda pide mercancía a otra. datos: {origen (quien la tiene), destino (quien la pide), items[{itemId, cantidad}], observacion}.
 * No mueve existencias: el almacenista de la tienda de origen decide si la envía a TRÁNSITO.
 */
function solicitarTraslado(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'traslado_solicitar');
  const origen = txt_(datos.origen), destino = txt_(datos.destino);
  exigirSede_(ses, destino);
  ses.sede = destino;
  if (!origen || origen === destino) throw new Error('Selecciona la tienda a la que le pides la mercancía (distinta a la tuya).');
  if (!sedes_().some(function (s) { return s.codigo === origen && s.activa; })) throw new Error('La tienda ' + origen + ' no existe o está inactiva.');
  const items = agruparItems_(datos.items);
  if (!items.length) throw new Error('Agrega al menos un artículo con cantidad mayor a cero.');
  return conLock_(function () {
    const info = itemsPorId_(items.map(function (i) { return i.itemId; }));
    items.forEach(function (i) { if (!info[String(i.itemId)]) throw new Error('No existe el ítem ' + i.itemId + '.'); });
    const id = Repo.siguiente('TRASLADO');
    const numero = correlativo_('TR', origen);
    Repo.insertar('TRASLADOS', [{
      ID: id, NUMERO: numero, FECHA: new Date(), ORIGEN: origen, DESTINO: destino, ESTADO: 'SOLICITADO',
      SOLICITADO_POR: ses.usuario, FECHA_SOLICITUD: new Date(), OBSERVACION: txt_(datos.observacion), TOTAL_COSTO: 0,
    }]);
    Repo.insertar('TRASLADOS_DET', items.map(function (i) {
      return { TRASLADO_ID: id, ITEM_ID: i.itemId, CANT_SOLICITADA: i.cantidad, CANT_ENVIADA: '', CANT_RECIBIDA: '', COSTO: num_(info[String(i.itemId)].COSTO_1) };
    }));
    auditar_(ses, 'TRASLADOS', 'SOLICITAR', numero, { origen: origen, items: items });
    return { id: id, numero: numero };
  });
}

/**
 * El almacén de origen aprueba la solicitud: la mercancía sale de su tienda y entra a TRÁNSITO.
 * enviados: [{itemId, cantidad}] (puede ser menos de lo pedido, o 0 si no hay). Quien la pidió no puede aprobarla, salvo el administrador.
 */
function aprobarSolicitudTraslado(token, id, enviados, observacion) {
  const ses = sesion_(token);
  exigir_(ses, 'traslado_emitir');
  return conLock_(function () {
    const t = traslado_(id);
    if (t.ESTADO !== 'SOLICITADO') throw new Error('La solicitud ' + t.NUMERO + ' ya no está pendiente (' + t.ESTADO + ').');
    const origen = txt_(t.ORIGEN);
    exigirSede_(ses, origen);
    if (mismoUsuario_(t.SOLICITADO_POR, ses.usuario) && !esAdmin_(ses)) throw new Error('No puedes aprobar una solicitud que tú hiciste: la aprueba el almacén de ' + origen + '.');
    ses.sede = origen;
    const mapa = {};
    (enviados || []).forEach(function (r) { mapa[num_(r.itemId)] = num_(r.cantidad); });
    const det = Repo.buscarTodos('TRASLADOS_DET', 'TRASLADO_ID', num_(id));
    const info = itemsPorId_(det.map(function (d) { return d.ITEM_ID; }));
    const movs = [];
    let total = 0, envia = 0, menos = false;
    det.forEach(function (d) {
      const iid = num_(d.ITEM_ID), pedida = num_(d.CANT_SOLICITADA);
      const q = mapa[iid] === undefined ? pedida : mapa[iid];
      if (q < 0 || q > pedida || Math.floor(q) !== q) throw new Error('Cantidad a enviar inválida para el ítem ' + iid + ' (pedido ' + pedida + ').');
      const it = info[String(iid)];
      const costo = num_(it.COSTO_1);
      if (q < pedida) menos = true;
      d._q = q; d._costo = costo;
      if (!q) return;
      envia += q; total += costo * q;
      movs.push({ itemId: iid, almacen: origen, cantidad: -q, tipo: 'TRASLADO_SALIDA', documento: t.NUMERO, costo: costo, obs: 'Hacia ' + t.DESTINO + ' (solicitado)', etiqueta: etiquetaItem_(it) });
      movs.push({ itemId: iid, almacen: ALMACEN_TRANSITO, cantidad: q, tipo: 'TRANSITO_ENTRADA', documento: t.NUMERO, costo: costo, obs: origen + ' → ' + t.DESTINO });
    });
    if (!envia) throw new Error('No hay nada que enviar. Si no tienes la mercancía, rechaza la solicitud.');
    if (menos && txt_(observacion).length < 5) throw new Error('Envías menos de lo pedido: explica el motivo en la observación.');
    moverStock_(movs, ses);
    det.forEach(function (d) { Repo.actualizar('TRASLADOS_DET', d._fila, { CANT_ENVIADA: d._q, COSTO: d._costo }); });
    Repo.actualizar('TRASLADOS', t._fila, {
      ESTADO: 'EN_TRANSITO', EMITIDO_POR: ses.usuario, FECHA_EMISION: new Date(), TOTAL_COSTO: redondear_(total),
      OBSERVACION: [txt_(t.OBSERVACION), txt_(observacion) ? 'Envío: ' + txt_(observacion) : ''].filter(String).join(' · '),
    });
    auditar_(ses, 'TRASLADOS', 'APROBAR_SOLICITUD', t.NUMERO, { enviados: det.map(function (d) { return [num_(d.ITEM_ID), d._q]; }) });
    return { id: num_(id), numero: t.NUMERO };
  });
}

/** Rechaza (almacén de origen) o retira (quien la pidió) una solicitud pendiente. */
function rechazarSolicitudTraslado(token, id, motivo) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['traslado_emitir', 'traslado_solicitar']);
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo.');
  return conLock_(function () {
    const t = traslado_(id);
    if (t.ESTADO !== 'SOLICITADO') throw new Error('La solicitud ' + t.NUMERO + ' ya no está pendiente (' + t.ESTADO + ').');
    const propia = mismoUsuario_(t.SOLICITADO_POR, ses.usuario);
    if (!propia) { exigir_(ses, 'traslado_emitir'); exigirSede_(ses, txt_(t.ORIGEN)); }
    ses.sede = propia ? txt_(t.DESTINO) : txt_(t.ORIGEN);
    Repo.actualizar('TRASLADOS', t._fila, { ESTADO: 'RECHAZADO', RESUELTO_POR: ses.usuario, FECHA_RESUELTO: new Date(), MOTIVO_RECHAZO: (propia ? 'RETIRADA: ' : '') + txt_(motivo) });
    auditar_(ses, 'TRASLADOS', propia ? 'RETIRAR_SOLICITUD' : 'RECHAZAR_SOLICITUD', t.NUMERO, txt_(motivo));
    return { id: num_(id), numero: t.NUMERO };
  });
}

function traslado_(id) {
  const t = Repo.buscar('TRASLADOS', 'ID', num_(id));
  if (!t) throw new Error('No existe el traslado ' + id);
  return t;
}

/** recibidos: [{itemId, cantidad}] con lo contado físicamente. */
function recibirTraslado(token, id, recibidos, observacion) {
  const ses = sesion_(token);
  exigir_(ses, 'traslado_recibir');
  return conLock_(function () {
    const t = traslado_(id);
    if (t.ESTADO !== 'EN_TRANSITO') throw new Error('El traslado ' + t.NUMERO + ' no está en tránsito (' + t.ESTADO + ').');
    const destino = txt_(t.DESTINO);
    exigirSede_(ses, destino);
    ses.sede = destino;
    const mapa = {};
    (recibidos || []).forEach(function (r) { mapa[num_(r.itemId)] = num_(r.cantidad); });
    const det = Repo.buscarTodos('TRASLADOS_DET', 'TRASLADO_ID', num_(id));
    let diferencia = false, montoRecibido = 0;
    const movs = [];
    det.forEach(function (d) {
      const iid = num_(d.ITEM_ID), env = num_(d.CANT_ENVIADA);
      const rec = mapa[iid] === undefined ? env : mapa[iid];
      if (rec < 0 || rec > env || Math.floor(rec) !== rec) throw new Error('Cantidad recibida inválida para el ítem ' + iid + ' (enviado ' + env + ').');
      if (rec !== env) diferencia = true;
      montoRecibido += rec * num_(d.COSTO);
      d._rec = rec;
      if (rec > 0) {
        movs.push({ itemId: iid, almacen: ALMACEN_TRANSITO, cantidad: -rec, tipo: 'TRANSITO_SALIDA', documento: t.NUMERO, costo: num_(d.COSTO), obs: 'Recibido en ' + destino });
        movs.push({ itemId: iid, almacen: destino, cantidad: rec, tipo: 'TRASLADO_ENTRADA', documento: t.NUMERO, costo: num_(d.COSTO), obs: 'Desde ' + t.ORIGEN });
      }
    });
    if (diferencia && txt_(observacion).length < 5) throw new Error('Hay diferencias entre lo enviado y lo recibido: explica la diferencia en la observación.');
    moverStock_(movs, ses);
    det.forEach(function (d) { Repo.actualizar('TRASLADOS_DET', d._fila, { CANT_RECIBIDA: d._rec }); });
    Repo.actualizar('TRASLADOS', t._fila, {
      ESTADO: diferencia ? 'RECIBIDO_CON_DIFERENCIA' : 'RECIBIDO', RECIBIDO_POR: ses.usuario, FECHA_RECIBIDO: new Date(),
      OBS_RECEPCION: txt_(observacion), DIFERENCIA_RESUELTA: diferencia ? 'PENDIENTE' : '',
    });
    if (montoRecibido > 0) {
      Repo.insertar('INTEREMPRESA', [{
        ID: Repo.siguiente('INTEREMPRESA'), FECHA: new Date(), ORIGEN_DOC: 'TRASLADO', DOCUMENTO: t.NUMERO,
        SEDE_DEUDORA: destino, SEDE_ACREEDORA: txt_(t.ORIGEN), MONTO_USD: redondear_(montoRecibido), ESTADO: 'PENDIENTE',
        OBSERVACION: 'Traslado valorado a Costo 1',
      }]);
    }
    auditar_(ses, 'TRASLADOS', 'RECIBIR', t.NUMERO, { diferencia: diferencia, recibidos: recibidos, obs: observacion });
    return { id: num_(id), numero: t.NUMERO, diferencia: diferencia };
  });
}

/** La diferencia de un traslado (lo que quedó en TRANSITO) se da por PERDIDA o se DEVUELVE al origen. */
function resolverDiferenciaTraslado(token, id, decision, comentario) {
  const ses = sesion_(token);
  exigir_(ses, 'ajuste_aprobar');
  decision = txt_(decision).toUpperCase();
  if (['PERDIDA', 'DEVOLVER'].indexOf(decision) < 0) throw new Error('Decisión inválida: PERDIDA o DEVOLVER.');
  if (txt_(comentario).length < 5) throw new Error('Explica la resolución de la diferencia.');
  return conLock_(function () {
    const t = traslado_(id);
    if (t.ESTADO !== 'RECIBIDO_CON_DIFERENCIA' || t.DIFERENCIA_RESUELTA !== 'PENDIENTE') throw new Error('El traslado ' + t.NUMERO + ' no tiene diferencias pendientes.');
    if (!tieneSede_(ses, txt_(t.ORIGEN)) && !tieneSede_(ses, txt_(t.DESTINO))) throw new Error('No tienes acceso a este traslado.');
    ses.sede = txt_(t.ORIGEN);
    const movs = [];
    Repo.buscarTodos('TRASLADOS_DET', 'TRASLADO_ID', num_(id)).forEach(function (d) {
      const dif = num_(d.CANT_ENVIADA) - num_(d.CANT_RECIBIDA);
      if (dif <= 0) return;
      movs.push({ itemId: num_(d.ITEM_ID), almacen: ALMACEN_TRANSITO, cantidad: -dif, tipo: decision === 'PERDIDA' ? 'PERDIDA' : 'TRANSITO_SALIDA',
        documento: t.NUMERO, costo: num_(d.COSTO), obs: decision === 'PERDIDA' ? 'Diferencia de traslado: ' + txt_(comentario) : 'Devuelto a ' + t.ORIGEN });
      if (decision === 'DEVOLVER') movs.push({ itemId: num_(d.ITEM_ID), almacen: txt_(t.ORIGEN), cantidad: dif, tipo: 'TRASLADO_DEVUELTO', documento: t.NUMERO, costo: num_(d.COSTO), obs: txt_(comentario) });
    });
    moverStock_(movs, ses);
    Repo.actualizar('TRASLADOS', t._fila, { DIFERENCIA_RESUELTA: decision, RESUELTO_POR: ses.usuario, FECHA_RESUELTO: new Date(), OBS_RESOLUCION: txt_(comentario) });
    auditar_(ses, 'TRASLADOS', 'RESOLVER_DIFERENCIA', t.NUMERO, { decision: decision, comentario: comentario });
    return { numero: t.NUMERO, decision: decision };
  });
}

function anularTraslado(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'traslado_anular');
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const t = traslado_(id);
    if (t.ESTADO !== 'EN_TRANSITO') throw new Error('Solo se pueden anular traslados en tránsito.');
    exigirSede_(ses, txt_(t.ORIGEN));
    ses.sede = txt_(t.ORIGEN);
    const movs = [];
    Repo.buscarTodos('TRASLADOS_DET', 'TRASLADO_ID', num_(id)).forEach(function (d) {
      const q = num_(d.CANT_ENVIADA);
      movs.push({ itemId: num_(d.ITEM_ID), almacen: ALMACEN_TRANSITO, cantidad: -q, tipo: 'TRANSITO_SALIDA', documento: t.NUMERO, costo: num_(d.COSTO), obs: 'Anulado' });
      movs.push({ itemId: num_(d.ITEM_ID), almacen: txt_(t.ORIGEN), cantidad: q, tipo: 'TRASLADO_ANULADO', documento: t.NUMERO, costo: num_(d.COSTO), obs: txt_(motivo) });
    });
    moverStock_(movs, ses);
    Repo.actualizar('TRASLADOS', t._fila, { ESTADO: 'ANULADO', OBS_RECEPCION: 'ANULADO: ' + txt_(motivo) });
    auditar_(ses, 'TRASLADOS', 'ANULAR', t.NUMERO, txt_(motivo));
    return { id: num_(id), numero: t.NUMERO };
  });
}

function listarTraslados(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['traslado_solicitar', 'traslado_emitir', 'traslado_recibir', 'ajuste_aprobar']);
  filtro = filtro || {};
  return Repo.filas('TRASLADOS').filter(function (t) {
    if (!tieneSede_(ses, txt_(t.ORIGEN)) && !tieneSede_(ses, txt_(t.DESTINO))) return false;
    if (filtro.estado === 'DIFERENCIA') return t.DIFERENCIA_RESUELTA === 'PENDIENTE';
    if (filtro.estado && t.ESTADO !== filtro.estado) return false;
    if (filtro.sede && t.ORIGEN !== filtro.sede && t.DESTINO !== filtro.sede) return false;
    return true;
  }).reverse().slice(0, 300).map(function (t) {
    return {
      id: num_(t.ID), numero: txt_(t.NUMERO), fecha: fechaTxt_(t.FECHA), origen: txt_(t.ORIGEN), destino: txt_(t.DESTINO), estado: txt_(t.ESTADO),
      emitidoPor: txt_(t.EMITIDO_POR), recibidoPor: txt_(t.RECIBIDO_POR), fechaRecibido: fechaTxt_(t.FECHA_RECIBIDO),
      diferencia: txt_(t.DIFERENCIA_RESUELTA), solicitadoPor: txt_(t.SOLICITADO_POR), motivoRechazo: txt_(t.MOTIVO_RECHAZO),
    };
  });
}

/** Detalle completo para ver, recibir o imprimir el reporte del traslado. */
function getTraslado(token, id) {
  const ses = sesion_(token);
  const t = traslado_(id);
  if (!tieneSede_(ses, txt_(t.ORIGEN)) && !tieneSede_(ses, txt_(t.DESTINO))) throw new Error('No tienes acceso a este traslado.');
  const det = Repo.buscarTodos('TRASLADOS_DET', 'TRASLADO_ID', num_(id));
  const info = itemsPorId_(det.map(function (d) { return d.ITEM_ID; }));
  const verCosto = puede_(ses, 'ver_costos');
  const sedes = {}; sedes_().forEach(function (s) { sedes[s.codigo] = s; });
  return {
    id: num_(t.ID), numero: txt_(t.NUMERO), fecha: fechaTxt_(t.FECHA), origen: txt_(t.ORIGEN), destino: txt_(t.DESTINO), estado: txt_(t.ESTADO),
    origenNombre: (sedes[t.ORIGEN] || {}).nombre, destinoNombre: (sedes[t.DESTINO] || {}).nombre,
    origenRazon: (sedes[t.ORIGEN] || {}).razon, destinoRazon: (sedes[t.DESTINO] || {}).razon,
    emitidoPor: txt_(t.EMITIDO_POR), recibidoPor: txt_(t.RECIBIDO_POR), fechaRecibido: fechaTxt_(t.FECHA_RECIBIDO),
    observacion: txt_(t.OBSERVACION), obsRecepcion: txt_(t.OBS_RECEPCION), total: verCosto ? num_(t.TOTAL_COSTO) : null,
    diferencia: txt_(t.DIFERENCIA_RESUELTA), resueltoPor: txt_(t.RESUELTO_POR), obsResolucion: txt_(t.OBS_RESOLUCION),
    solicitadoPor: txt_(t.SOLICITADO_POR), fechaSolicitud: fechaTxt_(t.FECHA_SOLICITUD), motivoRechazo: txt_(t.MOTIVO_RECHAZO),
    empresa: config_('EMPRESA_NOMBRE', 'Repuestos Chinos'),
    items: det.map(function (d) {
      const it = info[String(num_(d.ITEM_ID))] || { art: {} };
      return {
        itemId: num_(d.ITEM_ID), codigoInterno: txt_(it.CODIGO_INTERNO), proveedor: txt_(it.PROVEEDOR), codigoProveedor: txt_(it.CODIGO_PROVEEDOR),
        descripcion: txt_(it.art.DESCRIPCION), aplicacion: txt_(it.art.APLICACION),
        solicitada: d.CANT_SOLICITADA === '' || d.CANT_SOLICITADA === undefined ? null : num_(d.CANT_SOLICITADA),
        existenciaOrigen: existencia_(num_(d.ITEM_ID), txt_(t.ORIGEN)),
        enviada: d.CANT_ENVIADA === '' ? null : num_(d.CANT_ENVIADA), recibida: d.CANT_RECIBIDA === '' ? null : num_(d.CANT_RECIBIDA), costo: verCosto ? num_(d.COSTO) : null,
      };
    }),
  };
}

function listarInterempresa(token) {
  const ses = sesion_(token);
  exigir_(ses, 'interempresa');
  return Repo.filas('INTEREMPRESA').filter(function (r) {
    return tieneSede_(ses, txt_(r.SEDE_DEUDORA)) || tieneSede_(ses, txt_(r.SEDE_ACREEDORA));
  }).reverse().map(function (r) {
    return { id: num_(r.ID), fecha: fechaTxt_(r.FECHA), documento: txt_(r.DOCUMENTO), deudora: txt_(r.SEDE_DEUDORA), acreedora: txt_(r.SEDE_ACREEDORA), monto: num_(r.MONTO_USD), estado: txt_(r.ESTADO) };
  });
}
