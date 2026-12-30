/**
 * ERP Repuestos Chinos v2 — Ajustes de inventario.
 * Flujo: se solicita (POSITIVO o NEGATIVO, con motivo y justificación) → PENDIENTE
 * → un supervisor con "ajuste_aprobar" lo APRUEBA (mueve el stock) o lo RECHAZA.
 * La CLASE del motivo define el movimiento del kárdex: AJUSTE_POSITIVO / AJUSTE_NEGATIVO, PERDIDA o DEVOLUCION.
 */

function tipoKardexAjuste_(tipo, clase) {
  if (clase === 'PERDIDA') return 'PERDIDA';
  if (clase === 'DEVOLUCION') return tipo === 'POSITIVO' ? 'DEVOLUCION_ENTRADA' : 'DEVOLUCION_SALIDA';
  return tipo === 'POSITIVO' ? 'AJUSTE_POSITIVO' : 'AJUSTE_NEGATIVO';
}

function crearAjuste(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'ajuste_solicitar');
  const sede = txt_(datos.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const tipo = txt_(datos.tipo).toUpperCase();
  if (['POSITIVO', 'NEGATIVO'].indexOf(tipo) < 0) throw new Error('El ajuste debe ser POSITIVO o NEGATIVO.');
  const motivo = Repo.filas('MOTIVOS_AJUSTE').find(function (m) { return txt_(m.MOTIVO) === txt_(datos.motivo); });
  if (!motivo) throw new Error('Selecciona el motivo del ajuste.');
  if (txt_(motivo.TIPO) !== 'AMBOS' && txt_(motivo.TIPO) !== tipo) throw new Error('El motivo «' + motivo.MOTIVO + '» no corresponde a un ajuste ' + tipo.toLowerCase() + '.');
  if (txt_(datos.justificacion).length < 10) throw new Error('La justificación es obligatoria (mínimo 10 caracteres).');
  const items = agruparItems_(datos.items);
  if (!items.length) throw new Error('Agrega al menos un artículo con cantidad mayor a cero.');

  return conLock_(function () {
    const info = itemsPorId_(items.map(function (i) { return i.itemId; }));
    const id = Repo.siguiente('AJUSTE');
    let total = 0;
    const det = items.map(function (i) {
      const it = info[String(i.itemId)];
      if (!it) throw new Error('No existe el ítem ' + i.itemId + '.');
      total += num_(it.COSTO_1) * i.cantidad;
      return { AJUSTE_ID: id, ITEM_ID: i.itemId, CANTIDAD: i.cantidad, COSTO: num_(it.COSTO_1) };
    });
    Repo.insertar('AJUSTES', [{
      ID: id, FECHA: new Date(), SEDE: sede, TIPO: tipo, MOTIVO: txt_(motivo.MOTIVO), CLASE: txt_(motivo.CLASE) || 'AJUSTE',
      JUSTIFICACION: txt_(datos.justificacion), ESTADO: 'PENDIENTE', SOLICITADO_POR: ses.usuario, TOTAL_COSTO: redondear_(total),
    }]);
    Repo.insertar('AJUSTES_DET', det);
    auditar_(ses, 'AJUSTES', 'SOLICITAR', 'AJ-' + id, { tipo: tipo, motivo: motivo.MOTIVO, items: items });
    return { id: id };
  });
}

