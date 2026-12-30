/**
 * ERP Repuestos Chinos v2 — Compras a proveedores y cuentas por pagar.
 *
 * Registrar una compra = recibir la mercancía en la tienda que compra:
 *  1. El descuento global de la factura (ej. KEN) se reparte entre los artículos según su importe.
 *  2. El IVA de la factura se calcula sobre lo ya descontado y se suma al costo de cada artículo.
 *  3. Costo 1 = (importe − descuento + IVA) / cantidad. Costo 2 = Costo 1 × implícito del proveedor.
 *  4. Si el costo subió o bajó queda en el histórico y genera una alerta.
 *  5. Entra el stock (kárdex COMPRA) y, si es a crédito o consignación, queda el saldo por pagar.
 */

const CONDICIONES_COMPRA = ['CONTADO', 'CREDITO', 'CONSIGNACION'];

/**
 * Reparte descuento e IVA de una factura entre sus líneas.
 * lineas: [{cantidad, costo}] · descuento: {tipo: 'PCT'|'MONTO', valor, valor2 (% en cascada)} · ivaPct: 0..100 · ajuste: $ (+ o −)
 * Descuento 2: se aplica sobre lo que queda después del primero (10 % y 5 % = 14,5 %).
 * Ajuste (flete, redondeo): cambia el total a pagar y se reparte en el costo según el importe de cada línea.
 * Devuelve {lineas:[{importe, descuento, iva, ajuste, costoFinal}], subtotal, descuento (los dos), descuento1, descuento2, base, iva, ajuste, total}.
 */
function prorratearCompra_(lineas, descuento, ivaPct, ajuste) {
  const subtotal = lineas.reduce(function (s, l) { return s + l.cantidad * l.costo; }, 0);
  const tipo = descuento && descuento.tipo === 'MONTO' ? 'MONTO' : 'PCT';
  const valor = Math.max(0, num_(descuento && descuento.valor));
  const valor2 = Math.max(0, num_(descuento && descuento.valor2));
  const D1 = tipo === 'PCT' ? subtotal * valor / 100 : valor;
  if (tipo === 'PCT' && valor >= 100) throw new Error('El descuento debe ser menor a 100 %.');
  if (valor2 >= 100) throw new Error('El segundo descuento debe ser menor a 100 %.');
  if (D1 > subtotal + 1e-9) throw new Error('El descuento ($ ' + redondear_(D1) + ') no puede superar el subtotal ($ ' + redondear_(subtotal) + ').');
  const D2 = (subtotal - D1) * valor2 / 100;
  const D = D1 + D2;
  const iva = Math.max(0, num_(ivaPct)) / 100;
  const A = num_(ajuste);
  const base = subtotal - D;
  if (base * (1 + iva) + A <= 0 && lineas.length) throw new Error('El ajuste ($ ' + redondear_(A) + ') deja la compra en cero o negativa.');
  const res = lineas.map(function (l) {
    const importe = l.cantidad * l.costo;
    const desc = subtotal ? D * importe / subtotal : 0;
    const b = importe - desc;
    const iv = b * iva;
    const aj = subtotal ? A * importe / subtotal : 0;
    return { importe: importe, descuento: desc, iva: iv, ajuste: aj, costoFinal: l.cantidad ? (b + iv + aj) / l.cantidad : 0 };
  });
  return {
    lineas: res, subtotal: redondear_(subtotal), descTipo: tipo, descValor: valor, descValor2: valor2, descuento: redondear_(D),
    descuento1: redondear_(D1), descuento2: redondear_(D2), base: redondear_(base), ivaPct: num_(ivaPct), iva: redondear_(base * iva),
    ajuste: redondear_(A), total: redondear_(base * (1 + iva) + A),
  };
}

