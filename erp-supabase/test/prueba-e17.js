// Entrega 17: colores de proveedores, precio elegido en presupuestos y pedidos, «Cambiar total» al cobrar y fotos de los artículos.
{
  console.log('\n— Entrega 17: colores, precio del pedido, redondeo y fotos —');

  // Colores fijos de los proveedores de la lista; otro proveedor que repetía uno de esos colores toma uno de la paleta.
  R(`(function () { var o = Repo.filas('PROVEEDORES').find(function (x) { return txt_(x.NOMBRE) === 'JUANGAO'; });
    Repo.actualizar('PROVEEDORES', o._fila, { COLOR: '#000000' }); PropertiesService.getScriptProperties().setProperty('COLORES_V17', ''); limpiarCaches_(); return true; })()`);
  R('asegurarColoresProveedores17_()');
  const pv = R('proveedores_()'), col = n => String((pv.find(p => p.nombre === n) || {}).color || '').toLowerCase();
  ok(col('KEN') === '#000000' && col('AUTOFRANCE') === '#4682b4' && col('KUANG D') === '#6f2da8' && col('KUANG C') === '#6f2da8'
    && col('TRANSVICTORIA') === '#e07117' && col('4K') === '#777b7e' && col('DISDENSO') === '#e1ad01' && col('FRACO') === '#ffa6c9', 'los proveedores de la lista quedan con su color');
  ok(col('JUANGAO') && col('JUANGAO') !== '#000000', 'otro proveedor que repetía un color de la lista toma otro de la paleta');
  R(`(function () { var k = Repo.filas('PROVEEDORES').find(function (x) { return txt_(x.NOMBRE) === 'KEN'; }); Repo.actualizar('PROVEEDORES', k._fila, { COLOR: '#123456' }); limpiarCaches_(); return true; })()`);
  R('asegurarColoresProveedores17_()');
  ok(String(R('proveedores_()').find(p => p.nombre === 'KEN').color).toLowerCase() === '#123456', 'se aplica una sola vez: después el color se cambia en Proveedores');

  // Precio elegido en el pedido (clic en el total): queda en el presupuesto y en el pedido en espera.
  const pr = R(`registrarNota(__S,{sede:"AV",tipo:"PRESUPUESTO",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:2}]})`);
  ok(R(`getNota(__A, ${pr.id})`).tipoPrecio === 'P1', 'el presupuesto guarda el precio elegido (Precio 1)');
  const pr2 = R(`registrarNota(__S,{sede:"AV",tipo:"PRESUPUESTO",tipoPrecio:"P2",items:[{itemId:__IT,cantidad:1}]})`);
  ok(R(`getNota(__A, ${pr2.id})`).tipoPrecio === 'P2', 'el presupuesto guarda Precio 2');
  const pr3 = R(`registrarNota(__S,{sede:"AV",tipo:"PRESUPUESTO",items:[{itemId:__IT,cantidad:1}]})`);
  ok(!R(`getNota(__A, ${pr3.id})`).tipoPrecio, 'sin precio elegido el presupuesto sigue como antes');

  // «Cambiar total» al cobrar: la diferencia se reparte en % entre los productos.
  const negAntes = R('config_("PERMITIR_STOCK_NEGATIVO", "NO")');
  R('guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", "SI")');
  if (!R('cajaAbiertaSede_("AV")')) R('abrirCaja(__A,{sede:"AV",conteo:{USD:{otros:500},BS:{otros:50000}}})');
  const venta = obj => `registrarNota(__S,${J(Object.assign({ sede: 'AV', tipo: 'VENTA', tipoPrecio: 'P1', items: [{ itemId: '__IT', cantidad: 2, precio1: 150 }] }, obj))})`.replace('"__IT"', '__IT');
  const r1 = R(venta({ totalObjetivo: 299.5, pagos: [{ metodo: 'EFECTIVO_USD', monto: 299.5 }] }));
  const n1 = R(`getNota(__A, ${r1.id})`);
  ok(r1.total === 299.5 && r1.estado === 'PAGADA' && r1.redondeo === -0.5, 'un redondeo de hasta $ 1 lo hace quien cobra y la nota queda pagada');
  ok(Math.abs(n1.items[0].precio1 - 149.75) < 0.001 && Math.abs(n1.items[0].totalP1 - 299.5) < 0.001 && n1.totalP1 === 299.5, 'el precio y el total de la línea salen con el redondeo');
  ok(n1.totalP2 < R(`getNota(__A, ${R(venta({ pagos: [{ metodo: 'EFECTIVO_USD', monto: 300 }] })).id})`).totalP2, 'el Precio 2 baja en la misma proporción');
  falla(() => R(venta({ totalObjetivo: 290, pagos: [{ metodo: 'EFECTIVO_USD', monto: 290 }] })), 'debe autorizarlo', 'cambiar el total en más de $ 1 pide la clave de un gerente o administración');
  ctx.__TR = R('autorizarOperacion(__S,"gerente.bq","gerente1","REDONDEO")').ticket;
  const r2 = R(venta({ totalObjetivo: 290, autorizacionRedondeo: '__TR', pagos: [{ metodo: 'EFECTIVO_USD', monto: 290 }] }).replace('"__TR"', '__TR'));
  ok(r2.total === 290 && r2.redondeo === -10, 'con la autorización el total queda en lo pedido');
  const au = R(`JSON.stringify(Repo.filas('AUDITORIA').filter(function (a) { return txt_(a.ENTIDAD || a.DOCUMENTO || a.REFERENCIA) === ${J(r2.numero)} || JSON.stringify(a).indexOf(${J(r2.numero)}) >= 0; }))`);
  ok(au.indexOf('redondeo') >= 0 && au.toLowerCase().indexOf('gerente.bq') >= 0, 'el redondeo y quién lo autorizó quedan en la auditoría');
  const r3 = R(venta({ totalObjetivo: 300.75, pagos: [{ metodo: 'EFECTIVO_USD', monto: 300.75 }] }));
  ok(r3.total === 300.75 && r3.redondeo === 0.75 && r3.estado === 'PAGADA', 'también se puede redondear hacia arriba');
  falla(() => R(venta({ totalObjetivo: 100, pagos: [{ metodo: 'EFECTIVO_USD', monto: 100 }] })), 'se aleja demasiado', 'no se acepta un total muy distinto al de la nota');
  R(`guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", ${J(negAntes)})`);

  // Fotos de los artículos (en las pruebas, en memoria).
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  falla(() => R(`subirFotoItem(__V, __IT, ${J(PNG)}, 'image/png')`), 'permiso', 'solo quien edita artículos sube fotos');
  falla(() => R(`subirFotoItem(__A, __IT, 'esto no es una foto!', 'image/png')`), 'dañada', 'una foto dañada no se guarda');
  falla(() => R(`subirFotoItem(__A, __IT, ${J(PNG)}, 'application/pdf')`), 'JPG, PNG o WEBP', 'solo se aceptan imágenes');
  const g1 = R(`subirFotoItem(__A, __IT, ${J(PNG)}, 'image/png')`);
  const g2 = R(`subirFotoItem(__A, __IT, ${J(PNG)}, 'image/png')`);
  ok(g1.fotos.length === 1 && g2.fotos.length === 2 && /^\/fotos\/items\/\d+\/\d+-\d+\.png$/.test(g2.fotos[1].url), 'se suben fotos y cada una tiene su dirección');
  ok(R('refrescarInicial(__V)').fotos[R('__IT')] === 2, 'los datos iniciales dicen cuántas fotos tiene cada artículo (para el botón «Fotos»)');
  const vista = R('fotosItem(__V, __IT)');
  ok(vista.fotos.length === 2 && !vista.puedeEditar, 'el vendedor ve las fotos pero no las edita');
  falla(() => R(`borrarFotoItem(__V, ${g2.fotos[0].id})`), 'permiso', 'el vendedor no borra fotos');
  const g3 = R(`borrarFotoItem(__A, ${g2.fotos[0].id})`);
  ok(g3.fotos.length === 1 && g3.fotos[0].id === g2.fotos[1].id, 'se borra una foto y queda la otra');
  falla(() => R(`borrarFotoItem(__A, ${g2.fotos[0].id})`), 'ya no existe', 'una foto borrada no se borra dos veces');
  ok(R(`JSON.stringify(Repo.filas('AUDITORIA').filter(function (a) { return /FOTO_(SUBIDA|BORRADA)/.test(JSON.stringify(a)); }).length)`) >= 3, 'subir y borrar fotos queda en la auditoría');
}

