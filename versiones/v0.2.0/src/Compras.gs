/**
 * ERP Repuestos Chinos — Compras a proveedores y cuentas por pagar.
 * Registrar una compra = recibir la mercancía en la tienda que compra:
 *   suma stock (kárdex COMPRA), actualiza el costo con el último costo (COSTO_ANT ← COSTO_ACT ← costo de la compra)
 *   y, si es a crédito o consignación, deja el saldo por pagar con su vencimiento.
 */

const CONDICIONES_COMPRA = ['CONTADO', 'CREDITO', 'CONSIGNACION'];

/**
 * datos: {sede, proveedor, factura, fechaFactura (yyyy-mm-dd), condicion, dias, observacion,
 *         items:[{codigo, cantidad, costo}]}
 */
function registrarCompra(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'compra_registrar');
  const sede = txt_(datos.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const proveedor = txt_(datos.proveedor).toUpperCase();
  if (!proveedor) throw new Error('Indica el proveedor.');
  const factura = txt_(datos.factura).toUpperCase();
  if (!factura) throw new Error('Indica el número de factura o nota del proveedor.');
  const condicion = txt_(datos.condicion).toUpperCase();
  if (CONDICIONES_COMPRA.indexOf(condicion) < 0) throw new Error('Condición de compra no válida.');
  const dias = condicion === 'CONTADO' ? 0 : Math.max(0, Math.floor(num_(datos.dias !== undefined && datos.dias !== '' ? datos.dias : config_('DIAS_CREDITO_PROVEEDOR', '30'))));
  const ffac = datos.fechaFactura ? new Date(datos.fechaFactura + 'T12:00:00') : new Date();
  const items = [];
  (datos.items || []).forEach(function (i) {
    const c = txt_(i.codigo), q = num_(i.cantidad), k = redondear_(num_(i.costo), 4);
    if (!c) return;
    if (!(q > 0) || Math.floor(q) !== q) throw new Error('Cantidad inválida en ' + c + '.');
    if (!(k > 0)) throw new Error('Indica el costo unitario de ' + c + '.');
    const ya = items.find(function (x) { return x.codigo === c && x.costo === k; });
    if (ya) ya.cantidad += q; else items.push({ codigo: c, cantidad: q, costo: k });
  });
  if (!items.length) throw new Error('La compra no tiene artículos.');

  return conLock_(function () {
    const dup = objetos_('COMPRAS').find(function (x) { return x.ESTADO !== 'ANULADA' && txt_(x.PROVEEDOR) === proveedor && txt_(x.FACTURA) === factura; });
    if (dup) throw new Error('La factura ' + factura + ' de ' + proveedor + ' ya está registrada (' + dup.NUMERO + ').');
    const arts = articulosDe_(items.map(function (i) { return i.codigo; }));
    let total = 0;
    const det = items.map(function (i) {
      const a = arts[i.codigo];
      if (!a) throw new Error('No existe el artículo ' + i.codigo + '. Créalo primero en «Nuevo artículo».');
      const t = redondear_(i.cantidad * i.costo);
      total += t;
      return { CODIGO: i.codigo, CANTIDAD: i.cantidad, COSTO: i.costo, COSTO_ANTERIOR: num_(a.COSTO_ACT), TOTAL: t };
    });
    total = redondear_(total);
    const id = siguiente_('COMPRA');
    const numero = correlativo_('CP', sede);
    const compra = {
      ID: id, NUMERO: numero, SEDE: sede, FECHA: new Date(), PROVEEDOR: proveedor, FACTURA: factura, FECHA_FACTURA: ffac,
      CONDICION: condicion, DIAS: dias, VENCE: condicion === 'CONTADO' ? '' : sumarDias_(ffac, dias), TOTAL_USD: total,
      PAGADO_USD: condicion === 'CONTADO' ? total : 0, SALDO_USD: condicion === 'CONTADO' ? 0 : total,
      ESTADO: condicion === 'CONTADO' ? 'PAGADA' : 'POR_PAGAR', REGISTRADO_POR: ses.usuario, OBSERVACION: txt_(datos.observacion), TRAZA: 'ORIGINAL',
    };
    moverStock_(det.map(function (d) {
      return { codigo: d.CODIGO, sede: sede, cantidad: d.CANTIDAD, tipo: 'COMPRA', documento: numero, costo: d.COSTO, obs: proveedor + ' ' + factura };
    }), ses);
    agregar_('COMPRAS', [compra]);
    agregar_('COMPRAS_DET', det.map(function (d) { d.COMPRA_ID = id; return d; }));

    // Último costo: actualiza el artículo si cambió y avisa qué precios sugeridos quedaron por encima del precio actual.
    const ahora = new Date(), avisos = [], ultimo = {};
    items.forEach(function (i) { ultimo[i.codigo] = i.costo; });
    Object.keys(ultimo).forEach(function (c) {
      const a = arts[c], nuevo = ultimo[c], previo = num_(a.COSTO_ACT);
      if (Math.abs(nuevo - previo) < 0.0001) return;
      actualizarFila_('ARTICULOS', a._fila, { COSTO_ANT: previo, COSTO_ACT: nuevo, ACTUALIZADO: ahora, ACTUALIZADO_POR: ses.usuario });
      const sug = preciosSugeridos_(txt_(a.PROVEEDOR), nuevo);
      const ref = sug.NORMAL || sug[Object.keys(sug)[0]];
      avisos.push({ codigo: c, articulo: txt_(a.ARTICULO), costoAnterior: previo, costoNuevo: nuevo, precio: num_(a.PRECIO),
                    sugerido: ref ? ref.precio : null, revisar: !!ref && ref.precio > num_(a.PRECIO) + 0.009 });
    });
    if (avisos.length) tocarCatalogo_();
    auditar_(ses, 'COMPRAS', 'REGISTRAR', numero, { proveedor: proveedor, factura: factura, condicion: condicion, total: total, costosCambiados: avisos.length });
    return { id: id, numero: numero, total: total, costos: avisos };
  });
}