function listarAjustes(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['ajuste_solicitar', 'ajuste_aprobar']);
  filtro = filtro || {};
  const lista = Repo.filas('AJUSTES').filter(function (a) {
    if (!tieneSede_(ses, txt_(a.SEDE))) return false;
    if (filtro.estado && a.ESTADO !== filtro.estado) return false;
    if (filtro.sede && a.SEDE !== filtro.sede) return false;
    return true;
  }).reverse().slice(0, 300);
  const ids = {}; lista.forEach(function (a) { ids[num_(a.ID)] = true; });
  const det = {};
  Repo.filas('AJUSTES_DET').forEach(function (d) {
    if (ids[num_(d.AJUSTE_ID)]) (det[num_(d.AJUSTE_ID)] = det[num_(d.AJUSTE_ID)] || []).push(d);
  });
  const todos = [];
  Object.keys(det).forEach(function (k) { det[k].forEach(function (d) { todos.push(d.ITEM_ID); }); });
  const info = itemsPorId_(todos);
  const verCosto = puede_(ses, 'ver_costos');
  return lista.map(function (a) {
    return {
      id: num_(a.ID), fecha: fechaTxt_(a.FECHA), sede: txt_(a.SEDE), tipo: txt_(a.TIPO), motivo: txt_(a.MOTIVO), clase: txt_(a.CLASE),
      justificacion: txt_(a.JUSTIFICACION), estado: txt_(a.ESTADO), solicitadoPor: txt_(a.SOLICITADO_POR), resueltoPor: txt_(a.RESUELTO_POR),
      fechaResuelto: fechaTxt_(a.FECHA_RESUELTO), comentario: txt_(a.COMENTARIO), total: verCosto ? num_(a.TOTAL_COSTO) : null,
      items: (det[num_(a.ID)] || []).map(function (d) {
        const it = info[String(num_(d.ITEM_ID))] || { art: {} };
        const r = { itemId: num_(d.ITEM_ID), codigoInterno: txt_(it.CODIGO_INTERNO), proveedor: txt_(it.PROVEEDOR), codigoProveedor: txt_(it.CODIGO_PROVEEDOR),
          descripcion: txt_(it.art.DESCRIPCION), cantidad: num_(d.CANTIDAD) };
        if (verCosto) r.costo = num_(d.COSTO);
        return r;
      }),
    };
  });
}

function resolverAjuste(token, id, aprobar, comentario) {
  const ses = sesion_(token);
  exigir_(ses, 'ajuste_aprobar');
  return conLock_(function () {
    const a = Repo.buscar('AJUSTES', 'ID', num_(id));
    if (!a) throw new Error('No existe el ajuste ' + id);
    if (a.ESTADO !== 'PENDIENTE') throw new Error('El ajuste ya fue ' + String(a.ESTADO).toLowerCase() + '.');
    exigirSede_(ses, txt_(a.SEDE));
    ses.sede = txt_(a.SEDE);
    // El administrador sí puede resolver sus propios ajustes; los demás necesitan a otro supervisor.
    if (mismoUsuario_(a.SOLICITADO_POR, ses.usuario) && !esAdmin_(ses) && config_('AJUSTE_AUTOAPROBAR', 'NO') !== 'SI') {
      throw new Error('No puedes resolver un ajuste que tú mismo solicitaste. Debe hacerlo otro supervisor.');
    }
    if (!aprobar && txt_(comentario).length < 5) throw new Error('Indica el motivo del rechazo.');
    if (aprobar) {
      const signo = a.TIPO === 'NEGATIVO' ? -1 : 1;
      const tipoK = tipoKardexAjuste_(txt_(a.TIPO), txt_(a.CLASE));
      moverStock_(Repo.buscarTodos('AJUSTES_DET', 'AJUSTE_ID', num_(id)).map(function (d) {
        return { itemId: num_(d.ITEM_ID), almacen: txt_(a.SEDE), cantidad: signo * num_(d.CANTIDAD), tipo: tipoK,
          documento: 'AJ-' + id, costo: num_(d.COSTO), obs: txt_(a.MOTIVO) };
      }), ses);
    }
    Repo.actualizar('AJUSTES', a._fila, {
      ESTADO: aprobar ? 'APROBADO' : 'RECHAZADO', RESUELTO_POR: ses.usuario, FECHA_RESUELTO: new Date(), COMENTARIO: txt_(comentario),
    });
    auditar_(ses, 'AJUSTES', aprobar ? 'APROBAR' : 'RECHAZAR', 'AJ-' + id, txt_(comentario));
    return { id: num_(id), estado: aprobar ? 'APROBADO' : 'RECHAZADO' };
  });
}