// Banco que recibe en pago móvil y transferencia (cuentas de la empresa que reciben ese método en la zona de la tienda).
{
  const negAntes = R('config_("PERMITIR_STOCK_NEGATIVO", "NO")');
  R('guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", "SI")');
  R(`(function () { var z = zonaDeSede_('AV'), id = Repo.filas('CUENTAS_BANCO').reduce(function (m, c) { return Math.max(m, num_(c.ID)); }, 0);
    Repo.insertar('CUENTAS_BANCO', [{ ID: id + 1, BANCO: 'BANCO PRUEBA UNO', NUMERO: '01910000000000000001', TITULAR: 'RCH', MONEDA: 'BS', ACTIVA: true, ALIAS: 'PM UNO', TIPO: 'BANCO', ZONA: z, RECIBE: 'PAGO_MOVIL' },
      { ID: id + 2, BANCO: 'BANCO PRUEBA DOS', NUMERO: '01910000000000000002', TITULAR: 'RCH', MONEDA: 'BS', ACTIVA: true, ALIAS: 'PM DOS', TIPO: 'BANCO', ZONA: z, RECIBE: 'PAGO_MOVIL' }]);
    limpiarCaches_(); return true; })()`);
  const cs = R(`cuentasBanco_().filter(function (c) { return c.recibe.indexOf('PAGO_MOVIL') >= 0 && c.zona === zonaDeSede_('AV'); }).map(function (c) { return c.nombre; })`);
  ok(cs.length >= 2, 'hay dos cuentas que reciben pago móvil en la zona de la tienda');
  const pre = R(`registrarNota(__S,{sede:"AV",tipo:"PRESUPUESTO",tipoPrecio:"P2",items:[{itemId:__IT,cantidad:1,precio1:150}]})`);
  const bs = Math.round(R(`getNota(__A, ${pre.id})`).totalP2 * R('tasasVenta_().bcv') * 100) / 100 + 1;
  const vPM = cuenta => `registrarNota(__S,${J({ sede: 'AV', tipo: 'VENTA', tipoPrecio: 'P2', vuelto: 'ENTREGADO', vueltoMoneda: 'BS', items: [{ itemId: 0, cantidad: 1, precio1: 150 }],
    pagos: [{ metodo: 'PAGO_MOVIL', monto: bs, banco: 'Banesco', referencia: '123456', cuenta }] })})`.replace('"itemId":0', '"itemId":__IT');
  falla(() => R(vPM('')), 'banco que recibe', 'con varias cuentas, el pago móvil pide el banco que recibe');
  falla(() => R(vPM('OTRA CUENTA')), 'no es una cuenta que recibe', 'el banco que recibe debe ser una cuenta de la tienda');
  const v = R(vPM(cs[1]));
  const pg = R(`Repo.anuales('PAGOS').reduce(function (a, h) { return a.concat(Repo.filas(h)); }, []).filter(function (p) { return num_(p.NOTA_ID) === ${v.id}; }).map(function (p) { return txt_(p.CUENTA); })`);
  ok(pg[0] === cs[1], 'el pago queda con el banco que recibe');
  const mv = R(`movimientosCuentas_(cuentasBanco_().map(function (c) { return c.id; })).filter(function (m) { return m.documento === ${J(v.numero)}; }).map(function (m) { return m.cuentaId; })`);
  ok(mv.length === 1 && mv[0] === R(`cuentasBanco_().find(function (c) { return c.nombre === ${J(cs[1])}; }).id`), 'el cobro entra al saldo de esa cuenta en Bancos');
  R(`guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", ${J(negAntes)})`);
}