function compraResumen_(c) {
  const vence = fecha_(c.VENCE);
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  return {
    id: num_(c.ID), numero: txt_(c.NUMERO), sede: txt_(c.SEDE), fecha: fechaTxt_(c.FECHA), proveedor: txt_(c.PROVEEDOR), factura: txt_(c.FACTURA),
    fechaFactura: diaTxt_(c.FECHA_FACTURA), condicion: txt_(c.CONDICION), dias: num_(c.DIAS), vence: diaTxt_(c.VENCE),
    diasParaVencer: vence && num_(c.SALDO_USD) > 0.009 ? Math.round((new Date(vence).setHours(0, 0, 0, 0) - hoy) / 86400000) : null,
    total: num_(c.TOTAL_USD), pagado: num_(c.PAGADO_USD), saldo: num_(c.SALDO_USD), estado: txt_(c.ESTADO), registradoPor: txt_(c.REGISTRADO_POR),
    observacion: txt_(c.OBSERVACION), traza: txt_(c.TRAZA) || 'ORIGINAL', modificadoPor: txt_(c.MODIFICADO_POR), fechaMod: fechaTxt_(c.FECHA_MOD),
  };
}

/** filtro: {sede, texto (con *), estado, condicion, desde, hasta} */
function listarCompras(token, filtro) {
  const ses = sesion_(token);
  if (!puede_(ses, 'compra_ver')) exigir_(ses, 'cxp');
  filtro = filtro || {};
  const desde = filtro.desde ? new Date(filtro.desde + 'T00:00:00') : null;
  const hasta = filtro.hasta ? new Date(filtro.hasta + 'T23:59:59') : null;
  const t = txt_(filtro.texto).toLowerCase().split('*').map(function (s) { return s.trim(); }).filter(String);
  const verCostos = puede_(ses, 'ver_costos') || puede_(ses, 'cxp');
  return objetos_('COMPRAS').filter(function (c) {
    if (!visibleSede_(ses, txt_(c.SEDE))) return false;
    if (filtro.sede && c.SEDE !== filtro.sede) return false;
    if (filtro.estado && c.ESTADO !== filtro.estado) return false;
    if (filtro.condicion && c.CONDICION !== filtro.condicion) return false;
    const f = fecha_(c.FECHA);
    if (desde && f < desde) return false;
    if (hasta && f > hasta) return false;
    const texto = (c.NUMERO + ' ' + c.PROVEEDOR + ' ' + c.FACTURA).toLowerCase();
    return t.every(function (x) { return texto.indexOf(x) >= 0; });
  }).sort(function (a, b) { return num_(b.ID) - num_(a.ID); }).slice(0, 300).map(function (c) {
    const r = compraResumen_(c);
    if (!verCostos) { r.total = null; r.pagado = null; r.saldo = null; }
    return r;
  });
}