/** Vista previa del prorrateo (la pantalla calcula igual, esto sirve para verificar). */
function previsualizarCompra(token, datos) {
  sesion_(token);
  const lineas = (datos.items || []).map(function (i) { return { cantidad: num_(i.cantidad), costo: num_(i.costo) }; });
  return prorratearCompra_(lineas, datos.descuento, datos.tipoDoc === 'NOTA' ? 0 : datos.ivaPct, datos.ajuste);
}

/**
 * datos: {sede, proveedor, tipoDoc ('NOTA' sin IVA | 'FACTURA'), factura, fechaFactura (yyyy-mm-dd), condicion, dias, observacion,
 *         descuento: {tipo: 'PCT'|'MONTO', valor, valor2}, ivaPct, ajuste, ajusteObs, items:[{itemId, cantidad, costo (unitario de la factura)}],
 *         precios: [{itemId, precio1, precio2}] (precios nuevos elegidos en la tabla de sugeridos; requiere modificar productos)}
 */
function registrarCompra(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'compra_registrar');
  const sede = txt_(datos.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const prov = proveedor_(datos.proveedor);
  if (!prov) throw new Error('Selecciona un proveedor registrado.');
  const factura = txt_(datos.factura).toUpperCase();
  if (!factura) throw new Error('Indica el número de factura o nota del proveedor.');
  const condicion = txt_(datos.condicion).toUpperCase();
  if (CONDICIONES_COMPRA.indexOf(condicion) < 0) throw new Error('Condición de compra no válida.');
  const diasDef = prov.diasCredito || num_(config_('DIAS_CREDITO_PROVEEDOR', '30'));
  const dias = condicion === 'CONTADO' ? 0 : Math.max(0, Math.floor(num_(datos.dias !== undefined && datos.dias !== '' ? datos.dias : diasDef)));
  const ffac = datos.fechaFactura ? new Date(datos.fechaFactura + 'T12:00:00') : new Date();
  const lineas = [];
  (datos.items || []).forEach(function (i) {
    const id = num_(i.itemId), q = num_(i.cantidad), k = redondear_(num_(i.costo), 4);
    if (!id) return;
    if (!(q > 0) || Math.floor(q) !== q) throw new Error('Cantidad inválida en el ítem ' + id + '.');
    if (!(k > 0)) throw new Error('Indica el costo unitario de todos los artículos.');
    lineas.push({ itemId: id, cantidad: q, costo: k });
  });
  if (!lineas.length) throw new Error('La compra no tiene artículos.');
  const tipoDoc = txt_(datos.tipoDoc).toUpperCase() === 'NOTA' ? 'NOTA' : txt_(datos.tipoDoc) ? 'FACTURA' : prov.docCompra;
  const ajuste = redondear_(num_(datos.ajuste));
  if (ajuste && txt_(datos.ajusteObs).length < 3) throw new Error('Explica el ajuste de la compra (flete, redondeo, diferencia…).');
  const calc = prorratearCompra_(lineas, datos.descuento, tipoDoc === 'NOTA' ? 0 : datos.ivaPct, ajuste);
  // Precios nuevos elegidos al procesar la compra (tabla de sugeridos).
  const precios = {};
  (datos.precios || []).forEach(function (p) {
    const id = num_(p.itemId);
    if (!id || !lineas.some(function (l) { return l.itemId === id; })) return;
    const p1 = redondear_(num_(p.precio1)), p2 = redondear_(num_(p.precio2));
    if (!(p1 > 0) || !(p2 > 0)) throw new Error('Los precios nuevos deben ser mayores a cero.');
    precios[id] = { p1: p1, p2: p2 };
  });
  if (Object.keys(precios).length) exigir_(ses, 'articulo_editar');
  const zona = zonaDeSede_(sede);
  // Compra de contado: de qué cuenta salió el pago (opcional; sin cuenta queda como "CONTADO").
  const pc = datos.pagoContado || {};
  const pagoContado = condicion === 'CONTADO' && num_(pc.cuentaId)
    ? datosPago_({ zona: zona, tipo: 'PAGO', cuentaId: pc.cuentaId, tasa: pc.tasa, bcv: pc.bcv, montoUsd: calc.total }) : null;
  if (pagoContado) pagoContado.referencia = txt_(pc.referencia);
  if (num_(datos.pedidoId)) validarPedidoCompra_(num_(datos.pedidoId), prov.nombre, sede);

  return conLock_(function () {
    const dup = Repo.buscarTodos('COMPRAS', 'FACTURA', factura).find(function (x) { return x.ESTADO !== 'ANULADA' && txt_(x.PROVEEDOR) === prov.nombre; });
    if (dup) throw new Error('La factura ' + factura + ' de ' + prov.nombre + ' ya está registrada (' + dup.NUMERO + ').');
    const info = itemsPorId_(lineas.map(function (l) { return l.itemId; }));
    lineas.forEach(function (l) {
      const it = info[String(l.itemId)];
      if (!it) throw new Error('No existe el ítem ' + l.itemId + '. Créalo primero.');
      if (txt_(it.PROVEEDOR) !== prov.nombre) throw new Error('El artículo ' + etiquetaItem_(it) + ' es de otro proveedor. Cada compra es de un solo proveedor.');
    });
    const id = Repo.siguiente('COMPRA');
    const numero = correlativo_('CP', sede);
    const det = lineas.map(function (l, n) {
      const it = info[String(l.itemId)], c = calc.lineas[n];
      const p = calcularPrecios_(prov, c.costoFinal);
      return { COMPRA_ID: id, ITEM_ID: l.itemId, CANTIDAD: l.cantidad, COSTO_FACTURA: l.costo, IMPORTE: redondear_(c.importe, 4),
        DESCUENTO: redondear_(c.descuento, 4), IVA: redondear_(c.iva, 4), COSTO_1: p.costo1, COSTO_1_ANTERIOR: num_(it.COSTO_1), COSTO_2: p.costo2,
        AJUSTE: c.ajuste ? redondear_(c.ajuste, 4) : '' };
    });
    moverStock_(det.map(function (d) {
      return { itemId: d.ITEM_ID, almacen: sede, cantidad: d.CANTIDAD, tipo: 'COMPRA', documento: numero, costo: d.COSTO_1, obs: prov.nombre + ' ' + factura };
    }), ses);
    const contado = condicion === 'CONTADO';
    Repo.insertar('COMPRAS', [{
      ID: id, NUMERO: numero, SEDE: sede, FECHA: new Date(), PROVEEDOR: prov.nombre, FACTURA: factura, FECHA_FACTURA: ffac,
      CONDICION: condicion, DIAS: dias, VENCE: contado ? '' : sumarDias_(ffac, dias),
      SUBTOTAL: calc.subtotal, DESC_TIPO: calc.descTipo, DESC_VALOR: calc.descValor, DESCUENTO: calc.descuento, BASE: calc.base,
      IVA_PCT: calc.ivaPct, IVA: calc.iva, TOTAL: calc.total, PAGADO: contado ? calc.total : 0, SALDO: contado ? 0 : calc.total,
      ESTADO: contado ? 'PAGADA' : 'POR_PAGAR', REGISTRADO_POR: ses.usuario, OBSERVACION: txt_(datos.observacion), TRAZA: 'ORIGINAL',
      TIPO_DOC: tipoDoc, DESC_VALOR_2: calc.descValor2 || '', DESCUENTO_2: calc.descuento2 || '', AJUSTE: calc.ajuste || '', AJUSTE_OBS: ajuste ? txt_(datos.ajusteObs) : '',
    }]);
    Repo.insertar('COMPRAS_DET', det);
    // Cuenta corriente del proveedor (zona de la tienda): el cargo y, si es de contado, su pago.
    cxpCargoCompra_(ses, { ID: id, NUMERO: numero, SEDE: sede, PROVEEDOR: prov.nombre, FACTURA: factura, FECHA_FACTURA: ffac, CONDICION: condicion,
      DIAS: dias, TOTAL: calc.total }, pagoContado);
    if (num_(datos.pedidoId)) recibirPedido_(ses, num_(datos.pedidoId), id, numero, lineas);

    // Último costo: si el mismo ítem viene en varias líneas, manda la última.
    const ultimo = {};
    det.forEach(function (d) { ultimo[d.ITEM_ID] = d; });
    const auto = config_('ACTUALIZAR_PRECIOS_AUTO', 'NO') === 'SI';
    const avisos = [], hist = [];
    let preciosCambiados = 0;
    Object.keys(ultimo).forEach(function (k) {
      const d = ultimo[k], it = info[String(k)];
      const previo = num_(it.COSTO_1), nuevo = d.COSTO_1;
      const elegido = precios[num_(k)];
      const cambioCosto = Math.abs(nuevo - previo) >= 0.00005;
      if (!cambioCosto && !elegido) return;
      const p = calcularPrecios_(prov, nuevo);
      const cambios = { ACTUALIZADO: new Date(), ACTUALIZADO_POR: ses.usuario };
      if (cambioCosto) {
        Object.assign(cambios, { COSTO_ANT: previo, COSTO_1: p.costo1, COSTO_2: p.costo2, COSTO_REPOS: p.costoRepos, FECHA_COSTO: new Date() });
        hist.push({ itemId: num_(k), campo: 'COSTO_1', anterior: previo, nuevo: p.costo1, documento: numero });
      }
      let p1 = num_(it.PRECIO_1), p2 = num_(it.PRECIO_2);
      if (elegido) {
        if (Math.abs(elegido.p1 - p1) > 0.001) { hist.push({ itemId: num_(k), campo: 'PRECIO_1', anterior: p1, nuevo: elegido.p1, documento: numero }); p1 = cambios.PRECIO_1 = elegido.p1; }
        if (Math.abs(elegido.p2 - p2) > 0.001) { hist.push({ itemId: num_(k), campo: 'PRECIO_2', anterior: p2, nuevo: elegido.p2, documento: numero }); p2 = cambios.PRECIO_2 = elegido.p2; }
      } else if (auto) {
        if (Math.abs(p.sugerido1 - p1) > 0.001) { hist.push({ itemId: num_(k), campo: 'PRECIO_1', anterior: p1, nuevo: p.sugerido1, documento: numero }); p1 = cambios.PRECIO_1 = p.sugerido1; }
        if (Math.abs(p.sugerido2 - p2) > 0.001) { hist.push({ itemId: num_(k), campo: 'PRECIO_2', anterior: p2, nuevo: p.sugerido2, documento: numero }); p2 = cambios.PRECIO_2 = p.sugerido2; }
      }
      Repo.actualizar('ITEMS', it._fila, cambios);
      if (!cambioCosto) { preciosCambiados++; return; }
      avisos.push({
        itemId: num_(k), codigoInterno: txt_(it.CODIGO_INTERNO), codigoProveedor: txt_(it.CODIGO_PROVEEDOR), descripcion: txt_(it.art.DESCRIPCION),
        costoAnterior: previo, costoNuevo: p.costo1, variacion: porcentaje_(p.costo1, previo), costo2: p.costo2,
        precio1: p1, precio2: p2, sugerido1: p.sugerido1, sugerido2: p.sugerido2, preciosAuto: auto || !!elegido, precioElegido: !!elegido,
        revisar: p1 + 0.009 < p.sugerido1 || p2 + 0.009 < p.sugerido2,
      });
    });
    registrarHistorial_(ses, hist);
    if (avisos.length || preciosCambiados) tocarCatalogo_();
    auditar_(ses, 'COMPRAS', 'REGISTRAR', numero, { proveedor: prov.nombre, tipoDoc: tipoDoc, factura: factura, condicion: condicion, subtotal: calc.subtotal,
      descuento: calc.descuento, iva: calc.iva, ajuste: calc.ajuste, total: calc.total, costosCambiados: avisos.length,
      preciosElegidos: Object.keys(precios).length });
    return { id: id, numero: numero, tipoDoc: tipoDoc, total: calc.total, subtotal: calc.subtotal, descuento: calc.descuento, iva: calc.iva, ajuste: calc.ajuste,
      costos: avisos, preciosCambiados: preciosCambiados + avisos.filter(function (a) { return a.precioElegido; }).length };
  });
}

