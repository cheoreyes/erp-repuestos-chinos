/**
 * ERP Repuestos Chinos v2 — Postventa (Fase 4): devoluciones, cambios de pieza, modificación de notas y garantías.
 *
 * Una operación sobre una nota de venta:
 *  - DEVOLUCION: el cliente devuelve piezas y no se lleva otras.
 *  - CAMBIO: devuelve piezas y se lleva otras (la misma u otra distinta).
 *  - MODIFICACION: se quitan o agregan artículos a la nota (queda con la firma MODIFICADO).
 *
 * Lo devuelto se valora al precio que realmente pagó el cliente: la fracción en divisas de la nota (f)
 * aplicada a Precio 1 y Precio 2 de la línea, con sus descuentos. Lo nuevo se valora con la misma fracción
 * y los precios de hoy. DIFERENCIA = nuevo − devuelto: si es positiva se cobra (o se suma a la deuda de una
 * nota a crédito); si es negativa primero rebaja la deuda y el resto va a saldo a favor o se reintegra desde la caja.
 *
 * Lo devuelto va, por artículo: al INVENTARIO (pieza que no aplica), a PERDIDA o a GARANTIA (pieza dañada).
 */

const TIPOS_POSTVENTA = { DEVOLUCION: 'Devolución', CAMBIO: 'Cambio de pieza', MODIFICACION: 'Modificación' };
const DESTINOS_DEVUELTO = ['INVENTARIO', 'PERDIDA', 'GARANTIA'];

/** Valor y costo por unidad de una línea de la nota, con la fracción en divisas de la nota. */
function valorLinea_(d, n) {
  const f = num_(n.FRACCION_DIVISA);
  const q = num_(d.CANTIDAD) || 1;
  const dg = txt_(d.ORIGEN) ? 0 : num_(n.DESC_PCT);
  return {
    valor: (f * num_(d.TOTAL_P1) + (1 - f) * num_(d.TOTAL_P2)) / q * (1 - dg / 100),
    costo: f * num_(d.COSTO_1) + (1 - f) * num_(d.COSTO_2),
  };
}

/** Un supervisor con permiso "devolucion" autoriza en el momento la postventa de un vendedor (código de un uso, 10 min). */
function autorizarPostventa(token, usuario, clave) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_crear');
  usuario = txt_(usuario).toLowerCase();
  const u = usuarioFila_(usuario);
  if (!u || !bool_(u.ACTIVO) || u.CLAVE_HASH !== hashClave_(usuario, clave)) {
    auditar_(ses, 'POSTVENTA', 'AUTORIZACION_FALLIDA', usuario, {});
    throw new Error('Usuario o clave del supervisor incorrectos.');
  }
  const permisos = permisosRoles_(u.ROL);
  if (permisos.indexOf('*') < 0 && permisos.indexOf('devolucion') < 0) throw new Error(txt_(u.NOMBRE) + ' no puede autorizar devoluciones.');
  const ticket = Utilities.getUuid();
  CacheService.getScriptCache().put('autpv_' + ticket, JSON.stringify({ usuario: txt_(u.USUARIO).toUpperCase(), nombre: txt_(u.NOMBRE), para: ses.usuario }), 600);
  auditar_(ses, 'POSTVENTA', 'AUTORIZA', usuario, { vendedor: ses.usuario });
  return { ticket: ticket, nombre: txt_(u.NOMBRE) };
}

/**
 * datos = {notaId, tipo, devueltos: [{itemId, cantidad, destino}], entregados: [{itemId, cantidad}],
 *          destinoDinero: SALDO_FAVOR | REINTEGRO, monedaReintegro: USD | BS | CUENTA, pagos: [...], aDeuda: bool, motivo, autorizacion,
 *          cuentaReintegro: {cuentaId, beneficiario, documento, banco, referencia} (solo si monedaReintegro es CUENTA)}
 */