function getCompra(token, id) {
  const ses = sesion_(token);
  if (!puede_(ses, 'compra_ver')) exigir_(ses, 'cxp');
  const c = objetos_('COMPRAS').find(function (x) { return String(x.ID) === String(id); });
  if (!c) throw new Error('No existe la compra ' + id + '.');
  if (!visibleSede_(ses, txt_(c.SEDE))) throw new Error('No tienes acceso a las compras de ' + c.SEDE + '.');
  const r = compraResumen_(c);
  r.motivoAnulacion = txt_(c.MOTIVO_ANULACION);
  const det = objetos_('COMPRAS_DET').filter(function (d) { return String(d.COMPRA_ID) === String(id); });
  const arts = articulosDe_(det.map(function (d) { return txt_(d.CODIGO); }));
  r.items = det.map(function (d) {
    const a = arts[txt_(d.CODIGO)] || {};
    return { codigo: txt_(d.CODIGO), articulo: txt_(a.ARTICULO), aplicacion: txt_(a.APLICACION), cantidad: num_(d.CANTIDAD), costo: num_(d.COSTO),
             costoAnterior: num_(d.COSTO_ANTERIOR), total: num_(d.TOTAL) };
  });
  r.pagos = objetos_('PAGOS_PROVEEDOR').filter(function (p) { return String(p.COMPRA_ID) === String(id); }).map(function (p) {
    return { fecha: fechaTxt_(p.FECHA), metodo: txt_(p.METODO), monto: num_(p.MONTO_USD), referencia: txt_(p.REFERENCIA), usuario: txt_(p.USUARIO) };
  });
  const s = sedes_().find(function (x) { return x.codigo === r.sede; }) || {};
  r.sedeNombre = s.nombre || ''; r.sedeRazon = s.razon || ''; r.sedeRif = s.rif || '';
  r.empresa = config_('EMPRESA_NOMBRE', 'Repuestos Chinos');
  return r;
}