// Lote del punto de venta: total del día por tienda y cuenta (todos los terminales de esa cuenta juntos).
{
  const negAntes = R('config_("PERMITIR_STOCK_NEGATIVO", "NO")');
  R('guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", "SI")');
  const cta = R('guardarCuentaBanco(__A,{banco:"BANCO LOTE",numero:"0191 0009 99 0000000017",titular:"Repuestos Chinos AV",moneda:"BS"})');
  R(`guardarPuntoVenta(__A,{terminal:"E17-A",sede:"AV",cuentaId:${cta},comisionPct:1})`);
  R(`guardarPuntoVenta(__A,{terminal:"E17-B",sede:"AV",cuentaId:${cta},comisionPct:2})`);
  const pre = R(`registrarNota(__S,{sede:"AV",tipo:"PRESUPUESTO",tipoPrecio:"P2",items:[{itemId:__IT,cantidad:1,precio1:150}]})`);
  const bs = Math.round(R(`getNota(__A, ${pre.id})`).totalP2 * R('tasasVenta_().bcv') * 100) / 100;
  const a = Math.round(bs * 40) / 100, b = Math.round((bs - a) * 100) / 100 + 1;
  R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",vuelto:"ENTREGADO",vueltoMoneda:"BS",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"PDV",monto:${a},terminal:"E17-A"},{metodo:"PDV",monto:${b},terminal:"E17-B"}]})`);
  const hoy = R('diaISO_(new Date())');
  let ls = R('listarLotes(__A,{sede:"AV"})').filter(l => l.cuentaId === cta && l.fecha === hoy);
  ok(ls.length === 1 && ls[0].terminales.join() === 'E17-A,E17-B' && Math.abs(ls[0].monto - (a + b)) < 0.01 && ls[0].n === 2,
    'los cobros de dos terminales de la misma cuenta forman un solo lote con el total del día');
  ok(Math.abs(ls[0].esperado - (a * 0.99 + b * 0.98)) < 0.02, 'lo esperado usa la comisión de cada terminal');
  ok(ls[0].abierto === R('!!cajaAbiertaSede_("AV")') && ls[0].cerradoHoy === !ls[0].abierto, 'el lote de hoy está abierto mientras la caja de la tienda siga abierta');
  const lq = R(`liquidarLote(__A,{sede:"AV",lote:${J(ls[0].lote)},fecha:"${hoy}",liquidado:${ls[0].esperado},referencia:"e17"})`);
  ls = R('listarLotes(__A,{sede:"AV"})').filter(l => l.cuentaId === cta && l.fecha === hoy);
  ok(ls.length === 1 && ls[0].estado === 'LIQUIDADO' && Math.abs(lq.comision - (a + b - ls[0].esperado)) < 0.02, 'se liquida el total del día de una vez');
  ok(R('movimientosCuentas_([' + cta + '])').some(m => m.tipo === 'PUNTO_VENTA' && Math.abs(m.monto - ls[0].esperado) < 0.01), 'el abono entra a la cuenta del lote');
  falla(() => R(`liquidarLote(__A,{sede:"AV",terminal:"E17-B",fecha:"${hoy}",liquidado:1})`), 'ya está liquidado', 'no se liquida un terminal suelto del mismo lote');
  R(`anularLiquidacion(__A,${lq.id})`);
  ok(R('listarLotes(__A,{sede:"AV",estado:"PENDIENTE"})').some(l => l.cuentaId === cta && l.fecha === hoy), 'anulada la liquidación, el lote vuelve a pendiente');
  R(`guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", ${J(negAntes)})`);
}