function registrarPostventa(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_crear');
  datos = datos || {};
  if (txt_(datos.monedaReintegro) === 'CUENTA') asegurarE15_();
  const tipo = TIPOS_POSTVENTA[txt_(datos.tipo)] ? txt_(datos.tipo) : 'DEVOLUCION';
  const motivo = txt_(datos.motivo);
  if (motivo.length < 5) throw new Error('Explica el motivo (al menos 5 caracteres).');

  // Autorización: permiso propio o clave de un supervisor en el momento.
  let autorizo = '';
  if (!puede_(ses, 'devolucion')) {
    const k = 'autpv_' + txt_(datos.autorizacion);
    const a = datos.autorizacion ? JSON.parse(CacheService.getScriptCache().get(k) || 'null') : null;
    if (!a || a.para !== ses.usuario) throw new Error('Las devoluciones, cambios y modificaciones las autoriza un gerente con su usuario y clave.');
    autorizo = a.usuario;
  }

  const agrupar = function (lista, conDestino) {
    const r = [];
    (lista || []).forEach(function (x) {
      const id = num_(x.itemId), q = num_(x.cantidad);
      if (!id || !q) return;
      if (!(q > 0) || Math.floor(q) !== q) throw new Error('Cantidad inválida en el ítem ' + id + '.');
      const destino = conDestino ? (DESTINOS_DEVUELTO.indexOf(txt_(x.destino)) >= 0 ? txt_(x.destino) : 'INVENTARIO') : '';
      const ya = r.find(function (y) { return y.itemId === id && y.destino === destino; });
      if (ya) ya.cantidad += q; else r.push({ itemId: id, cantidad: q, destino: destino });
    });
    return r;
  };
  const devueltos = agrupar(datos.devueltos, true);
  const entregados = agrupar(datos.entregados, false);
  if (!devueltos.length && !entregados.length) throw new Error('Indica qué devuelve el cliente' + (tipo === 'DEVOLUCION' ? '.' : ' o qué se lleva.'));
  if (tipo === 'DEVOLUCION' && entregados.length) throw new Error('Una devolución no entrega piezas: usa cambio de pieza.');
  if (tipo === 'CAMBIO' && (!devueltos.length || !entregados.length)) throw new Error('En un cambio el cliente devuelve una pieza y se lleva otra.');

  return conLock_(function () {
    const n = nota_(datos.notaId);
    if (n.TIPO !== 'VENTA' || ['PAGADA', 'CREDITO'].indexOf(n.ESTADO) < 0) throw new Error('Solo se hacen devoluciones y cambios de ventas pagadas o a crédito.');
    exigirSede_(ses, txt_(n.SEDE));
    const sede = txt_(n.SEDE);
    ses.sede = sede;
    const tv = tasasVenta_(), tasa = tasaNota_(n, tv);
    const f = num_(n.FRACCION_DIVISA);

    // Lo devuelto sale de las líneas vigentes de la nota (vendida − ya devuelta), empezando por la más reciente.
    const det = Repo.buscarTodos('NOTAS_DET', 'NOTA_ID', num_(n.ID));
    const libre = det.map(function (d) { return num_(d.CANTIDAD) - num_(d.DEVUELTA); });
    const consumo = [];   // {fila, cantidad}
    let valorDev = 0, costoDev = 0;
    const detDev = [];
    const info = itemsPorId_(devueltos.map(function (x) { return x.itemId; }).concat(entregados.map(function (x) { return x.itemId; })));
    devueltos.forEach(function (x) {
      let falta = x.cantidad;
      const disp = det.reduce(function (s, d, i) { return s + (num_(d.ITEM_ID) === x.itemId ? libre[i] : 0); }, 0);
      const it = info[String(x.itemId)];
      if (falta > disp) throw new Error('De ' + (it ? etiquetaItem_(it) : x.itemId) + ' quedan ' + disp + ' en la nota ' + n.NUMERO + '.');
      for (let i = det.length - 1; i >= 0 && falta > 0; i--) {
        if (num_(det[i].ITEM_ID) !== x.itemId || libre[i] <= 0) continue;
        const q = Math.min(falta, libre[i]);
        const v = valorLinea_(det[i], n);
        libre[i] -= q; falta -= q;
        consumo.push({ d: det[i], cantidad: q });
        valorDev += q * v.valor; costoDev += q * v.costo;
        detDev.push({ ITEM_ID: x.itemId, SENTIDO: 'DEVUELTO', CANTIDAD: q, DESTINO: x.destino, VALOR_UNIT: redondear_(v.valor, 4), COSTO_UNIT: redondear_(v.costo, 4),
          _proveedor: it ? txt_(it.PROVEEDOR) : '', _costo1: num_(det[i].COSTO_1) });
      }
    });

    // Lo que se lleva: precios de hoy con la misma fracción en divisas de la nota.
    let valorEnt = 0, costoEnt = 0;
    const nuevas = entregados.map(function (x) {
      const it = info[String(x.itemId)];
      if (!it) throw new Error('No existe el ítem ' + x.itemId + '.');
      const p1 = redondear_(num_(it.PRECIO_1)), p2 = precio2_(p1, it, tv);
      if (!(p1 > 0) || !(p2 > 0)) throw new Error('El artículo ' + etiquetaItem_(it) + ' no tiene Precio 1 y Precio 2.');
      const fila = { NOTA_ID: num_(n.ID), ITEM_ID: x.itemId, CANTIDAD: x.cantidad, PRECIO_1: p1, PRECIO_2: p2, COSTO_1: num_(it.COSTO_1), COSTO_2: num_(it.COSTO_2),
        DESC_PCT: 0, TOTAL_P1: redondear_(x.cantidad * p1), TOTAL_P2: redondear_(x.cantidad * p2), DEVUELTA: 0 };
      const v = valorLinea_({ CANTIDAD: x.cantidad, TOTAL_P1: fila.TOTAL_P1, TOTAL_P2: fila.TOTAL_P2, COSTO_1: fila.COSTO_1, COSTO_2: fila.COSTO_2, ORIGEN: 'x' }, n);
      valorEnt += x.cantidad * v.valor; costoEnt += x.cantidad * v.costo;
      fila._v = v; fila._it = it;
      return fila;
    });
    // La pieza buena que vuelve al inventario cuenta como disponible para el cambio por la misma pieza.
    const neto = entregados.map(function (x) {
      const vuelve = devueltos.filter(function (y) { return y.itemId === x.itemId && y.destino === 'INVENTARIO'; }).reduce(function (s, y) { return s + y.cantidad; }, 0);
      return { itemId: x.itemId, cantidad: x.cantidad - vuelve };
    }).filter(function (x) { return x.cantidad > 0; });
    if (neto.length) validarDisponible_(neto, info, sede, 0);

    valorDev = redondear_(valorDev); valorEnt = redondear_(valorEnt);
    const D = redondear_(valorEnt - valorDev);
    const saldoNota = num_(n.SALDO_USD);
    const r = { rebaja: 0, aDeuda: 0, cobrado: 0, favor: 0, reintegro: 0 };
    let pagos = [], caja = null, reMon = '', reMonto = 0, autF = null, reVia = null;
    const cli = num_(n.CLIENTE_ID) ? clienteFila_(n.CLIENTE_ID) : null;

    if (D < -TOL_COBRO) {
      let resto = -D;
      if (n.ESTADO === 'CREDITO') { r.rebaja = redondear_(Math.min(resto, saldoNota)); resto = redondear_(resto - r.rebaja); }
      if (resto > TOL_COBRO) {
        const dest = txt_(datos.destinoDinero);
        if (dest === 'SALDO_FAVOR') {
          if (!cli) throw new Error('Para dejar el monto como saldo a favor la nota debe tener un cliente identificado.');
          r.favor = resto;
        } else if (dest === 'REINTEGRO' && txt_(datos.monedaReintegro) === 'CUENTA') {
          // Reintegro desde una cuenta de la empresa (transferencia, pago móvil, Zelle o USDT): no pasa por la caja.
          const k = datos.cuentaReintegro || {};
          const cta = cuentasBanco_().find(function (c) { return c.id === num_(k.cuentaId) && c.activa; });
          if (!cta) throw new Error('Elige la cuenta de la empresa desde donde se envía el reintegro.');
          if (cta.zona && cta.zona !== zonaDeSede_(sede)) throw new Error('La cuenta ' + cta.nombre + ' no es de la zona de ' + sede + '.');
          reVia = { cuenta: cta, beneficiario: txt_(k.beneficiario).toUpperCase(), documento: txt_(k.documento).toUpperCase(), banco: txt_(k.banco), referencia: txt_(k.referencia) };
          if (!reVia.beneficiario) throw new Error('Escribe quién recibe el reintegro.');
          if (!reVia.referencia) throw new Error('Escribe la referencia del envío.');
          if (cta.tipo !== 'CRIPTO' && !reVia.banco) throw new Error('Indica el banco que recibe.');
          reMon = cta.moneda;
          if (reMon === 'BS' && !(tasa > 0)) throw new Error('No hay tasa del día para reintegrar en bolívares.');
          reMonto = redondear_(reMon === 'BS' ? resto * tasa : resto);
          r.reintegro = resto;
        } else if (dest === 'REINTEGRO') {
          caja = exigirCaja_(ses, sede);
          reMon = txt_(datos.monedaReintegro) === 'BS' ? 'BS' : 'USD';
          if (reMon === 'BS' && !(tasa > 0)) throw new Error('No hay tasa del día para reintegrar en bolívares.');
          reMonto = redondear_(reMon === 'BS' ? resto * tasa : resto);
          const hay = estadoCaja_(caja).esperado[reMon];
          if (reMonto > hay + TOL_CAJA) throw new Error('En tu caja hay ' + (reMon === 'BS' ? 'Bs ' : '$ ') + hay.toFixed(2) + ': no alcanza para reintegrar ' + (reMon === 'BS' ? 'Bs ' : '$ ') + reMonto.toFixed(2) + '.');
          r.reintegro = resto;
        } else throw new Error('Elige qué se hace con los $ ' + resto.toFixed(2) + ' a favor del cliente: saldo a favor o reintegro.');
      }
    } else if (D > TOL_COBRO) {
      pagos = normalizarPagos_(datos.pagos, tasa);
      const usoFavor = pagos.filter(function (p) { return p.tipo === 'SALDO_FAVOR'; }).reduce(function (s, p) { return s + p.usd; }, 0);
      if (usoFavor > 0 && (!cli || usoFavor > num_(cli.SALDO_FAVOR) + TOL_COBRO)) throw new Error('El cliente no tiene ese saldo a favor.');
      autF = usoFavor > 0 ? leerAutorizacion_(ses, datos.autorizacionFavor, 'SALDO_OTRA_TIENDA') : null;
      if (usoFavor > 0) exigirSaldoTienda_(cli.ID, usoFavor, sede, autF);
      const pagado = redondear_(pagos.reduce(function (s, p) { return s + p.usd; }, 0));
      if (pagado > D + TOL_COBRO) throw new Error('El pago ($ ' + pagado.toFixed(2) + ') supera la diferencia ($ ' + D.toFixed(2) + ').');
      if (pagado < D - TOL_COBRO) {
        if (n.ESTADO !== 'CREDITO' || !datos.aDeuda) throw new Error('Falta cobrar la diferencia: $ ' + redondear_(D - pagado).toFixed(2) + ' (Bs ' + ((D - pagado) * tasa).toFixed(2) + ').');
        r.aDeuda = redondear_(D - pagado);
      }
      r.cobrado = pagado;
      if (pagos.length) caja = exigirCaja_(ses, sede);
    }

    // Todo validado: se escribe.
    const id = Repo.siguiente('DEVOLUCION');
    const numero = correlativo_('DV', sede);
    const ahora = new Date();
    const utilDelta = redondear_((valorEnt - costoEnt) - (valorDev - costoDev));
    // Inventario: lo que vuelve (pieza buena) y lo que se lleva.
    const movs = [];
    detDev.forEach(function (x) {
      if (x.DESTINO !== 'INVENTARIO') return;
      movs.push({ itemId: x.ITEM_ID, almacen: sede, cantidad: x.CANTIDAD, tipo: 'DEVOLUCION_VENTA', documento: numero, costo: x._costo1, obs: n.NUMERO + ' · ' + motivo });
    });
    nuevas.forEach(function (x) {
      movs.push({ itemId: x.ITEM_ID, almacen: sede, cantidad: -x.CANTIDAD, tipo: tipo === 'MODIFICACION' ? 'VENTA' : 'CAMBIO', documento: numero, costo: x.COSTO_1,
        obs: n.NUMERO, etiqueta: etiquetaItem_(x._it) });
    });
    moverStock_(movs, ses);
    // Nota: cantidades devueltas, líneas nuevas, saldo y totales de ajuste.
    consumo.forEach(function (c) { c.d.DEVUELTA = num_(c.d.DEVUELTA) + c.cantidad; });
    const tocadas = {};
    consumo.forEach(function (c) { tocadas[c.d._fila] = c.d; });
    Object.keys(tocadas).forEach(function (k) { Repo.actualizar('NOTAS_DET', num_(k), { DEVUELTA: tocadas[k].DEVUELTA }); });
    if (nuevas.length) Repo.insertar('NOTAS_DET', nuevas.map(function (x) { const o = Object.assign({}, x); delete o._v; delete o._it; o.ORIGEN = numero; return o; }));
    let saldo = redondear_(saldoNota - r.rebaja + r.aDeuda);
    if (saldo < TOL_COBRO) saldo = 0;
    const cambiosNota = {
      AJUSTE_USD: redondear_(num_(n.AJUSTE_USD) + D), AJUSTE_UTILIDAD: redondear_(num_(n.AJUSTE_UTILIDAD) + utilDelta), SALDO_USD: saldo,
      PAGADO_USD: redondear_(num_(n.PAGADO_USD) + r.cobrado - r.favor - r.reintegro),
      TRAZA: tipo === 'MODIFICACION' ? 'MODIFICADO' : (txt_(n.TRAZA) === 'MODIFICADO' ? 'MODIFICADO' : 'CON_DEVOLUCION'),
    };
    if (n.ESTADO === 'CREDITO' && saldo === 0) { cambiosNota.ESTADO = 'PAGADA'; cambiosNota.FECHA_COBRO = ahora; }
    if (n.ESTADO === 'PAGADA' && saldo > 0) { cambiosNota.ESTADO = 'CREDITO'; cambiosNota.FECHA_COBRO = ''; }
    Repo.actualizar('NOTAS', n._fila, cambiosNota);
    // Dinero.
    if (pagos.length) {
      insertarPagos_(ses, pagos, { ID: num_(n.ID), NUMERO: numero, SEDE: sede, CLIENTE_ID: n.CLIENTE_ID, CAJA_ID: num_(caja.ID) }, 'DIFERENCIA');
      const uso = pagos.filter(function (p) { return p.tipo === 'SALDO_FAVOR'; }).reduce(function (s, p) { return s + p.usd; }, 0);
      if (uso > 0) moverSaldoFavor_(ses, cli.ID, -uso, 'USO', numero, 'Diferencia de ' + n.NUMERO, { sede: sede, autorizo: autF && autF.usuario });
      if (uso > 0) gastarAutorizacion_(autF);
    }
    if (r.favor > 0) moverSaldoFavor_(ses, cli.ID, r.favor, 'DEVOLUCION', numero, TIPOS_POSTVENTA[tipo] + ' de ' + n.NUMERO, { sede: sede });
    if (r.reintegro > 0 && !reVia) {
      Repo.insertar('CAJA_MOV', [{ ID: Repo.siguiente('CAJA_MOV'), CAJA_ID: num_(caja.ID), FECHA: ahora, SEDE: sede, TIPO: 'DEVOLUCION', MONEDA: reMon, MONTO: reMonto,
        MOTIVO: TIPOS_POSTVENTA[tipo] + ': ' + motivo, DOCUMENTO: numero, USUARIO: ses.usuario, ESTADO: 'ACTIVO' }]);
    }
    // Garantías pendientes con el proveedor.
    const gar = detDev.filter(function (x) { return x.DESTINO === 'GARANTIA'; });
    if (gar.length) {
      const base = Repo.reservar('GARANTIA', gar.length);
      Repo.insertar('GARANTIAS', gar.map(function (x, i) {
        return { ID: base + i + 1, FECHA: ahora, SEDE: sede, ITEM_ID: x.ITEM_ID, PROVEEDOR: x._proveedor, CANTIDAD: x.CANTIDAD, COSTO: x._costo1, DEVOLUCION_ID: id,
          DOCUMENTO: numero, NOTA_NUMERO: n.NUMERO, ESTADO: 'PENDIENTE', OBSERVACION: motivo };
      }));
    }
    Repo.insertar('DEVOLUCIONES', [{
      ID: id, NUMERO: numero, FECHA: ahora, SEDE: sede, TIPO: tipo, NOTA_ID: num_(n.ID), NOTA_NUMERO: n.NUMERO, CLIENTE_ID: n.CLIENTE_ID, CLIENTE_NOMBRE: n.CLIENTE_NOMBRE,
      VALOR_DEVUELTO: valorDev, VALOR_ENTREGADO: valorEnt, DIFERENCIA: D, REBAJA_DEUDA: r.rebaja, A_DEUDA: r.aDeuda, COBRADO: r.cobrado, SALDO_FAVOR: r.favor,
      REINTEGRO_USD: r.reintegro, REINTEGRO_MONEDA: reMon, REINTEGRO_MONTO: reMonto, TASA: tasa, UTILIDAD_DELTA: utilDelta, CAJA_ID: caja ? num_(caja.ID) : '',
      MOTIVO: motivo, USUARIO: ses.usuario, AUTORIZO: autorizo,
      CUENTA_ID: reVia ? reVia.cuenta.id : '', BENEFICIARIO: reVia ? reVia.beneficiario : '', BENEFICIARIO_DOC: reVia ? reVia.documento : '',
      BANCO_DESTINO: reVia ? reVia.banco : '', REFERENCIA: reVia ? reVia.referencia : '',
    }]);
    Repo.insertar('DEVOLUCIONES_DET', detDev.map(function (x) {
      return { DEVOLUCION_ID: id, ITEM_ID: x.ITEM_ID, SENTIDO: 'DEVUELTO', CANTIDAD: x.CANTIDAD, DESTINO: x.DESTINO, VALOR_UNIT: x.VALOR_UNIT, COSTO_UNIT: x.COSTO_UNIT };
    }).concat(nuevas.map(function (x) {
      return { DEVOLUCION_ID: id, ITEM_ID: x.ITEM_ID, SENTIDO: 'ENTREGADO', CANTIDAD: x.CANTIDAD, DESTINO: '', VALOR_UNIT: redondear_(x._v.valor, 4), COSTO_UNIT: redondear_(x._v.costo, 4) };
    })));
    if (autorizo) CacheService.getScriptCache().remove('autpv_' + txt_(datos.autorizacion));   // el código se gasta solo si la operación se registró
    auditar_(ses, 'POSTVENTA', tipo, numero, { nota: n.NUMERO, devuelto: valorDev, entregado: valorEnt, diferencia: D, autorizo: autorizo, motivo: motivo });
    return {
      id: id, numero: numero, tipo: tipo, nota: n.NUMERO, valorDevuelto: valorDev, valorEntregado: valorEnt, diferencia: D, rebajaDeuda: r.rebaja, aDeuda: r.aDeuda,
      cobrado: r.cobrado, saldoFavor: r.favor, reintegro: r.reintegro, reintegroMoneda: reMon, reintegroMonto: reMonto, saldoNota: saldo, fraccion: f,
      garantias: gar.length, caja: caja ? caja.NUMERO : '',
      cuentaId: reVia ? reVia.cuenta.id : 0, cuenta: reVia ? reVia.cuenta.nombre : '', referencia: reVia ? reVia.referencia : '',
    };
  });
}