/** Modifica los datos de cabecera (no los artículos). Deja la traza MODIFICADO y el antes/después en auditoría. */
function modificarCompra(token, id, cambios) {
  const ses = sesion_(token);
  exigir_(ses, 'compra_modificar');
  cambios = cambios || {};
  if (txt_(cambios.motivo).length < 5) throw new Error('Indica el motivo de la modificación.');
  return conLock_(function () {
    const c = objetos_('COMPRAS').find(function (x) { return String(x.ID) === String(id); });
    if (!c) throw new Error('No existe la compra ' + id + '.');
    if (c.ESTADO === 'ANULADA') throw new Error('La compra ' + c.NUMERO + ' está anulada.');
    exigirSede_(ses, txt_(c.SEDE));
    ses.sede = txt_(c.SEDE);
    const upd = {};
    if (cambios.factura !== undefined && txt_(cambios.factura)) upd.FACTURA = txt_(cambios.factura).toUpperCase();
    if (cambios.observacion !== undefined) upd.OBSERVACION = txt_(cambios.observacion);
    if (cambios.fechaFactura) upd.FECHA_FACTURA = new Date(cambios.fechaFactura + 'T12:00:00');
    if (cambios.condicion) {
      const cond = txt_(cambios.condicion).toUpperCase();
      if (CONDICIONES_COMPRA.indexOf(cond) < 0) throw new Error('Condición de compra no válida.');
      upd.CONDICION = cond;
    }
    if (cambios.dias !== undefined && cambios.dias !== '') upd.DIAS = Math.max(0, Math.floor(num_(cambios.dias)));
    const cond = upd.CONDICION || c.CONDICION;
    const pagos = objetos_('PAGOS_PROVEEDOR').filter(function (p) { return String(p.COMPRA_ID) === String(id); });
    const pagado = pagos.reduce(function (s, p) { return s + num_(p.MONTO_USD); }, 0);
    if (cond === 'CONTADO') {
      upd.DIAS = 0; upd.VENCE = ''; upd.PAGADO_USD = num_(c.TOTAL_USD); upd.SALDO_USD = 0; upd.ESTADO = 'PAGADA';
    } else {
      const dias = upd.DIAS !== undefined ? upd.DIAS : num_(c.DIAS);
      upd.VENCE = sumarDias_(fecha_(upd.FECHA_FACTURA || c.FECHA_FACTURA || c.FECHA), dias);
      upd.PAGADO_USD = redondear_(pagado); upd.SALDO_USD = redondear_(Math.max(0, num_(c.TOTAL_USD) - pagado));
      upd.ESTADO = upd.SALDO_USD > 0.009 ? 'POR_PAGAR' : 'PAGADA';
    }
    const antes = {};
    Object.keys(upd).forEach(function (k) {
      const a = c[k] instanceof Date ? c[k].getTime() : String(c[k]);
      const b = upd[k] instanceof Date ? upd[k].getTime() : String(upd[k]);
      if (a === b) delete upd[k]; else antes[k] = c[k] instanceof Date ? diaTxt_(c[k]) : c[k];
    });
    if (!Object.keys(upd).length) return { numero: c.NUMERO, sinCambios: true };
    if (upd.FACTURA) {
      const dup = objetos_('COMPRAS').find(function (x) { return x.ID !== c.ID && x.ESTADO !== 'ANULADA' && txt_(x.PROVEEDOR) === txt_(c.PROVEEDOR) && txt_(x.FACTURA) === upd.FACTURA; });
      if (dup) throw new Error('La factura ' + upd.FACTURA + ' ya está registrada en ' + dup.NUMERO + '.');
    }
    upd.TRAZA = 'MODIFICADO'; upd.MODIFICADO_POR = ses.usuario; upd.FECHA_MOD = new Date();
    actualizarFila_('COMPRAS', c._fila, upd);
    const despues = {}; Object.keys(upd).forEach(function (k) { despues[k] = upd[k] instanceof Date ? diaTxt_(upd[k]) : upd[k]; });
    auditar_(ses, 'COMPRAS', 'MODIFICAR', c.NUMERO, { motivo: txt_(cambios.motivo), antes: antes, despues: despues });
    return { numero: c.NUMERO };
  });
}

