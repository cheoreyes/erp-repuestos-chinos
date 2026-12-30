// Entrega 15: libro 177 (salidas primero de la existencia inicial), retención entregada al cobrar,
// devolución de dinero por cuenta, presupuesto sin IVA (solo pantalla) y Zelle a proveedor por fecha / anticipo.
{
  console.log('\n— Entrega 15: libro 177, retención entregada, reintegro por cuenta y Zelle a proveedor —');
  const neg15 = R('config_("PERMITIR_STOCK_NEGATIVO", "NO")');
  R('guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", "SI")');
  const r2 = x => Math.round(x * 100) / 100;

  // 1. Libro 177: las salidas usan primero la existencia inicial a su costo; el resto, al promedio de inicial + entradas.
  const per = R('periodoDe_(new Date())');
  // Código nuevo con existencia inicial de 5 und a Bs 1.000 c/u.
  R(`(function(){ Repo.insertar('FISCAL_CODIGOS', [{ RIF: 'J-50280036-0', CODIGO: 'E15-1', DESCRIPCION: 'CODIGO PRUEBA E15', ACTIVO: true, CREADO: new Date(), USUARIO: 'prueba' }]);
    Repo.insertar('FISCAL_MOV', [{ ID: Repo.siguiente('FISCAL_MOV'), RIF: 'J-50280036-0', FECHA: new Date(), PERIODO: '${per}', CODIGO: 'E15-1', TIPO: 'INICIAL', CANTIDAD: 5, COSTO_BS: 5000, DOCUMENTO: 'PRUEBA', ESTADO: 'ACTIVO' }]); })()`);
  const lib0 = R(`fiscalLibro(__A, 'J502800360', '${per}')`).filas;
  const x0 = lib0.find(f => f.codigo === 'E15-1' && f.iniU === 5 && f.iniBs === 5000);
  ok(!!x0, 'hay un código con existencia inicial y sin movimientos en el mes');
  const cIni = x0.iniBs / x0.iniU, cEnt = r2(cIni * 1.5);
  R(`fiscalMovimientoManual(__A, ${J({ rif: 'J502800360', tipo: 'ENTRADA', codigo: x0.codigo, cantidad: 4, costoBs: r2(cEnt * 4), motivo: 'Entrada de prueba E15' })})`);
  R(`fiscalMovimientoManual(__A, ${J({ rif: 'J502800360', tipo: 'RETIRO', codigo: x0.codigo, cantidad: x0.iniU + 1, motivo: 'Retiro de prueba E15' })})`);
  const x1 = R(`fiscalLibro(__A, 'J502800360', '${per}')`).filas.find(f => f.codigo === x0.codigo);
  const prom = (x0.iniBs + r2(cEnt * 4)) / (x0.iniU + 4);
  ok(Math.abs(x1.retBs - r2(x0.iniBs + prom)) < 0.02, `el retiro sale primero a costo inicial y 1 und al promedio (Bs ${x1.retBs})`);
  ok(Math.abs(x1.finBs - r2(x0.iniBs + r2(cEnt * 4) - x1.retBs)) < 0.02 && x1.finU === 3, 'la existencia final queda con el resto del valor');
  ok(Math.abs(x1.costoIni - cIni) < 0.01 && Math.abs(x1.costo - x1.finBs / 3) < 0.01, 'costo inicial y costo promedio unitario (final ÷ unidades) para el mes siguiente');
  ok(Math.abs(R(`costoCodigoFiscal(__A, 'AV', '${x0.codigo}')`).costoU - prom) < 0.01, 'sin existencia inicial restante, la próxima salida va al promedio');

  // 2. Retención marcada entregada en el mismo cobro.
  const cli = R(`num_(Repo.filas('CLIENTES').find(function(x){ return limpiarDoc_(x.DOCUMENTO).replace(/\\D/g,'').length >= 9; }).ID)`);
  const contrib = R(`txt_(Repo.buscar('CLIENTES','ID',${cli}).CONTRIBUYENTE)`);
  R(`(function(){ const c = Repo.buscar('CLIENTES','ID',${cli}); Repo.actualizar('CLIENTES', c._fila, {CONTRIBUYENTE:'ESPECIAL'}); })()`);
  const tasa = R(`tasaCobro_('P2', tasasVenta_())`);
  const tot = R(`precio2_(150, Repo.buscar('ITEMS','ID',__IT), tasasVenta_())`);
  const totBs = r2(tot * tasa), retBs = r2(totBs * 0.16 / 1.16 * 0.75);
  const venta = (pagos) => R(`registrarNota(__S, ${J({ sede: 'AV', tipo: 'VENTA', tipoPrecio: 'P2', clienteId: cli, ajustar: true, items: [{ itemId: '__IT__', cantidad: 1, precio1: 150 }], pagos })})`.replace('"__IT__"', '__IT'));
  falla(() => venta([{ metodo: 'RETENCION_IVA', monto: retBs, retEstado: 'ENTREGADA', comprobante: '2026120000077', fechaComprobante: '2026-12-30' }, { metodo: 'PDV', monto: r2(totBs - retBs), terminal: 'T1' }]),
    '14 dígitos', 'el comprobante entregado en el cobro debe tener 14 dígitos');
  const nr = venta([{ metodo: 'RETENCION_IVA', monto: retBs, retEstado: 'ENTREGADA', comprobante: '20261200000777', fechaComprobante: '2026-12-30' }, { metodo: 'PDV', monto: r2(totBs - retBs), terminal: 'T1' }]);
  const rt = R(`fiscalRetenciones(__A, {})`).find(x => x.nota === nr.numero);
  ok(rt && rt.estado === 'ENTREGADA' && rt.comprobante === '20261200000777' && rt.fechaComprobante === '2026-12-30', 'la retención queda entregada con su comprobante desde el cobro');
  falla(() => venta([{ metodo: 'RETENCION_IVA', monto: retBs, retEstado: 'ENTREGADA', comprobante: '20261200000777', fechaComprobante: '2026-12-30' }, { metodo: 'PDV', monto: r2(totBs - retBs), terminal: 'T1' }]),
    'ya está anotado', 'el mismo comprobante del cliente no se usa dos veces');
  const np = venta([{ metodo: 'RETENCION_IVA', monto: retBs }, { metodo: 'PDV', monto: r2(totBs - retBs), terminal: 'T1' }]);
  ok(R(`fiscalRetenciones(__A, {estado:'PENDIENTE'})`).some(x => x.nota === np.numero), 'sin marcarla, queda pendiente como antes');
  R(`(function(){ const c = Repo.buscar('CLIENTES','ID',${cli}); Repo.actualizar('CLIENTES', c._fila, {CONTRIBUYENTE:${J(contrib)}}); })()`);

  // 3. Devolución de dinero desde una cuenta de la empresa (no pasa por la caja).
  const nv = venta([{ metodo: 'PDV', monto: totBs, terminal: 'T1' }]);
  const base = { notaId: nv.id, tipo: 'DEVOLUCION', devueltos: [{ itemId: ctx.__IT, cantidad: 1, destino: 'INVENTARIO' }], destinoDinero: 'REINTEGRO', monedaReintegro: 'CUENTA', motivo: 'Prueba E15 reintegro' };
  const cta = { cuentaId: ctx.__CB, beneficiario: 'maria gonzalez', documento: 'V-12345678', banco: 'Banesco', referencia: '' };
  falla(() => R(`registrarPostventa(__A, ${J(Object.assign({}, base, { cuentaReintegro: cta }))})`), 'referencia', 'el reintegro por cuenta pide la referencia');
  const dv = R(`registrarPostventa(__A, ${J(Object.assign({}, base, { cuentaReintegro: Object.assign({}, cta, { referencia: 'R-E15' }) }))})`);
  const mov = R(`movimientosCuentas_([${ctx.__CB}])`).find(m => m.tipo === 'REINTEGRO' && m.documento === dv.numero);
  ok(dv.cuentaId === ctx.__CB && mov && mov.monto < 0 && Math.abs(-mov.monto - dv.reintegroMonto) < 0.01 && mov.ref === 'R-E15', `el reintegro de ${dv.numero} sale de la cuenta como egreso (${mov && mov.monto})`);
  const gp = R(`getPostventa(__A, ${dv.id})`);
  ok(gp.beneficiario === 'MARIA GONZALEZ' && gp.bancoDestino === 'Banesco' && gp.referencia === 'R-E15', 'el documento guarda quién recibe, el banco y la referencia');

  // 4. Zelle de cliente a un proveedor sin compras: queda como anticipo y se cruza con su próxima compra.
  R('guardarProveedor(__A,{nombre:"PROV ZELLE E15",color:"#0f766e",diasCredito:15},true)');
  const vz = R(`registrarNota(__V, {sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"ZELLE_PROV",monto:500,proveedor:"PROV ZELLE E15",remitente:"pedro",referencia:"Z-E15"}]})`);
  const z = R('listarZelleProveedor(__A,{pendientes:true})').find(x => x.nota === vz.numero);
  const a1 = R(`aplicarZelleProveedor(__A, ${z.id}, 0, 200)`);
  ok(!a1.aplicaciones.length && a1.anticipo === 200, 'sin compras del proveedor, el Zelle queda como anticipo');
  const c1 = R('registrarCargoProveedor(__A,{zona:"MARACAY",proveedor:"PROV ZELLE E15",tipo:"FACTURA",documento:"ANT-1",monto:150,fecha:"2026-12-01",observacion:"Factura de prueba E15"})');
  const c2 = R('registrarCargoProveedor(__A,{zona:"MARACAY",proveedor:"PROV ZELLE E15",tipo:"FACTURA",documento:"ANT-2",monto:400,fecha:"2026-12-02",observacion:"Factura de prueba E15"})');
  const doc = id => R(`(function(){ var d = Repo.buscar('CXP_DOCS','ID',${id}); return { saldo: num_(d.SALDO), monto: num_(d.MONTO) }; })()`);
  ok(doc(c1.id).saldo === 0 && doc(c2.id).saldo === 350, 'el anticipo de $200 se cruza con la primera factura que llega ($150) y el resto con la siguiente');
  const a2 = R(`aplicarZelleProveedor(__A, ${z.id}, 0, 300)`);
  ok(a2.aplicaciones.length === 1 && a2.aplicaciones[0].docId === c2.id && a2.aplicaciones[0].monto === 300 && doc(c2.id).saldo === 50, 'el resto del Zelle se reparte por fecha: va a la factura más antigua con saldo');
  const c3 = R('registrarCargoProveedor(__A,{zona:"MARACAY",proveedor:"PROV ZELLE E15",tipo:"FACTURA",documento:"ANT-3",monto:100,fecha:"2026-11-15",observacion:"Factura vieja de prueba E15"})');
  const pp = R(`registrarPagoProveedor(__A,{zona:"MARACAY",proveedor:"PROV ZELLE E15",tipo:"PAGO",cuentaId:__CZ,monto:120,referencia:"PP-E15"})`);
  ok(pp.aplicaciones[0].docId === c3.id && pp.aplicaciones[0].monto === 100 && pp.aplicaciones[1].docId === c2.id && pp.aplicaciones[1].monto === 20, 'un abono manual también va primero a la factura de fecha más antigua');
  ok(!R('listarZelleProveedor(__A,{pendientes:true})').some(x => x.id === z.id), 'el Zelle queda aplicado completo');

  R(`guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", ${J(neg15)})`);
}
