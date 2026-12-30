/**
 * ERP Repuestos Chinos — Traslados entre tiendas.
 * Emitir: descuenta del ORIGEN y queda EN_TRANSITO.
 * Recibir: suma en el DESTINO lo realmente recibido y crea la CXC/CXP interempresa a costo.
 * Anular (solo EN_TRANSITO): devuelve el stock al ORIGEN.
 */

function emitirTraslado(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'traslado_emitir');
  const origen = txt_(datos.origen), destino = txt_(datos.destino);
  exigirSede_(ses, origen);
  ses.sede = origen;
  if (!destino || destino === origen) throw new Error('Selecciona una tienda destino distinta al origen.');
  if (!sedes_().some(function (s) { return s.codigo === destino && s.activa; })) throw new Error('La sede destino no existe o está inactiva.');
  const items = agruparItems_(datos.items);
  if (!items.length) throw new Error('Agrega al menos un artículo con cantidad mayor a cero.');

  return conLock_(function () {
    const costos = costosDe_(items.map(function (i) { return i.codigo; }));
    const id = siguiente_('TRASLADO');
    const numero = 'TR-' + origen + '-' + ('000000' + siguiente_('TRASLADO_' + origen)).slice(-6);
    let total = 0;
    const det = items.map(function (i) {
      if (costos[i.codigo] === undefined) throw new Error('No existe el artículo ' + i.codigo);
      total += costos[i.codigo] * i.cantidad;
      return { TRASLADO_ID: id, CODIGO: i.codigo, CANT_ENVIADA: i.cantidad, CANT_RECIBIDA: '', COSTO: costos[i.codigo] };
    });
    moverStock_(items.map(function (i) {
      return { codigo: i.codigo, sede: origen, cantidad: -i.cantidad, tipo: 'TRASLADO_SALIDA', documento: numero, costo: costos[i.codigo], obs: 'Hacia ' + destino };
    }), ses);
    agregar_('TRASLADOS', [{
      ID: id, NUMERO: numero, FECHA: new Date(), ORIGEN: origen, DESTINO: destino, ESTADO: 'EN_TRANSITO',
      EMITIDO_POR: ses.usuario, OBSERVACION: txt_(datos.observacion), TOTAL_COSTO: redondear_(total),
    }]);
    agregar_('TRASLADOS_DET', det);
    auditar_(ses, 'TRASLADOS', 'EMITIR', numero, { destino: destino, items: items });
    return { id: id, numero: numero };
  });
}