function postventaObj_(d) {
  return {
    id: num_(d.ID), numero: txt_(d.NUMERO), fecha: fechaTxt_(d.FECHA), sede: txt_(d.SEDE), tipo: txt_(d.TIPO), tipoNombre: TIPOS_POSTVENTA[txt_(d.TIPO)] || txt_(d.TIPO),
    notaId: num_(d.NOTA_ID), nota: txt_(d.NOTA_NUMERO), clienteId: num_(d.CLIENTE_ID), cliente: txt_(d.CLIENTE_NOMBRE),
    valorDevuelto: num_(d.VALOR_DEVUELTO), valorEntregado: num_(d.VALOR_ENTREGADO), diferencia: num_(d.DIFERENCIA), rebajaDeuda: num_(d.REBAJA_DEUDA),
    aDeuda: num_(d.A_DEUDA), cobrado: num_(d.COBRADO), saldoFavor: num_(d.SALDO_FAVOR), reintegro: num_(d.REINTEGRO_USD), reintegroMoneda: txt_(d.REINTEGRO_MONEDA),
    reintegroMonto: num_(d.REINTEGRO_MONTO), tasa: num_(d.TASA), motivo: txt_(d.MOTIVO), usuario: txt_(d.USUARIO), autorizo: txt_(d.AUTORIZO),
    cuentaId: num_(d.CUENTA_ID), cuenta: num_(d.CUENTA_ID) ? ((cuentasBanco_().find(function (c) { return c.id === num_(d.CUENTA_ID); }) || {}).nombre || '') : '',
    beneficiario: txt_(d.BENEFICIARIO), beneficiarioDoc: txt_(d.BENEFICIARIO_DOC), bancoDestino: txt_(d.BANCO_DESTINO), referencia: txt_(d.REFERENCIA),
  };
}

