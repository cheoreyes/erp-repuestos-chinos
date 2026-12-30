/**
 * ERP Repuestos Chinos — Ajustes de inventario.
 * Flujo: se solicita (POSITIVO o NEGATIVO, con motivo y justificación) → queda PENDIENTE
 * → un usuario con permiso "ajuste_aprobar" lo APRUEBA (mueve el stock) o lo RECHAZA.
 */

function crearAjuste(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'ajuste_solicitar');
  const sede = txt_(datos.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const tipo = txt_(datos.tipo).toUpperCase();
  if (['POSITIVO', 'NEGATIVO'].indexOf(tipo) < 0) throw new Error('El ajuste debe ser POSITIVO o NEGATIVO.');
  if (!txt_(datos.motivo)) throw new Error('Selecciona el motivo del ajuste.');
  if (txt_(datos.justificacion).length < 10) throw new Error('La justificación es obligatoria (mínimo 10 caracteres).');
  const items = (datos.items || []).map(function (i) { return { codigo: txt_(i.codigo), cantidad: num_(i.cantidad) }; })
    .filter(function (i) { return i.codigo && i.cantidad > 0; });
  if (!items.length) throw new Error('Agrega al menos un artículo con cantidad mayor a cero.');

  return conLock_(function () {
    const costos = costosDe_(items.map(function (i) { return i.codigo; }));
    const id = siguiente_('AJUSTE');
    let total = 0;
    const det = items.map(function (i) {
      const c = costos[i.codigo];
      if (c === undefined) throw new Error('No existe el artículo ' + i.codigo);
      total += c * i.cantidad;
      return { AJUSTE_ID: id, CODIGO: i.codigo, CANTIDAD: i.cantidad, COSTO: c };
    });
    agregar_('AJUSTES', [{
      ID: id, FECHA: new Date(), SEDE: sede, TIPO: tipo, MOTIVO: txt_(datos.motivo), JUSTIFICACION: txt_(datos.justificacion),
      ESTADO: 'PENDIENTE', SOLICITADO_POR: ses.usuario, TOTAL_COSTO: redondear_(total),
    }]);
    agregar_('AJUSTES_DET', det);
    auditar_(ses, 'AJUSTES', 'SOLICITAR', 'AJ-' + id, { tipo: tipo, items: items });
    return { id: id };
  });
}

function listarAjustes(token, filtro) {
  const ses = sesion_(token);
  if (!puede_(ses, 'ajuste_solicitar') && !puede_(ses, 'ajuste_aprobar')) exigir_(ses, 'ajuste_solicitar');
  filtro = filtro || {};
  const det = {};
  objetos_('AJUSTES_DET').forEach(function (d) {
    (det[d.AJUSTE_ID] = det[d.AJUSTE_ID] || []).push({ codigo: txt_(d.CODIGO), cantidad: num_(d.CANTIDAD), costo: num_(d.COSTO) });
  });
  const verCosto = puede_(ses, 'ver_costos');
  return objetos_('AJUSTES').filter(function (a) {
    if (!tieneSede_(ses, txt_(a.SEDE))) return false;
    if (filtro.estado && a.ESTADO !== filtro.estado) return false;
    if (filtro.sede && a.SEDE !== filtro.sede) return false;
    return true;
  }).reverse().slice(0, 300).map(function (a) {
    return {
      id: a.ID, fecha: fechaTxt_(a.FECHA), sede: a.SEDE, tipo: a.TIPO, motivo: a.MOTIVO, justificacion: a.JUSTIFICACION,
      estado: a.ESTADO, solicitadoPor: a.SOLICITADO_POR, resueltoPor: a.RESUELTO_POR, fechaResuelto: fechaTxt_(a.FECHA_RESUELTO),
      comentario: a.COMENTARIO, total: verCosto ? num_(a.TOTAL_COSTO) : null,
      items: (det[a.ID] || []).map(function (i) { if (!verCosto) delete i.costo; return i; }),
    };
  });
}

function resolverAjuste(token, id, aprobar, comentario) {
  const ses = sesion_(token);
  exigir_(ses, 'ajuste_aprobar');
  return conLock_(function () {
    const a = objetos_('AJUSTES').find(function (x) { return String(x.ID) === String(id); });
    if (!a) throw new Error('No existe el ajuste ' + id);
    if (a.ESTADO !== 'PENDIENTE') throw new Error('El ajuste ya fue ' + String(a.ESTADO).toLowerCase() + '.');
    exigirSede_(ses, txt_(a.SEDE));
    ses.sede = txt_(a.SEDE);
    if (a.SOLICITADO_POR === ses.usuario && config_('AJUSTE_AUTOAPROBAR', 'NO') !== 'SI') {
      throw new Error('No puedes resolver un ajuste que tú mismo solicitaste. Debe hacerlo otro supervisor.');
    }
    if (!aprobar && txt_(comentario).length < 5) throw new Error('Indica el motivo del rechazo.');
    if (aprobar) {
      const signo = a.TIPO === 'NEGATIVO' ? -1 : 1;
      const movs = objetos_('AJUSTES_DET').filter(function (d) { return String(d.AJUSTE_ID) === String(id); }).map(function (d) {
        return {
          codigo: txt_(d.CODIGO), sede: txt_(a.SEDE), cantidad: signo * num_(d.CANTIDAD),
          tipo: a.TIPO === 'NEGATIVO' ? 'AJUSTE_NEGATIVO' : 'AJUSTE_POSITIVO', documento: 'AJ-' + id,
          costo: num_(d.COSTO), obs: txt_(a.MOTIVO),
        };
      });
      moverStock_(movs, ses);
    }
    actualizarFila_('AJUSTES', a._fila, {
      ESTADO: aprobar ? 'APROBADO' : 'RECHAZADO', RESUELTO_POR: ses.usuario, FECHA_RESUELTO: new Date(), COMENTARIO: txt_(comentario),
    });
    auditar_(ses, 'AJUSTES', aprobar ? 'APROBAR' : 'RECHAZAR', 'AJ-' + id, txt_(comentario));
    return { id: id, estado: aprobar ? 'APROBADO' : 'RECHAZADO' };
  });
}

/** Costo actual (USD) de varios códigos. */
function costosDe_(codigos) {
  const sh = hoja_('ARTICULOS');
  const h = encabezados_(sh);
  const iC = h.indexOf('CODIGO'), iK = h.indexOf('COSTO_ACT');
  const buscados = {};
  codigos.forEach(function (c) { buscados[c] = true; });
  const res = {};
  sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), h.length).getValues().forEach(function (r) {
    const c = txt_(r[iC]);
    if (buscados[c] && res[c] === undefined) res[c] = num_(r[iK]);
  });
  return res;
}