function recibirTraslado(token, id, recibidos, observacion) {
  const ses = sesion_(token);
  exigir_(ses, 'traslado_recibir');
  return conLock_(function () {
    const t = objetos_('TRASLADOS').find(function (x) { return String(x.ID) === String(id); });
    if (!t) throw new Error('No existe el traslado ' + id);
    if (t.ESTADO !== 'EN_TRANSITO') throw new Error('El traslado ' + t.NUMERO + ' no está en tránsito (' + t.ESTADO + ').');
    const destino = txt_(t.DESTINO);
    exigirSede_(ses, destino);
    ses.sede = destino;
    const mapa = {};
    (recibidos || []).forEach(function (r) { mapa[txt_(r.codigo)] = num_(r.cantidad); });
    const shDet = hoja_('TRASLADOS_DET');
    const hDet = encabezados_(shDet);
    const colRec = hDet.indexOf('CANT_RECIBIDA') + 1;
    const det = objetos_('TRASLADOS_DET').filter(function (d) { return String(d.TRASLADO_ID) === String(id); });
    let diferencia = false, montoRecibido = 0;
    const movs = [];
    det.forEach(function (d) {
      const c = txt_(d.CODIGO), env = num_(d.CANT_ENVIADA);
      const rec = mapa[c] === undefined ? env : mapa[c];
      if (rec < 0 || rec > env) throw new Error('Cantidad recibida inválida para ' + c + ' (enviado ' + env + ').');
      if (rec !== env) diferencia = true;
      montoRecibido += rec * num_(d.COSTO);
      shDet.getRange(d._fila, colRec).setValue(rec);
      if (rec > 0) movs.push({ codigo: c, sede: destino, cantidad: rec, tipo: 'TRASLADO_ENTRADA', documento: t.NUMERO, costo: num_(d.COSTO), obs: 'Desde ' + t.ORIGEN });
    });
    if (diferencia && txt_(observacion).length < 5) throw new Error('Hay diferencias entre lo enviado y lo recibido: explica la diferencia en la observación.');
    moverStock_(movs, ses);
    actualizarFila_('TRASLADOS', t._fila, {
      ESTADO: diferencia ? 'RECIBIDO_CON_DIFERENCIA' : 'RECIBIDO', RECIBIDO_POR: ses.usuario, FECHA_RECIBIDO: new Date(), OBS_RECEPCION: txt_(observacion),
    });
    if (montoRecibido > 0) {
      agregar_('INTEREMPRESA', [{
        ID: siguiente_('INTEREMPRESA'), FECHA: new Date(), ORIGEN_DOC: 'TRASLADO', DOCUMENTO: t.NUMERO,
        SEDE_DEUDORA: destino, SEDE_ACREEDORA: txt_(t.ORIGEN), MONTO_USD: redondear_(montoRecibido), ESTADO: 'PENDIENTE',
        OBSERVACION: 'Traslado valorado a costo',
      }]);
    }
    auditar_(ses, 'TRASLADOS', 'RECIBIR', t.NUMERO, { diferencia: diferencia, recibidos: recibidos, obs: observacion });
    return { id: id, numero: t.NUMERO, diferencia: diferencia };
  });
}

function anularTraslado(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'traslado_anular');
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const t = objetos_('TRASLADOS').find(function (x) { return String(x.ID) === String(id); });
    if (!t) throw new Error('No existe el traslado ' + id);
    if (t.ESTADO !== 'EN_TRANSITO') throw new Error('Solo se pueden anular traslados en tránsito.');
    exigirSede_(ses, txt_(t.ORIGEN));
    ses.sede = txt_(t.ORIGEN);
    const movs = objetos_('TRASLADOS_DET').filter(function (d) { return String(d.TRASLADO_ID) === String(id); }).map(function (d) {
      return { codigo: txt_(d.CODIGO), sede: txt_(t.ORIGEN), cantidad: num_(d.CANT_ENVIADA), tipo: 'TRASLADO_ANULADO', documento: t.NUMERO, costo: num_(d.COSTO), obs: txt_(motivo) };
    });
    moverStock_(movs, ses);
    actualizarFila_('TRASLADOS', t._fila, { ESTADO: 'ANULADO', OBS_RECEPCION: 'ANULADO: ' + txt_(motivo) });
    auditar_(ses, 'TRASLADOS', 'ANULAR', t.NUMERO, txt_(motivo));
    return { id: id, numero: t.NUMERO };
  });
}

function listarTraslados(token, filtro) {
  const ses = sesion_(token);
  if (!puede_(ses, 'traslado_emitir') && !puede_(ses, 'traslado_recibir')) exigir_(ses, 'traslado_emitir');
  filtro = filtro || {};
  return objetos_('TRASLADOS').filter(function (t) {
    if (!tieneSede_(ses, txt_(t.ORIGEN)) && !tieneSede_(ses, txt_(t.DESTINO))) return false;
    if (filtro.estado && t.ESTADO !== filtro.estado) return false;
    if (filtro.sede && t.ORIGEN !== filtro.sede && t.DESTINO !== filtro.sede) return false;
    return true;
  }).reverse().slice(0, 300).map(function (t) {
    return {
      id: t.ID, numero: t.NUMERO, fecha: fechaTxt_(t.FECHA), origen: t.ORIGEN, destino: t.DESTINO, estado: t.ESTADO,
      emitidoPor: t.EMITIDO_POR, recibidoPor: t.RECIBIDO_POR, fechaRecibido: fechaTxt_(t.FECHA_RECIBIDO),
    };
  });
}