function compraResumen_(c) {
  const vence = fecha_(c.VENCE);
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  return {
    id: num_(c.ID), numero: txt_(c.NUMERO), sede: txt_(c.SEDE), fecha: fechaTxt_(c.FECHA), proveedor: txt_(c.PROVEEDOR), factura: txt_(c.FACTURA),
    fechaFactura: diaTxt_(c.FECHA_FACTURA), condicion: txt_(c.CONDICION), dias: num_(c.DIAS), vence: diaTxt_(c.VENCE),
    diasParaVencer: vence && num_(c.SALDO) > 0.009 ? Math.round((new Date(vence).setHours(0, 0, 0, 0) - hoy) / 86400000) : null,
    subtotal: num_(c.SUBTOTAL), descTipo: txt_(c.DESC_TIPO), descValor: num_(c.DESC_VALOR), descuento: num_(c.DESCUENTO), base: num_(c.BASE),
    ivaPct: num_(c.IVA_PCT), iva: num_(c.IVA), total: num_(c.TOTAL), tipoDoc: txt_(c.TIPO_DOC) || 'FACTURA',
    descValor2: num_(c.DESC_VALOR_2), descuento2: num_(c.DESCUENTO_2), ajuste: num_(c.AJUSTE), ajusteObs: txt_(c.AJUSTE_OBS), pagado: num_(c.PAGADO), saldo: num_(c.SALDO), estado: txt_(c.ESTADO),
    registradoPor: txt_(c.REGISTRADO_POR), observacion: txt_(c.OBSERVACION), traza: txt_(c.TRAZA) || 'ORIGINAL',
    modificadoPor: txt_(c.MODIFICADO_POR), fechaMod: fechaTxt_(c.FECHA_MOD),
  };
}