/** filtro {sede, desde, hasta, notaId} */
function listarPostventa(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['venta_ver', 'devolucion', 'reportes', 'venta_crear']);
  filtro = filtro || {};
  const desde = filtro.desde ? new Date(filtro.desde + 'T00:00:00') : null;
  const hasta = filtro.hasta ? sumarDias_(new Date(filtro.hasta + 'T00:00:00'), 1) : null;
  const propias = !puede_(ses, 'venta_ver') && !puede_(ses, 'devolucion') && !puede_(ses, 'reportes');
  return Repo.filas('DEVOLUCIONES').filter(function (d) {
    if (!num_(d.ID) || !visibleSede_(ses, txt_(d.SEDE))) return false;
    if (filtro.sede && d.SEDE !== filtro.sede) return false;
    if (filtro.notaId && num_(d.NOTA_ID) !== num_(filtro.notaId)) return false;
    if (propias && txt_(d.USUARIO) !== ses.usuario) return false;
    const f = fecha_(d.FECHA);
    return (!desde || f >= desde) && (!hasta || f < hasta);
  }).map(postventaObj_).sort(function (a, b) { return b.id - a.id; });
}

function getPostventa(token, id) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['venta_ver', 'devolucion', 'reportes', 'venta_crear']);
  const d = Repo.buscar('DEVOLUCIONES', 'ID', num_(id));
  if (!d) throw new Error('El documento no existe.');
  if (!visibleSede_(ses, txt_(d.SEDE))) throw new Error('No tienes acceso a la tienda ' + d.SEDE + '.');
  const r = postventaObj_(d);
  const det = Repo.buscarTodos('DEVOLUCIONES_DET', 'DEVOLUCION_ID', num_(id));
  const info = itemsPorId_(det.map(function (x) { return x.ITEM_ID; }));
  r.items = det.map(function (x) {
    const it = info[String(num_(x.ITEM_ID))] || { art: {} };
    return { itemId: num_(x.ITEM_ID), codigoInterno: txt_(it.CODIGO_INTERNO), proveedor: txt_(it.PROVEEDOR), codigoProveedor: txt_(it.CODIGO_PROVEEDOR),
      descripcion: txt_(it.art.DESCRIPCION), sentido: txt_(x.SENTIDO), cantidad: num_(x.CANTIDAD), destino: txt_(x.DESTINO), valorUnit: num_(x.VALOR_UNIT) };
  });
  const s = sedes_().find(function (x) { return x.codigo === r.sede; }) || {};
  r.sedeNombre = s.nombre || ''; r.sedeRif = s.rif || ''; r.empresa = config_('EMPRESA_NOMBRE', 'Repuestos Chinos');
  return r;
}