/** Anula una compra: retira la mercancía de la tienda. El costo del artículo no se revierte. */
function anularCompra(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'compra_anular');
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const c = objetos_('COMPRAS').find(function (x) { return String(x.ID) === String(id); });
    if (!c) throw new Error('No existe la compra ' + id + '.');
    if (c.ESTADO === 'ANULADA') throw new Error('La compra ' + c.NUMERO + ' ya está anulada.');
    const pagos = objetos_('PAGOS_PROVEEDOR').filter(function (p) { return String(p.COMPRA_ID) === String(id); });
    if (c.CONDICION !== 'CONTADO' && pagos.length) throw new Error('La compra tiene pagos registrados al proveedor: no se puede anular.');
    const sede = txt_(c.SEDE);
    exigirSede_(ses, sede);
    ses.sede = sede;
    const det = objetos_('COMPRAS_DET').filter(function (d) { return String(d.COMPRA_ID) === String(id); });
    moverStock_(det.map(function (d) {
      return { codigo: txt_(d.CODIGO), sede: sede, cantidad: -num_(d.CANTIDAD), tipo: 'COMPRA_ANULADA', documento: c.NUMERO, costo: num_(d.COSTO), obs: txt_(motivo) };
    }), ses);
    actualizarFila_('COMPRAS', c._fila, { ESTADO: 'ANULADA', SALDO_USD: 0, MOTIVO_ANULACION: txt_(motivo), TRAZA: 'MODIFICADO', MODIFICADO_POR: ses.usuario, FECHA_MOD: new Date() });
    auditar_(ses, 'COMPRAS', 'ANULAR', c.NUMERO, { motivo: txt_(motivo), total: num_(c.TOTAL_USD) });
    return { numero: c.NUMERO };
  });
}

/** Pago (total o parcial) a una compra a crédito o en consignación. */
function pagarCompra(token, id, pago) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  pago = pago || {};
  return conLock_(function () {
    const c = objetos_('COMPRAS').find(function (x) { return String(x.ID) === String(id); });
    if (!c) throw new Error('No existe la compra ' + id + '.');
    if (c.ESTADO !== 'POR_PAGAR') throw new Error('La compra ' + c.NUMERO + ' no tiene saldo por pagar.');
    exigirSede_(ses, txt_(c.SEDE));
    ses.sede = txt_(c.SEDE);
    const monto = redondear_(num_(pago.monto));
    if (!(monto > 0)) throw new Error('Indica el monto del pago.');
    const saldo = num_(c.SALDO_USD);
    if (monto > saldo + 0.009) throw new Error('El pago ($ ' + monto.toFixed(2) + ') supera el saldo ($ ' + saldo.toFixed(2) + ').');
    if (!txt_(pago.metodo)) throw new Error('Indica cómo se pagó.');
    agregar_('PAGOS_PROVEEDOR', [{
      ID: siguiente_('PAGO_PROVEEDOR'), FECHA: new Date(), COMPRA_ID: c.ID, NUMERO: c.NUMERO, SEDE: c.SEDE, PROVEEDOR: c.PROVEEDOR,
      METODO: txt_(pago.metodo), MONTO_USD: monto, REFERENCIA: txt_(pago.referencia), USUARIO: ses.usuario,
    }]);
    const nuevo = redondear_(Math.max(0, saldo - monto));
    actualizarFila_('COMPRAS', c._fila, { PAGADO_USD: redondear_(num_(c.PAGADO_USD) + monto), SALDO_USD: nuevo, ESTADO: nuevo > 0.009 ? 'POR_PAGAR' : 'PAGADA' });
    auditar_(ses, 'CXP', 'PAGO', c.NUMERO, { monto: monto, saldo: nuevo, metodo: txt_(pago.metodo) });
    return { numero: c.NUMERO, saldo: nuevo };
  });
}

/** Cuentas por pagar: compras con saldo, ordenadas por vencimiento. */
function listarCxp(token, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  return objetos_('COMPRAS').filter(function (c) {
    return c.ESTADO === 'POR_PAGAR' && visibleSede_(ses, txt_(c.SEDE)) && (!sede || c.SEDE === sede);
  }).map(compraResumen_).sort(function (a, b) { return (a.diasParaVencer === null ? 9999 : a.diasParaVencer) - (b.diasParaVencer === null ? 9999 : b.diasParaVencer); });
}