/** filtro: {sede, texto (con *), estado, condicion, desde, hasta} */
function listarCompras(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['compra_ver', 'cxp']);
  filtro = filtro || {};
  const desde = filtro.desde ? new Date(filtro.desde + 'T00:00:00') : null;
  const hasta = filtro.hasta ? new Date(filtro.hasta + 'T23:59:59') : null;
  const t = txt_(filtro.texto).toLowerCase().split('*').map(function (s) { return s.trim(); }).filter(String);
  const montos = puede_(ses, 'ver_costos') || puede_(ses, 'cxp');
  return Repo.filas('COMPRAS').filter(function (c) {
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
    if (!montos) ['subtotal', 'descuento', 'base', 'iva', 'total', 'pagado', 'saldo'].forEach(function (k) { r[k] = null; });
    return r;
  });
}

function compra_(id) {
  const c = Repo.buscar('COMPRAS', 'ID', num_(id));
  if (!c) throw new Error('No existe la compra ' + id + '.');
  return c;
}

function getCompra(token, id) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['compra_ver', 'cxp']);
  const c = compra_(id);
  if (!visibleSede_(ses, txt_(c.SEDE))) throw new Error('No tienes acceso a las compras de ' + c.SEDE + '.');
  const r = compraResumen_(c);
  r.motivoAnulacion = txt_(c.MOTIVO_ANULACION);
  const det = Repo.buscarTodos('COMPRAS_DET', 'COMPRA_ID', num_(id));
  const info = itemsPorId_(det.map(function (d) { return d.ITEM_ID; }));
  const prov = proveedor_(r.proveedor);
  r.color = prov ? prov.color : '#475569';
  r.items = det.map(function (d) {
    const it = info[String(num_(d.ITEM_ID))] || { art: {} };
    return { itemId: num_(d.ITEM_ID), codigoInterno: txt_(it.CODIGO_INTERNO), codigoProveedor: txt_(it.CODIGO_PROVEEDOR), descripcion: txt_(it.art.DESCRIPCION),
      aplicacion: txt_(it.art.APLICACION), cantidad: num_(d.CANTIDAD), costoFactura: num_(d.COSTO_FACTURA), importe: num_(d.IMPORTE),
      descuento: num_(d.DESCUENTO), iva: num_(d.IVA), ajuste: num_(d.AJUSTE), costo1: num_(d.COSTO_1), costo1Anterior: num_(d.COSTO_1_ANTERIOR), costo2: num_(d.COSTO_2) };
  });
  r.pagos = pagosDeCompra_(num_(id));
  const doc = docDeCompra_(num_(id));
  r.zona = zonaDeSede_(r.sede); r.docId = doc ? num_(doc.ID) : 0;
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
    const c = compra_(id);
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
    if (cond === 'CONTADO') {
      Object.assign(upd, { DIAS: 0, VENCE: '' });
    } else {
      const dias = upd.DIAS !== undefined ? upd.DIAS : num_(c.DIAS);
      upd.VENCE = sumarDias_(fecha_(upd.FECHA_FACTURA || c.FECHA_FACTURA || c.FECHA), dias);
    }
    const antes = {};
    Object.keys(upd).forEach(function (k) {
      const a = c[k] instanceof Date ? c[k].getTime() : String(c[k]);
      const b = upd[k] instanceof Date ? upd[k].getTime() : String(upd[k]);
      if (a === b) delete upd[k]; else antes[k] = c[k] instanceof Date ? diaTxt_(c[k]) : c[k];
    });
    if (!Object.keys(upd).length) return { numero: c.NUMERO, sinCambios: true };
    if (upd.FACTURA) {
      const dup = Repo.buscarTodos('COMPRAS', 'FACTURA', upd.FACTURA).find(function (x) { return num_(x.ID) !== num_(c.ID) && x.ESTADO !== 'ANULADA' && txt_(x.PROVEEDOR) === txt_(c.PROVEEDOR); });
      if (dup) throw new Error('La factura ' + upd.FACTURA + ' ya está registrada en ' + dup.NUMERO + '.');
    }
    upd.TRAZA = 'MODIFICADO'; upd.MODIFICADO_POR = ses.usuario; upd.FECHA_MOD = new Date();
    Repo.actualizar('COMPRAS', c._fila, upd);
    modificarCargoCompra_(ses, c, upd, cambios.pagoContado);
    const despues = {}; Object.keys(upd).forEach(function (k) { despues[k] = upd[k] instanceof Date ? diaTxt_(upd[k]) : upd[k]; });
    auditar_(ses, 'COMPRAS', 'MODIFICAR', c.NUMERO, { motivo: txt_(cambios.motivo), antes: antes, despues: despues });
    return { numero: c.NUMERO };
  });
}