// Redondeo al dólar entero siguiente (parámetro REDONDEO_ENTERO).
{
  ok(R('config_("REDONDEO_ENTERO", "")') === 'NO' && R('refrescarInicial(__V)').redondeoEntero === false, 'el redondeo al entero viene apagado');
  R('guardarParametro(__A, "REDONDEO_ENTERO", "SI")');
  ok(R('refrescarInicial(__V)').redondeoEntero === true, 'la pantalla sabe que el total se redondea');
  const p = R(`registrarNota(__S,{sede:"AV",tipo:"PRESUPUESTO",tipoPrecio:"P2",items:[{itemId:__IT,cantidad:2,precio1:75.18}]})`);
  const n = R(`getNota(__A, ${p.id})`);
  ok(n.totalP1 === 151 && Number.isInteger(n.totalP2), 'Precio 1 ($ 150,36) y Precio 2 suben al dólar entero siguiente');
  const d = R(`Repo.buscarTodos('NOTAS_DET','NOTA_ID',${p.id})`)[0];
  ok(Math.abs(Number(d.TOTAL_P1) - 151) < 0.01 && Math.abs(Number(d.PRECIO_1) - 75.5) < 0.001, 'la diferencia se reparte en el precio de los artículos');
  const q = R(`registrarNota(__S,{sede:"AV",tipo:"PRESUPUESTO",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:1,precio1:150}]})`);
  ok(R(`getNota(__A, ${q.id})`).totalP1 === 150, 'un total que ya es entero no cambia');
  R('guardarParametro(__A, "REDONDEO_ENTERO", "NO")');
}