/** Detalle completo para ver, recibir o imprimir el reporte del traslado. */
function getTraslado(token, id) {
  const ses = sesion_(token);
  const t = objetos_('TRASLADOS').find(function (x) { return String(x.ID) === String(id); });
  if (!t) throw new Error('No existe el traslado ' + id);
  if (!tieneSede_(ses, txt_(t.ORIGEN)) && !tieneSede_(ses, txt_(t.DESTINO))) throw new Error('No tienes acceso a este traslado.');
  const nombres = {};
  const sh = hoja_('ARTICULOS'); const h = encabezados_(sh);
  const det = objetos_('TRASLADOS_DET').filter(function (d) { return String(d.TRASLADO_ID) === String(id); });
  const buscados = {}; det.forEach(function (d) { buscados[txt_(d.CODIGO)] = true; });
  sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), h.length).getValues().forEach(function (r) {
    const c = txt_(r[h.indexOf('CODIGO')]);
    if (buscados[c]) nombres[c] = { articulo: txt_(r[h.indexOf('ARTICULO')]), aplicacion: txt_(r[h.indexOf('APLICACION')]) };
  });
  const verCosto = puede_(ses, 'ver_costos');
  const sedes = {}; sedes_().forEach(function (s) { sedes[s.codigo] = s; });
  return {
    id: t.ID, numero: t.NUMERO, fecha: fechaTxt_(t.FECHA), origen: t.ORIGEN, destino: t.DESTINO, estado: t.ESTADO,
    origenNombre: (sedes[t.ORIGEN] || {}).nombre, destinoNombre: (sedes[t.DESTINO] || {}).nombre,
    origenRazon: (sedes[t.ORIGEN] || {}).razon, destinoRazon: (sedes[t.DESTINO] || {}).razon,
    emitidoPor: t.EMITIDO_POR, recibidoPor: t.RECIBIDO_POR, fechaRecibido: fechaTxt_(t.FECHA_RECIBIDO),
    observacion: t.OBSERVACION, obsRecepcion: t.OBS_RECEPCION, total: verCosto ? num_(t.TOTAL_COSTO) : null,
    empresa: config_('EMPRESA_NOMBRE', 'Repuestos Chinos'),
    items: det.map(function (d) {
      const c = txt_(d.CODIGO);
      return {
        codigo: c, articulo: (nombres[c] || {}).articulo || '', aplicacion: (nombres[c] || {}).aplicacion || '',
        enviada: num_(d.CANT_ENVIADA), recibida: d.CANT_RECIBIDA === '' ? null : num_(d.CANT_RECIBIDA),
        costo: verCosto ? num_(d.COSTO) : null,
      };
    }),
  };
}

function listarInterempresa(token) {
  const ses = sesion_(token);
  exigir_(ses, 'interempresa');
  return objetos_('INTEREMPRESA').filter(function (r) {
    return tieneSede_(ses, txt_(r.SEDE_DEUDORA)) || tieneSede_(ses, txt_(r.SEDE_ACREEDORA));
  }).reverse().map(function (r) {
    return { id: r.ID, fecha: fechaTxt_(r.FECHA), documento: r.DOCUMENTO, deudora: r.SEDE_DEUDORA, acreedora: r.SEDE_ACREEDORA, monto: num_(r.MONTO_USD), estado: r.ESTADO };
  });
}

function agruparItems_(items) {
  const m = {};
  (items || []).forEach(function (i) {
    const c = txt_(i.codigo), q = num_(i.cantidad);
    if (c && q > 0) m[c] = (m[c] || 0) + q;
  });
  return Object.keys(m).map(function (c) { return { codigo: c, cantidad: m[c] }; });
}