/** Anula una compra: retira la mercancía de la tienda. El costo del ítem no se revierte (queda en el histórico). */
function anularCompra(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'compra_anular');
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo de la anulación.');
  return conLock_(function () {
    const c = compra_(id);
    if (c.ESTADO === 'ANULADA') throw new Error('La compra ' + c.NUMERO + ' ya está anulada.');
    const doc = docDeCompra_(num_(id));
    const abonos = doc ? abonosDeCargo_(num_(doc.ID)).filter(function (a) { return txt_(a.ORIGEN) !== 'COMPRA_CONTADO'; }) : [];
    if (abonos.length) throw new Error('La compra tiene pagos registrados al proveedor (' + abonos.map(function (a) { return a.NUMERO; }).join(', ') + '): no se puede anular. Anula primero esos pagos en Cuentas por pagar.');
    const sede = txt_(c.SEDE);
    exigirSede_(ses, sede);
    ses.sede = sede;
    moverStock_(Repo.buscarTodos('COMPRAS_DET', 'COMPRA_ID', num_(id)).map(function (d) {
      return { itemId: num_(d.ITEM_ID), almacen: sede, cantidad: -num_(d.CANTIDAD), tipo: 'COMPRA_ANULADA', documento: c.NUMERO, costo: num_(d.COSTO_1), obs: txt_(motivo) };
    }), ses);
    Repo.actualizar('COMPRAS', c._fila, { ESTADO: 'ANULADA', SALDO: 0, MOTIVO_ANULACION: txt_(motivo), TRAZA: 'MODIFICADO', MODIFICADO_POR: ses.usuario, FECHA_MOD: new Date() });
    if (doc) {
      abonosDeCargo_(num_(doc.ID)).forEach(function (a) { anularAbono_(ses, a, 'Compra ' + c.NUMERO + ' anulada'); });
      anularCargo_(ses, doc, 'Compra ' + c.NUMERO + ' anulada: ' + txt_(motivo));
    }
    auditar_(ses, 'COMPRAS', 'ANULAR', c.NUMERO, { motivo: txt_(motivo), total: num_(c.TOTAL) });
    return { numero: c.NUMERO };
  });
}

