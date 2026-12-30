/* ═════════════ Entrega 14 (versión Supabase): cuentas por cobrar y por pagar fiscales ═════════════
 * Cobrar: una factura fiscal a crédito queda con saldo en Bs. Se le asignan pagos en Bs de notas de cualquier día que aún no
 *   tengan factura (punto, transferencia, pago móvil, sin notificar). Al asignarlos rebajan el saldo y salen de «Por facturar».
 * Pagar: cada factura de compra registrada en el libro fiscal vale base + IVA en Bs. Se cruza con los pagos a ese proveedor
 *   ya registrados en Cuentas por pagar desde una cuenta en Bs; un pago puede repartirse entre varias facturas.
 * Repuestos Chinos no es agente de retención: las compras se pagan completas.
 */

/* ───────────── Cuentas por cobrar fiscales ───────────── */

function cobrosDeFactura_(fid) {
  return Repo.buscarTodos('FACTURA_PAGOS', 'FACTURA_ID', num_(fid)).filter(function (x) { return txt_(x.ESTADO) === 'ACTIVO' && txt_(x.TIPO) === 'COBRO'; });
}

/** Facturas a crédito con su saldo. filtro: {sede, estado: PENDIENTE|PAGADA|'' , clienteId, q} */
function fiscalCxc(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['facturar', 'fiscal', 'cxc']);
  asegurarFiscal_();
  filtro = filtro || {};
  const hoy = diaISO_(new Date()), q = normBusqueda_(filtro.q || '');
  return Repo.filas('FACTURAS').filter(function (f) {
    if (f.ESTADO !== 'ACTIVA' || txt_(f.CONDICION) !== 'CREDITO') return false;
    if (!visibleSede_(ses, txt_(f.SEDE)) || (filtro.sede && txt_(f.SEDE) !== filtro.sede)) return false;
    if (num_(filtro.clienteId) && num_(f.CLIENTE_ID) !== num_(filtro.clienteId)) return false;
    const pend = num_(f.SALDO_BS) > 0.009;
    if (filtro.estado === 'PENDIENTE' && !pend) return false;
    if (filtro.estado === 'PAGADA' && pend) return false;
    if (q && normBusqueda_([f.NUMERO_FACTURA, f.CLIENTE_NOMBRE, f.CLIENTE_DOC, f.NOTA_NUMERO].join(' ')).indexOf(q) < 0) return false;
    return true;
  }).map(function (f) {
    const o = facturaObj_(f), cobros = cobrosDeFactura_(f.ID);
    o.cobradoBs = redondear_(cobros.reduce(function (s, x) { return s + num_(x.MONTO_BS); }, 0));
    o.cobros = cobros.length;
    o.vencida = o.saldoBs > 0.009 && o.vence && o.vence < hoy;
    return o;
  }).sort(function (a, b) { return a.vence < b.vence ? -1 : a.vence > b.vence ? 1 : a.id - b.id; });
}

/** Detalle de cobros de una factura a crédito. */
function fiscalCobrosFactura(token, id) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['facturar', 'fiscal', 'cxc']);
  asegurarFiscal_();
  const f = Repo.buscar('FACTURAS', 'ID', num_(id));
  if (!f || !visibleSede_(ses, txt_(f.SEDE))) throw new Error('No existe la factura.');
  const metodos = metodosPorCodigo_();
  return { factura: facturaObj_(f), cobros: cobrosDeFactura_(f.ID).map(function (x) {
    const p = Repo.buscar(txt_(x.HOJA), 'ID', num_(x.PAGO_ID));
    const o = p ? pagoResumen_(p, txt_(x.HOJA), metodos) : { hoja: txt_(x.HOJA), id: num_(x.PAGO_ID), nota: txt_(x.NOTA_NUMERO) };
    o.montoBs = num_(x.MONTO_BS); o.asignado = fechaTxt_(x.FECHA); o.usuario = txt_(x.USUARIO);
    return o;
  }) };
}