/* ───────────── Garantías con proveedores ───────────── */

const ESTADOS_GARANTIA = { PENDIENTE: 'Pendiente', ENVIADA: 'Enviada al proveedor', REPUESTA: 'Repuesta por el proveedor', NOTA_CREDITO: 'Nota de crédito del proveedor', RECHAZADA: 'Rechazada (pérdida)' };

function listarGarantias(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['garantias', 'reportes']);
  filtro = filtro || {};
  const l = Repo.filas('GARANTIAS').filter(function (g) {
    return num_(g.ID) && visibleSede_(ses, txt_(g.SEDE)) && (!filtro.sede || g.SEDE === filtro.sede) &&
      (!filtro.estado || (filtro.estado === 'ABIERTAS' ? ['PENDIENTE', 'ENVIADA'].indexOf(g.ESTADO) >= 0 : g.ESTADO === filtro.estado));
  });
  const info = itemsPorId_(l.map(function (g) { return g.ITEM_ID; }));
  return l.map(function (g) {
    const it = info[String(num_(g.ITEM_ID))] || { art: {} };
    return { id: num_(g.ID), fecha: fechaTxt_(g.FECHA), sede: txt_(g.SEDE), itemId: num_(g.ITEM_ID), codigoInterno: txt_(it.CODIGO_INTERNO), codigoProveedor: txt_(it.CODIGO_PROVEEDOR),
      descripcion: txt_(it.art.DESCRIPCION), proveedor: txt_(g.PROVEEDOR), cantidad: num_(g.CANTIDAD), costo: puede_(ses, 'ver_costos') ? num_(g.COSTO) : undefined,
      documento: txt_(g.DOCUMENTO), nota: txt_(g.NOTA_NUMERO), estado: txt_(g.ESTADO), estadoNombre: ESTADOS_GARANTIA[txt_(g.ESTADO)] || txt_(g.ESTADO),
      resueltoPor: txt_(g.RESUELTO_POR), fechaResuelto: fechaTxt_(g.FECHA_RESUELTO), montoReconocido: num_(g.MONTO_RECONOCIDO), observacion: txt_(g.OBSERVACION) };
  }).sort(function (a, b) { return b.id - a.id; });
}