/** Pago (total o parcial) a una compra a crédito o en consignación. pago: {monto ($), metodo (texto) | cuentaId, referencia} */
function pagarCompra(token, id, pago) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  pago = pago || {};
  return conLock_(function () {
    const c = compra_(id);
    if (c.ESTADO !== 'POR_PAGAR') throw new Error('La compra ' + c.NUMERO + ' no tiene saldo por pagar.');
    exigirSede_(ses, txt_(c.SEDE));
    ses.sede = txt_(c.SEDE);
    const monto = redondear_(num_(pago.monto));
    if (!(monto > 0)) throw new Error('Indica el monto del pago.');
    const doc = docDeCompra_(num_(id));
    const saldo = doc ? num_(doc.SALDO) : num_(c.SALDO);
    if (monto > saldo + 0.009) throw new Error('El pago ($ ' + monto.toFixed(2) + ') supera el saldo ($ ' + saldo.toFixed(2) + ').');
    if (!txt_(pago.metodo) && !num_(pago.cuentaId)) throw new Error('Indica cómo se pagó.');
    const zona = zonaDeSede_(c.SEDE);
    const x = datosPago_({ zona: zona, tipo: 'PAGO', cuentaId: pago.cuentaId, cuenta: pago.metodo, tasa: pago.tasa, bcv: pago.bcv, montoUsd: monto });
    const r = crearAbono_(ses, Object.assign(x, { zona: zona, proveedor: txt_(c.PROVEEDOR), referencia: pago.referencia, documento: c.FACTURA,
      observacion: 'Pago de ' + c.NUMERO, compraId: num_(c.ID), reparto: [{ docId: num_(doc.ID), monto: monto }] }));
    auditar_(ses, 'CXP', 'PAGO', c.NUMERO, { abono: r.numero, monto: monto, cuenta: x.cuenta });
    const nuevo = redondear_(Math.max(0, saldo - monto));
    return { numero: c.NUMERO, saldo: nuevo, abono: r.numero };
  });
}