/** Asigna pagos en Bs sin factura a una factura a crédito. pagos: [{hoja, id}] */
function fiscalAsignarCobros(token, facturaId, pagos) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['facturar', 'fiscal', 'cxc']);
  asegurarFiscal_();
  if (!(pagos || []).length) throw new Error('Elige los pagos que vas a asignar.');
  return conLock_(function () {
    const f = Repo.buscar('FACTURAS', 'ID', num_(facturaId));
    if (!f || f.ESTADO !== 'ACTIVA') throw new Error('La factura no existe o está anulada.');
    if (txt_(f.CONDICION) !== 'CREDITO') throw new Error('La factura ' + f.NUMERO_FACTURA + ' es de contado: no tiene saldo por cobrar.');
    exigirSede_(ses, txt_(f.SEDE));
    const filas = pagosParaFactura_(ses, pagos);
    const enteras = notasFacturadasEnteras_();
    const rif = rifDeSede_(txt_(f.SEDE));
    filas.forEach(function (p) {
      if (enteras[num_(p.NOTA_ID)]) throw new Error('La nota ' + txt_(p.NUMERO) + ' ya tiene la factura ' + enteras[num_(p.NOTA_ID)] + '.');
      if (rifDeSede_(txt_(p.SEDE)) !== rif) throw new Error('El pago de ' + txt_(p.NUMERO) + ' es de una tienda con otro RIF.');
    });
    const suma = redondear_(filas.reduce(function (s, p) { return s + num_(p.MONTO); }, 0));
    const saldo = num_(f.SALDO_BS);
    if (suma > saldo + 0.01) throw new Error('Los pagos suman Bs ' + suma.toFixed(2) + ' y el saldo de la factura es Bs ' + saldo.toFixed(2) + '.');
    const hoy = new Date();
    Repo.insertar('FACTURA_PAGOS', filas.map(function (p) {
      return { FACTURA_ID: num_(f.ID), PAGO_ID: num_(p.ID), HOJA: p._hoja, NOTA_ID: num_(p.NOTA_ID), NOTA_NUMERO: txt_(p.NUMERO), MONTO_BS: num_(p.MONTO),
        ESTADO: 'ACTIVO', TIPO: 'COBRO', FECHA: hoy, USUARIO: ses.usuario };
    }));
    const nuevo = Math.max(0, redondear_(saldo - suma));
    Repo.actualizar('FACTURAS', f._fila, { SALDO_BS: nuevo < 0.01 ? 0 : nuevo });
    auditar_(ses, 'FISCAL', 'ASIGNAR_COBROS', txt_(f.NUMERO_FACTURA), { pagos: filas.length, montoBs: suma, saldo: nuevo });
    return facturaObj_(Repo.buscar('FACTURAS', 'ID', num_(f.ID)));
  });
}

/** Quita un cobro asignado: vuelve a «Por facturar» y el saldo sube. */
function fiscalQuitarCobro(token, facturaId, hoja, pagoId) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['fiscal', 'cxc']);
  asegurarFiscal_();
  return conLock_(function () {
    const f = Repo.buscar('FACTURAS', 'ID', num_(facturaId));
    if (!f || f.ESTADO !== 'ACTIVA') throw new Error('La factura no existe o está anulada.');
    exigirSede_(ses, txt_(f.SEDE));
    const x = cobrosDeFactura_(f.ID).find(function (c) { return txt_(c.HOJA) === txt_(hoja) && num_(c.PAGO_ID) === num_(pagoId); });
    if (!x) throw new Error('Ese pago no está asignado a la factura.');
    Repo.actualizar('FACTURA_PAGOS', x._fila, { ESTADO: 'ANULADO' });
    Repo.actualizar('FACTURAS', f._fila, { SALDO_BS: redondear_(num_(f.SALDO_BS) + num_(x.MONTO_BS)) });
    auditar_(ses, 'FISCAL', 'QUITAR_COBRO', txt_(f.NUMERO_FACTURA), { nota: txt_(x.NOTA_NUMERO), montoBs: num_(x.MONTO_BS) });
    return facturaObj_(Repo.buscar('FACTURAS', 'ID', num_(f.ID)));
  });
}

/* ───────────── Cuentas por pagar fiscales ───────────── */