/**
 * Avanza una garantía: ENVIADA (salió al proveedor), REPUESTA (el proveedor entregó otra pieza: entra al inventario),
 * NOTA_CREDITO (el proveedor reconoce un monto) o RECHAZADA (queda como pérdida).
 */
function resolverGarantia(token, id, d) {
  const ses = sesion_(token);
  exigir_(ses, 'garantias');
  d = d || {};
  const estado = txt_(d.estado);
  if (!ESTADOS_GARANTIA[estado] || estado === 'PENDIENTE') throw new Error('Estado de garantía inválido.');
  return conLock_(function () {
    const g = Repo.buscar('GARANTIAS', 'ID', num_(id));
    if (!g) throw new Error('La garantía no existe.');
    if (['PENDIENTE', 'ENVIADA'].indexOf(g.ESTADO) < 0) throw new Error('La garantía ya está cerrada (' + (ESTADOS_GARANTIA[g.ESTADO] || g.ESTADO) + ').');
    if (estado === 'ENVIADA' && g.ESTADO === 'ENVIADA') throw new Error('Ya se marcó como enviada.');
    exigirSede_(ses, txt_(g.SEDE));
    ses.sede = txt_(g.SEDE);
    const obs = txt_(d.observacion);
    if (estado === 'RECHAZADA' && obs.length < 5) throw new Error('Explica por qué el proveedor la rechazó.');
    const cambios = { ESTADO: estado, OBSERVACION: [txt_(g.OBSERVACION), obs].filter(String).join(' · ') };
    if (estado !== 'ENVIADA') { cambios.RESUELTO_POR = ses.usuario; cambios.FECHA_RESUELTO = new Date(); }
    if (estado === 'NOTA_CREDITO') {
      const m = redondear_(num_(d.monto));
      if (!(m > 0)) throw new Error('Indica el monto que reconoce el proveedor.');
      cambios.MONTO_RECONOCIDO = m;
      // La nota de crédito rebaja la deuda con el proveedor en la zona de la tienda.
      const nc = crearAbono_(ses, { tipo: 'NOTA_CREDITO', moneda: 'USD', montoMoneda: m, montoUsd: m, zona: zonaDeSede_(g.SEDE), proveedor: txt_(g.PROVEEDOR),
        fecha: new Date(), documento: txt_(d.documento) || txt_(g.DOCUMENTO), observacion: 'Garantía ' + txt_(g.DOCUMENTO) + (obs ? ' · ' + obs : ''),
        origen: 'GARANTIA', garantiaId: num_(g.ID) });
      cambios.OBSERVACION = [cambios.OBSERVACION, 'NC ' + nc.numero].filter(String).join(' · ');
    }
    if (estado === 'REPUESTA') {
      moverStock_([{ itemId: num_(g.ITEM_ID), almacen: txt_(g.SEDE), cantidad: num_(g.CANTIDAD), tipo: 'GARANTIA_REPOSICION', documento: txt_(g.DOCUMENTO),
        costo: num_(g.COSTO), obs: 'Garantía ' + g.PROVEEDOR }], ses);
    }
    Repo.actualizar('GARANTIAS', g._fila, cambios);
    auditar_(ses, 'GARANTIAS', estado, txt_(g.DOCUMENTO), { item: num_(g.ITEM_ID), cantidad: num_(g.CANTIDAD), monto: cambios.MONTO_RECONOCIDO || 0, obs: obs });
    return true;
  });
}
