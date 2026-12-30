// Entrega 14: cuentas por cobrar y por pagar fiscales.
{
  console.log('\n— Entrega 14: cuentas por cobrar y por pagar fiscales —');
  const neg14 = R('config_("PERMITIR_STOCK_NEGATIVO", "NO")');
  R('guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", "SI")');
  const rif = R(`rifDeSede_('AV')`);
  const cli = R(`num_(Repo.filas('CLIENTES').find(function(x){ return limpiarDoc_(x.DOCUMENTO).replace(/\\D/g,'').length >= 9; }).ID)`);
  const tasa = R(`tasaCobro_('P2', tasasVenta_())`);
  const tot = R(`precio2_(150, Repo.buscar('ITEMS','ID',__IT), tasasVenta_())`);
  const totBs = Math.round(tot * tasa * 100) / 100;
  const venta = (pagos) => R(`registrarNota(__S, ${J({ sede: 'AV', tipo: 'VENTA', tipoPrecio: 'P2', clienteId: cli, ajustar: true, items: [{ itemId: '__IT__', cantidad: 1, precio1: 150 }], pagos })})`.replace('"__IT__"', '__IT'));
  // Factura a crédito sin nota (sin retención) por el doble de una venta.
  R(`(function(){ const c = Repo.buscar('CLIENTES','ID',${cli}); Repo.actualizar('CLIENTES', c._fila, {CONTRIBUYENTE:'NATURAL'}); })()`);
  const cu = R(`(function(){ const l = calcularLibroFiscal_('${rif}', periodoDe_(new Date())); const c = Object.keys(l.filas).find(function(k){ return l.filas[k].finU > 0 && l.filas[k].finBs > 0; }); return l.filas[c].finBs / l.filas[c].finU; })()`);
  const totCred = Math.max(Math.round(cu * 1.3 * 1.16 * 100) / 100, totBs * 2);
  const ren = R(`proponerRenglonesFactura(__A, 'AV', ${totCred}, [])`).renglones;
  const fc = R(`emitirFacturaFiscal(__A, ${J({ credito: true, sede: 'AV', totalBs: totCred, clienteId: cli, numero: '91001', control: '00-91001', condicion: 'CREDITO', dias: 15, renglones: ren })})`);
  ok(fc.saldoBs === totCred, 'la factura a crédito queda con saldo igual al total');
  ok(R(`fiscalCxc(__A, {sede:'AV', estado:'PENDIENTE'})`).some(x => x.id === fc.id), 'aparece en Por cobrar');
  // Dos ventas de días distintos (simulado) pagadas en Bs, sin factura: se asignan a la factura.
  const n1 = venta([{ metodo: 'PDV', monto: totBs, terminal: 'T1' }]);
  const n2 = venta([{ metodo: 'PAGO_MOVIL', monto: totBs, banco: 'BANESCO', referencia: '888222' }]);
  const pend = R(`fiscalPorFacturar(__A, {sede:'AV'})`).filter(p => p.nota === n1.numero || p.nota === n2.numero);
  ok(pend.length === 2, 'los dos pagos están en Por facturar');
  falla(() => R(`fiscalAsignarCobros(__A, ${fc.id}, ${J(pend.concat(pend).map(p => ({ hoja: p.hoja, id: p.id })))})`), '', 'no se asigna más que el saldo') ;
  const f1 = R(`fiscalAsignarCobros(__A, ${fc.id}, ${J([pend[0]].map(p => ({ hoja: p.hoja, id: p.id })))})`);
  ok(Math.abs(f1.saldoBs - (totCred - pend[0].montoBs)) < 0.01, 'el cobro rebaja el saldo');
  ok(!R(`fiscalPorFacturar(__A, {sede:'AV'})`).some(p => p.id === pend[0].id && p.hoja === pend[0].hoja), 'el pago asignado sale de Por facturar');
  falla(() => R(`emitirFacturaFiscal(__A, ${J({ pagos: [{ hoja: pend[0].hoja, id: pend[0].id }], clienteId: cli, numero: '91002', control: '00-91002', renglones: ren })})`), 'ya está en otra factura', 'un pago asignado no se factura otra vez');
  const det = R(`fiscalCobrosFactura(__A, ${fc.id})`);
  ok(det.cobros.length === 1 && det.cobros[0].nota === pend[0].nota, 'la factura muestra el cobro asignado');
  R(`fiscalQuitarCobro(__A, ${fc.id}, '${pend[0].hoja}', ${pend[0].id})`);
  ok(R(`fiscalCxc(__A, {sede:'AV'})`).find(x => x.id === fc.id).saldoBs === totCred, 'quitar el cobro devuelve el saldo');
  ok(R(`fiscalPorFacturar(__A, {sede:'AV'})`).some(p => p.id === pend[0].id && p.hoja === pend[0].hoja), 'y el pago vuelve a Por facturar');
  const f2 = R(`fiscalAsignarCobros(__A, ${fc.id}, ${J(pend.map(p => ({ hoja: p.hoja, id: p.id })))})`);
  ok(Math.abs(f2.saldoBs - Math.max(0, totCred - pend[0].montoBs - pend[1].montoBs)) < 0.01, 'dos cobros de notas distintas rebajan el saldo');
  R(`anularFactura(__A, ${fc.id}, 'Prueba E14 anular')`);
  ok(R(`fiscalPorFacturar(__A, {sede:'AV'})`).filter(p => p.nota === n1.numero || p.nota === n2.numero).length === 2, 'al anular la factura sus cobros vuelven a Por facturar');
  // Cuentas por pagar fiscales: la compra registrada en el libro (prueba E12) vale base + IVA.
  // Se registra en el libro una compra pendiente, con todas sus líneas en un código 177 existente.
  const pendC = R('fiscalCompras(__A,"J502800360")').pendientes.find(c => c.estadoCompra !== 'ANULADA');
  const detC = R(`fiscalCompra(__A,${pendC.id})`);
  const cod = R(`Object.keys(codigosFiscal_('J502800360'))[0]`);
  R(`fiscalRegistrarEntrada(__A,${J({ compraId: pendC.id, baseBs: 20000, lineas: detC.lineas.map(l => ({ n: l.n, codigo: cod })) })})`);
  const cp = R(`fiscalCxp(__A, {})`).filter(y => y.compraId === pendC.id);
  ok(cp.length > 0, 'las compras del libro fiscal aparecen en Por pagar');
  const x = cp[0];
  ok(Math.abs(x.totalBs - (x.baseBs + x.ivaBs)) < 0.01 && x.ivaBs > 0, 'total = base + IVA');
  const zona = R(`zonaDeSede_(Repo.buscar('COMPRAS','ID',${x.compraId}).SEDE)`);
  const pg = R(`registrarPagoProveedor(__A, ${J({ zona, proveedor: x.proveedor, tipo: 'PAGO', cuentaId: '__CB__', monto: Math.round(x.totalBs * 0.6 * 100) / 100, tasa: 300, bcv: 300, referencia: 'F14-1' })})`.replace('"__CB__"', '__CB'));
  ok(pg && pg.id, 'pago en Bs al proveedor registrado en Cuentas por pagar');
  const ab = R(`fiscalPagosProveedor(__A, ${J(x.proveedor)}, ${x.compraId})`).abonos.find(a => a.referencia === 'F14-1');
  ok(ab && ab.disponibleBs > 0, 'el pago aparece para cruzar');
  falla(() => R(`fiscalCruzarPago(__A, ${x.compraId}, ${ab.id}, ${ab.montoBs + 1})`), 'le quedan', 'no se cruza más de lo que tiene el pago');
  const c1 = R(`fiscalCruzarPago(__A, ${x.compraId}, ${ab.id}, ${Math.round(ab.montoBs / 2 * 100) / 100})`);
  ok(Math.abs(c1.saldoBs - (x.saldoBs - Math.round(ab.montoBs / 2 * 100) / 100)) < 0.01, 'el cruce rebaja el saldo de la factura');
  const ab2 = R(`fiscalPagosProveedor(__A, ${J(x.proveedor)}, ${x.compraId})`);
  ok(Math.abs(ab2.abonos.find(a => a.id === ab.id).disponibleBs - (ab.montoBs - Math.round(ab.montoBs / 2 * 100) / 100)) < 0.01, 'al pago le queda el resto para otras facturas');
  falla(() => R(`fiscalAnularEntrada(__A, ${x.compraId}, 'Prueba con cruces')`), 'quítalos primero', 'no se anula la entrada con pagos cruzados');
  R(`fiscalQuitarCruce(__A, ${ab2.cruces[0].id})`);
  ok(R(`fiscalCxp(__A, {})`).find(y => y.compraId === x.compraId).pagadoBs === x.pagadoBs, 'quitar el cruce devuelve el saldo');
  R(`guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", ${J(neg14)})`);
}