function totalCompraFiscal_(x) {
  const base = num_(x.BASE_BS);
  return num_(x.TOTAL_BS) || redondear_(base + (x.IVA_BS === '' || x.IVA_BS === undefined ? base * ivaVentaPct_() / 100 : num_(x.IVA_BS)));
}
function crucesCompra_(compraId) {
  return Repo.filas('FISCAL_CXP_PAGOS').filter(function (x) { return num_(x.COMPRA_ID) === num_(compraId) && txt_(x.ESTADO) === 'ACTIVO'; });
}
function usadoAbono_(abonoId) {
  return redondear_(Repo.filas('FISCAL_CXP_PAGOS').filter(function (x) { return num_(x.ABONO_ID) === num_(abonoId) && txt_(x.ESTADO) === 'ACTIVO'; })
    .reduce(function (s, x) { return s + num_(x.MONTO_BS); }, 0));
}

/** Facturas de compra del libro fiscal con su total, pagado y saldo en Bs. filtro: {rif, proveedor, estado: PENDIENTE|PAGADA|''} */
function fiscalCxp(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['fiscal', 'cxp']);
  asegurarFiscal_();
  filtro = filtro || {};
  const rif = filtro.rif ? normRif_(filtro.rif) : '';
  const cruces = {};
  Repo.filas('FISCAL_CXP_PAGOS').forEach(function (x) { if (txt_(x.ESTADO) === 'ACTIVO') cruces[num_(x.COMPRA_ID)] = (cruces[num_(x.COMPRA_ID)] || 0) + num_(x.MONTO_BS); });
  return Repo.filas('FISCAL_COMPRAS').filter(function (x) {
    if (txt_(x.ESTADO) !== 'REGISTRADA') return false;
    if (rif && normRif_(x.RIF) !== rif) return false;
    if (filtro.proveedor && txt_(x.PROVEEDOR) !== filtro.proveedor) return false;
    const c = Repo.buscar('COMPRAS', 'ID', num_(x.COMPRA_ID));
    return !c || visibleSede_(ses, txt_(c.SEDE));
  }).map(function (x) {
    const total = totalCompraFiscal_(x), pagado = redondear_(cruces[num_(x.COMPRA_ID)] || 0);
    return { compraId: num_(x.COMPRA_ID), rif: txt_(x.RIF), numero: txt_(x.NUMERO), proveedor: txt_(x.PROVEEDOR), factura: txt_(x.FACTURA), fecha: diaISO_(x.FECHA_FACTURA),
      baseBs: num_(x.BASE_BS), ivaBs: redondear_(total - num_(x.BASE_BS)), totalBs: total, pagadoBs: pagado, saldoBs: redondear_(Math.max(0, total - pagado)) };
  }).filter(function (x) {
    if (filtro.estado === 'PENDIENTE') return x.saldoBs > 0.009;
    if (filtro.estado === 'PAGADA') return x.saldoBs <= 0.009;
    return true;
  }).sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.compraId - b.compraId; });
}

/** Pagos en Bs a un proveedor (abonos de CxP) con lo que les queda por cruzar, y los cruces de una factura. */
function fiscalPagosProveedor(token, proveedor, compraId) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['fiscal', 'cxp']);
  asegurarFiscal_();
  const cuentas = {};
  cuentasBanco_().forEach(function (k) { cuentas[k.id] = k; });
  const abonos = Repo.filas('CXP_ABONOS').filter(function (a) {
    return txt_(a.PROVEEDOR) === txt_(proveedor) && txt_(a.TIPO) === 'PAGO' && txt_(a.ESTADO) !== 'ANULADO' && txt_(a.MONEDA) === 'BS' && num_(a.MONTO_MONEDA) > 0;
  }).map(function (a) {
    const usado = usadoAbono_(a.ID), monto = num_(a.MONTO_MONEDA);
    return { id: num_(a.ID), numero: txt_(a.NUMERO), fecha: diaISO_(a.FECHA), cuenta: txt_(a.CUENTA) || (cuentas[num_(a.CUENTA_ID)] || {}).nombre || '', referencia: txt_(a.REFERENCIA),
      montoBs: monto, usadoBs: usado, disponibleBs: redondear_(Math.max(0, monto - usado)), zona: txt_(a.ZONA) };
  }).sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
  const cruces = num_(compraId) ? crucesCompra_(compraId).map(function (x) {
    const a = Repo.buscar('CXP_ABONOS', 'ID', num_(x.ABONO_ID)) || {};
    return { id: num_(x.ID), abonoId: num_(x.ABONO_ID), numero: txt_(a.NUMERO), fecha: diaISO_(a.FECHA), referencia: txt_(a.REFERENCIA), montoBs: num_(x.MONTO_BS), usuario: txt_(x.USUARIO) };
  }) : [];
  return { abonos: abonos, cruces: cruces };
}