/** Pagos aplicados al cargo de una compra. */
function pagosDeCompra_(compraId) {
  const doc = docDeCompra_(compraId);
  if (!doc) return [];
  const abonos = {};
  Repo.filas('CXP_ABONOS').forEach(function (a) { abonos[num_(a.ID)] = a; });
  return Repo.buscarTodos('CXP_APLICA', 'DOC_ID', num_(doc.ID)).filter(function (x) { return txt_(x.ESTADO) === 'ACTIVO'; }).map(function (x) {
    const a = abonos[num_(x.ABONO_ID)] || {};
    return { fecha: diaTxt_(a.FECHA) || fechaTxt_(x.FECHA), numero: txt_(a.NUMERO), metodo: txt_(a.CUENTA) || TIPOS_ABONO[txt_(a.TIPO)] || '', monto: num_(x.MONTO),
      referencia: txt_(a.REFERENCIA), origen: txt_(a.ORIGEN), usuario: txt_(x.USUARIO), moneda: txt_(a.MONEDA), montoMoneda: num_(a.MONTO_MONEDA), tasa: num_(a.TASA) };
  });
}

/** Abonos activos con aplicaciones activas en un cargo. */
function abonosDeCargo_(docId) {
  const ids = Repo.buscarTodos('CXP_APLICA', 'DOC_ID', num_(docId)).filter(function (x) { return txt_(x.ESTADO) === 'ACTIVO'; }).map(function (x) { return num_(x.ABONO_ID); });
  return ids.filter(function (v, i) { return ids.indexOf(v) === i; }).map(function (k) { return Repo.buscar('CXP_ABONOS', 'ID', k); })
    .filter(function (a) { return a && txt_(a.ESTADO) === 'ACTIVO'; });
}

