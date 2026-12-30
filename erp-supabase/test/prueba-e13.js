// Entrega 13: facturas fiscales con renglones 177, bandeja «Por facturar», crédito sin nota y retención de IVA.
{
  console.log('\n— Entrega 13: facturas fiscales y retención de IVA —');
  R(`asegurarFiscal_()`);
  const neg13 = R('config_("PERMITIR_STOCK_NEGATIVO", "NO")');
  R('guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", "SI")');
  // AV y SJ comparten RIF J-50280036-0 (de la prueba E12); su libro arrancó en un mes anterior con existencias.
  const rif = R(`rifDeSede_('AV')`);
  ok(!!rif, 'AV tiene RIF');
  const activo = R(`libroActivo_('${rif}')`);
  ok(activo === true, 'el libro 177 de AV está activo');
  // Venta en Bs con punto de venta a un cliente con RIF completo.
  const cli = R(`(function(){ const c = Repo.filas('CLIENTES').find(function(x){ return limpiarDoc_(x.DOCUMENTO).replace(/\\D/g,'').length >= 9; }); return c ? num_(c.ID) : 0; })()`);
  ok(cli > 0, 'hay un cliente con RIF de 9 dígitos');
  if (!R('cajaAbiertaSede_("AV")')) R('abrirCaja(__A,{sede:"AV",conteo:{USD:{otros:500},BS:{otros:50000}}})');
  const tasa = R(`tasaCobro_('P2', tasasVenta_())`);
  const tot = R(`precio2_(150, Repo.buscar('ITEMS','ID',__IT), tasasVenta_())`);
  const venta = (pagos, clienteId) => R(`registrarNota(__S, ${J({ sede: 'AV', tipo: 'VENTA', tipoPrecio: 'P2', clienteId, ajustar: true, items: [{ itemId: '__IT__', cantidad: 1, precio1: 150 }], pagos })})`.replace('"__IT__"', '__IT'));
  const nv = venta([{ metodo: 'PDV', monto: Math.round(tot * tasa * 100) / 100, terminal: 'T1' }], cli);
  ok(nv && nv.numero, 'venta con punto de venta registrada');
  // Bandeja «Por facturar» muestra el pago.
  const bandeja = R(`fiscalPorFacturar(__A, {sede:'AV'})`);
  const pg = bandeja.find(p => p.nota === nv.numero);
  ok(!!pg, 'el pago aparece en «Por facturar»');
  // Preparar desde la nota propone renglones que cuadran con la base y sin renglón bajo su costo.
  const pr = R(`prepararFactura(__A, {notaId: ${nv.id}})`);
  ok(Math.abs(pr.totalBs - pg.montoBs) < 0.01, 'el total de la factura es el pago en Bs');
  ok(pr.renglones.length > 0, 'propone renglones 177');
  const sb = pr.renglones.reduce((s, l) => s + l.baseBs, 0);
  ok(Math.abs(sb - pr.base) < 0.02, 'los renglones suman la base');
  ok(pr.renglones.every(l => l.baseBs + 0.005 >= l.costoBs), 'ningún renglón queda bajo su costo');
  const exAntes = R(`calcularLibroFiscal_('${rif}', periodoDe_(new Date())).filas['${pr.renglones[0].codigo}'].finU`);
  falla(() => R(`emitirFacturaFiscal(__A, ${J({ notaId: nv.id, clienteId: cli, numero: '', control: 'C1', renglones: pr.renglones })})`), 'número de factura', 'pide el número de la máquina fiscal');
  const f1 = R(`emitirFacturaFiscal(__A, ${J({ notaId: nv.id, clienteId: cli, numero: '90001', control: '00-90001', renglones: pr.renglones })})`);
  ok(f1.numero === '90001' && f1.origen === 'NOTA', 'factura emitida desde la nota');
  const exDesp = R(`calcularLibroFiscal_('${rif}', periodoDe_(new Date())).filas['${pr.renglones[0].codigo}'].finU`);
  ok(exAntes - exDesp === pr.renglones[0].cantidad, 'la factura saca los renglones del libro 177');
  ok(!R(`fiscalPorFacturar(__A, {sede:'AV'})`).some(p => p.nota === nv.numero), 'el pago sale de «Por facturar»');
  ok(R(`txt_(nota_(${nv.id}).FACTURA)`) === '90001', 'la nota queda con el número de factura');
  falla(() => R(`emitirFacturaFiscal(__A, ${J({ notaId: nv.id, clienteId: cli, numero: '90002', control: '00-90002', renglones: pr.renglones })})`), 'ya', 'no se factura dos veces el mismo pago');
  const det = R(`detalleFactura(__A, ${f1.id})`);
  ok(det.renglones.length === pr.renglones.length && det.pagos.length === 1, 'el detalle trae renglones y pago');
  // Anular: los renglones vuelven al libro y el pago vuelve a la bandeja.
  R(`anularFactura(__A, ${f1.id}, 'Prueba de anulación')`);
  ok(R(`calcularLibroFiscal_('${rif}', periodoDe_(new Date())).filas['${pr.renglones[0].codigo}'].finU`) === exAntes, 'al anular vuelven las existencias 177');
  ok(R(`fiscalPorFacturar(__A, {sede:'AV'})`).some(p => p.nota === nv.numero), 'al anular el pago vuelve a «Por facturar»');
  ok(R(`txt_(nota_(${nv.id}).FACTURA)`) === '', 'al anular la nota queda sin factura');
  // Dos pagos de notas distintas en una sola factura, a nombre de otro cliente.
  const nv2 = venta([{ metodo: 'PAGO_MOVIL', monto: Math.round(tot * tasa * 100) / 100, banco: 'BANESCO', referencia: '777111' }], 0);
  const lista = R(`fiscalPorFacturar(__A, {sede:'AV'})`).filter(p => p.nota === nv.numero || p.nota === nv2.numero);
  ok(lista.length === 2, 'dos pagos de notas distintas en la bandeja');
  const pr2 = R(`prepararFactura(__A, {pagos: ${J(lista.map(p => ({ hoja: p.hoja, id: p.id })))}})`);
  ok(Math.abs(pr2.totalBs - lista.reduce((s, p) => s + p.montoBs, 0)) < 0.01, 'el total cruza los dos pagos');
  const f2 = R(`emitirFacturaFiscal(__A, ${J({ pagos: lista.map(p => ({ hoja: p.hoja, id: p.id })), clienteId: cli, numero: '90003', control: '00-90003', renglones: pr2.renglones })})`);
  ok(f2.nota.indexOf(nv.numero) >= 0 && f2.nota.indexOf(nv2.numero) >= 0, 'la factura cubre las dos notas');
  ok(R(`txt_(nota_(${nv2.id}).CLIENTE_ID)`) === '' || R(`num_(nota_(${nv2.id}).CLIENTE_ID)`) === 0, 'la nota de consumidor final no cambia de cliente');
  // Factura a crédito sin nota, con retención indicada al facturar (cliente especial).
  const i0 = R(`ivaVentaPct_()`) / 100;
  R(`(function(){ const c = Repo.buscar('CLIENTES','ID',${cli}); Repo.actualizar('CLIENTES', c._fila, {CONTRIBUYENTE:'ESPECIAL'}); })()`);
  // Total a crédito: 1,3 veces el costo de un código con existencia, con IVA (cuadra con la existencia de prueba).
  const cu = R(`(function(){ const l = calcularLibroFiscal_('${rif}', periodoDe_(new Date())); const c = Object.keys(l.filas).find(function(k){ return l.filas[k].finU > 0 && l.filas[k].finBs > 0; }); return l.filas[c].finBs / l.filas[c].finU; })()`);
  const base3 = Math.round(cu * 1.3 * 100) / 100, iva3 = Math.round(base3 * i0 * 100) / 100, tot3 = Math.round((base3 + iva3) * 100) / 100;
  const pr3 = R(`prepararFactura(__A, {credito: true, sede: 'AV', totalBs: ${tot3}})`);
  ok(pr3.especial === false || pr3.cliente === null, 'sin cliente todavía no hay retención');
  const ren3 = R(`proponerRenglonesFactura(__A, 'AV', ${tot3}, [])`).renglones;
  ok(ren3.length > 0, 'propone renglones para la factura a crédito');
  const f3 = R(`emitirFacturaFiscal(__A, ${J({ credito: true, sede: 'AV', totalBs: tot3, clienteId: cli, numero: '90004', control: '00-90004', condicion: 'CREDITO', dias: 30, retPct: 75, renglones: ren3, observacion: 'Para retención' })})`);
  const ret3 = Math.round((tot3 - Math.round(tot3 / (1 + i0) * 100) / 100) * 0.75 * 100) / 100;
  ok(f3.condicion === 'CREDITO' && Math.abs(f3.retBs - ret3) < 0.02 && Math.abs(f3.saldoBs - (tot3 - f3.retBs)) < 0.02, 'crédito sin nota: retiene el 75 % del IVA y el cliente debe el neto');
  let rets = R(`fiscalRetenciones(__A, {estado:'PENDIENTE'})`);
  const r3 = rets.find(r => r.factura === '90004');
  ok(r3 && Math.abs(r3.montoBs - f3.retBs) < 0.01, 'la retención queda pendiente');
  falla(() => R(`marcarRetencion(__A, {id: ${r3.id}}, {comprobante: '123', fecha: '2026-12-29'})`), '14 dígitos', 'el comprobante tiene 14 dígitos');
  R(`marcarRetencion(__A, {id: ${r3.id}}, {comprobante: '20261200000123', fecha: '2026-12-29'})`);
  ok(R(`fiscalRetenciones(__A, {estado:'ENTREGADA'})`).some(r => r.comprobante === '20261200000123' && r.fechaComprobante === '2026-12-29'), 'la retención queda entregada con su comprobante y fecha');
  falla(() => R(`anularFactura(__A, ${f3.id}, 'Prueba anular entregada')`), 'ya se entregó', 'no se anula una factura con retención entregada');
  R(`marcarRetencion(__A, {id: ${r3.id}}, {pendiente: true})`);
  R(`anularFactura(__A, ${f3.id}, 'Prueba anular pendiente')`);
  ok(!R(`fiscalRetenciones(__A, {})`).some(r => r.factura === '90004'), 'al anular la factura se anula su retención');
  // Retención en el cobro: solo cliente especial; la nota queda pagada y la factura suma la retención.
  const i = R(`ivaVentaPct_()`) / 100;
  const totBs = Math.round(tot * tasa * 100) / 100, ivaBs = Math.round(totBs * i / (1 + i) * 100) / 100, ret = Math.round(ivaBs * 0.75 * 100) / 100;
  R(`asegurarMetodoRetencion_()`);
  falla(() => venta([{ metodo: 'PDV', monto: totBs - ret, terminal: 'T1' }, { metodo: 'RETENCION_IVA', monto: ret }], 0), 'contribuyente especial', 'consumidor final no retiene');
  const nv4 = venta([{ metodo: 'PDV', monto: Math.round((totBs - ret) * 100) / 100, terminal: 'T1' }, { metodo: 'RETENCION_IVA', monto: ret }], cli);
  ok(R(`nota_(${nv4.id}).ESTADO`) === 'PAGADA', 'con la retención la nota queda pagada');
  ok(R(`fiscalRetenciones(__A, {estado:'PENDIENTE'})`).some(r => r.nota === nv4.numero && r.factura === ''), 'la retención del cobro aparece pendiente sin factura');
  const pr4 = R(`prepararFactura(__A, {notaId: ${nv4.id}})`);
  ok(Math.abs(pr4.totalBs - totBs) < 0.02 && Math.abs(pr4.retBs - ret) < 0.01, 'la factura suma pago y retención');
  const f4 = R(`emitirFacturaFiscal(__A, ${J({ notaId: nv4.id, clienteId: cli, numero: '90005', control: '00-90005', renglones: pr4.renglones })})`);
  ok(Math.abs(f4.retBs - ret) < 0.01, 'la factura guarda la retención del cobro');
  ok(R(`fiscalRetenciones(__A, {})`).some(r => r.nota === nv4.numero && r.factura === '90005'), 'la retención queda enlazada a la factura');
  falla(() => R(`normalizarPagos_([{metodo:'RETENCION_IVA', monto: 10}], 300)`), 'solo se registra al cobrar', 'la retención no entra en abonos ni otros cobros');
  R(`guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", ${J(neg13)})`);
}