/** Cruza parte de un pago a proveedor con una factura de compra. */
function fiscalCruzarPago(token, compraId, abonoId, montoBs) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['fiscal', 'cxp']);
  asegurarFiscal_();
  return conLock_(function () {
    const x = Repo.filas('FISCAL_COMPRAS').find(function (f) { return num_(f.COMPRA_ID) === num_(compraId) && txt_(f.ESTADO) === 'REGISTRADA'; });
    if (!x) throw new Error('La compra no está registrada en el libro fiscal.');
    const c = Repo.buscar('COMPRAS', 'ID', num_(compraId));
    if (c) exigirSede_(ses, txt_(c.SEDE));
    const a = Repo.buscar('CXP_ABONOS', 'ID', num_(abonoId));
    if (!a || txt_(a.ESTADO) === 'ANULADO' || txt_(a.TIPO) !== 'PAGO') throw new Error('El pago no existe o está anulado.');
    if (txt_(a.MONEDA) !== 'BS') throw new Error('Solo se cruzan pagos hechos en bolívares.');
    if (txt_(a.PROVEEDOR) !== txt_(x.PROVEEDOR)) throw new Error('El pago ' + txt_(a.NUMERO) + ' es de ' + txt_(a.PROVEEDOR) + ', no de ' + txt_(x.PROVEEDOR) + '.');
    const monto = redondear_(num_(montoBs));
    if (!(monto > 0)) throw new Error('Escribe el monto en Bs que se cruza.');
    const disp = redondear_(num_(a.MONTO_MONEDA) - usadoAbono_(a.ID));
    if (monto > disp + 0.009) throw new Error('Al pago ' + txt_(a.NUMERO) + ' le quedan Bs ' + disp.toFixed(2) + ' por cruzar.');
    const saldo = redondear_(totalCompraFiscal_(x) - crucesCompra_(compraId).reduce(function (s, y) { return s + num_(y.MONTO_BS); }, 0));
    if (monto > saldo + 0.009) throw new Error('A la factura ' + txt_(x.FACTURA) + ' le quedan Bs ' + saldo.toFixed(2) + ' por pagar.');
    Repo.insertar('FISCAL_CXP_PAGOS', [{ ID: Repo.siguiente('FISCAL_CXP'), FECHA: new Date(), COMPRA_ID: num_(compraId), ABONO_ID: num_(a.ID), PROVEEDOR: txt_(x.PROVEEDOR),
      MONTO_BS: monto, USUARIO: ses.usuario, ESTADO: 'ACTIVO' }]);
    auditar_(ses, 'FISCAL', 'CRUZAR_PAGO', txt_(x.FACTURA), { proveedor: txt_(x.PROVEEDOR), abono: txt_(a.NUMERO), montoBs: monto });
    return { saldoBs: redondear_(Math.max(0, saldo - monto)) };
  });
}

function fiscalQuitarCruce(token, id) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['fiscal', 'cxp']);
  asegurarFiscal_();
  return conLock_(function () {
    const x = Repo.buscar('FISCAL_CXP_PAGOS', 'ID', num_(id));
    if (!x || txt_(x.ESTADO) !== 'ACTIVO') throw new Error('El cruce no existe o ya se quitó.');
    Repo.actualizar('FISCAL_CXP_PAGOS', x._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario });
    auditar_(ses, 'FISCAL', 'QUITAR_CRUCE', String(num_(x.COMPRA_ID)), { abono: num_(x.ABONO_ID), montoBs: num_(x.MONTO_BS) });
    return true;
  });
}