/** Lleva al cargo los cambios de una compra modificada (documento, fecha, días, condición). */
function modificarCargoCompra_(ses, c, upd, pagoContado) {
  const doc = docDeCompra_(num_(c.ID));
  if (!doc) return;
  const cambios = {};
  if (upd.FACTURA) cambios.DOCUMENTO = upd.FACTURA;
  if (upd.FECHA_FACTURA) cambios.FECHA = upd.FECHA_FACTURA;
  if (upd.DIAS !== undefined) cambios.DIAS = upd.DIAS;
  if (upd.VENCE !== undefined) cambios.VENCE = upd.VENCE || cambios.FECHA || fecha_(doc.FECHA);
  if (Object.keys(cambios).length) Repo.actualizar('CXP_DOCS', doc._fila, cambios);
  if (!upd.CONDICION) return;
  const zona = txt_(doc.ZONA), contado = abonosDeCargo_(num_(doc.ID)).filter(function (a) { return txt_(a.ORIGEN) === 'COMPRA_CONTADO'; });
  if (upd.CONDICION === 'CONTADO') {
    const f = Repo.buscar('CXP_DOCS', 'ID', num_(doc.ID));
    const saldo = num_(f.SALDO);
    if (saldo > TOL_CXP) {
      const p = pagoContado || {};
      const x = datosPago_({ zona: zona, tipo: 'PAGO', cuentaId: p.cuentaId, cuenta: num_(p.cuentaId) ? '' : 'CONTADO', tasa: p.tasa, montoUsd: saldo });
      crearAbono_(ses, Object.assign(x, { zona: zona, proveedor: txt_(doc.PROVEEDOR), documento: doc.DOCUMENTO, observacion: 'Pago de contado ' + c.NUMERO,
        origen: 'COMPRA_CONTADO', compraId: num_(c.ID), reparto: [{ docId: num_(doc.ID), monto: saldo }] }));
    }
  } else if (contado.length) {
    contado.forEach(function (a) { anularAbono_(ses, a, 'Compra ' + c.NUMERO + ' pasó a ' + upd.CONDICION); });
    aplicarPendientes_(ses, zona, txt_(doc.PROVEEDOR));
  }
  sincCompra_(num_(c.ID), Repo.buscar('CXP_DOCS', 'ID', num_(doc.ID)));
}

/** Cuentas por pagar: compras con saldo, ordenadas por vencimiento. */
function listarCxp(token, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'cxp');
  return Repo.filas('COMPRAS').filter(function (c) {
    return c.ESTADO === 'POR_PAGAR' && visibleSede_(ses, txt_(c.SEDE)) && (!sede || c.SEDE === sede);
  }).map(compraResumen_).sort(function (a, b) { return (a.diasParaVencer === null ? 9999 : a.diasParaVencer) - (b.diasParaVencer === null ? 9999 : b.diasParaVencer); });
}
