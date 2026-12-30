// Entrega 10 (solo versión Supabase): ajuste de caja, traslado desde la caja mayor, flete, ajuste de diferencias al cobrar y delivery «Pagado».
{
console.log('\n— Entrega 10: caja y cobro —');
falla(() => R('autorizarOperacion(__S,"gerente.bq","gerente1","AJUSTE_CAJA")'), 'lo autoriza un administrador', 'el ajuste de caja solo lo autoriza un administrador');
const aj10 = R('Repo.filas("CAJA_MOV").filter(function (m) { return m.TIPO === "AJUSTE" && m.DESTINO === "FALTANTE"; })');
ok(aj10.length > 0 && aj10.every(m => Number(m.GASTO_ID) > 0 && m.MOTIVO), 'abrir con diferencia deja un ajuste de caja (faltante) con su gasto y motivo');
ok(R('gastoCuentas_().some(function (x) { return x.cuenta === "FALTANTE DE CAJA"; })'), 'el faltante va a la cuenta de gasto «Faltante de caja»');
const negAntes = R('config_("PERMITIR_STOCK_NEGATIVO", "NO")');
R('guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", "SI")');
if (!R('cajaAbiertaSede_("AV")')) R('abrirCaja(__A,{sede:"AV",conteo:{USD:{otros:500},BS:{otros:50000}}})');
const cj10 = R('cajaAbiertaSede_("AV")');
// Flete
const vf = R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:1,precio1:150}],flete:{monto:20,detalle:"flete caracas"},pagos:[{metodo:"EFECTIVO_USD",monto:170}]})`);
const nf = R(`Repo.buscar("NOTAS","ID",${vf.id})`);
ok(Number(nf.TOTAL_USD) === 150 && Number(nf.FLETE_USD) === 20 && nf.ESTADO === 'PAGADA' && vf.flete === 20, 'el flete se cobra con la nota pero no suma a la venta');
ok(R(`reporteVentas(__A,{sede:"AV",desde:"2020-01-01",hasta:"2099-12-31"})`).totales.fletes >= 20, 'el reporte de ventas muestra los fletes cobrados');
falla(() => R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:1,precio1:150}],flete:{monto:20},pagos:[{metodo:"EFECTIVO_USD",monto:160}]})`), 'Falta cobrar', 'el flete se cobra completo');
// Ajuste de diferencia al cobrar
const va = R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",ajustar:true,items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:149.5}]})`);
const na = R(`Repo.buscar("NOTAS","ID",${va.id})`);
ok(na.ESTADO === 'PAGADA' && Number(na.TOTAL_USD) === 149.5 && na.AJUSTE_TIPO === 'DIFERENCIA' && Number(na.SALDO_USD) === 0, 'una diferencia de hasta $ 1 se ajusta sin autorización y la nota queda pagada');
falla(() => R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",ajustar:true,items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:140}]})`), 'debe autorizarlo', 'una diferencia mayor pide la clave de un gerente o administración');
ctx.__TA = R('autorizarOperacion(__S,"gerente.bq","gerente1","AJUSTE_COBRO")').ticket;
const vb = R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",ajustar:true,autorizacionAjuste:__TA,items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:140}]})`);
const nb = R(`Repo.buscar("NOTAS","ID",${vb.id})`);
ok(Number(nb.TOTAL_USD) === 140 && nb.AUTORIZO_AJUSTE === 'GERENTE.BQ', 'con la clave se ajusta y queda quién lo autorizó');
const vc = R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",ajustar:true,items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:151}]})`);
const nc = R(`Repo.buscar("NOTAS","ID",${vc.id})`);
ok(Number(nc.TOTAL_USD) === 151 && Number(nc.VUELTO_USD || 0) === 0, 'si sobra, ajustar cierra la nota con lo pagado (sin vuelto)');
// Delivery al cobrar: solo acumular o pagado con efectivo de la caja
const cta10 = R('cuentasBanco_().filter(function (k) { return k.activa; })[0]');
const vd = R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:1,precio1:150}],delivery:{paga:"TIENDA",monto:3,origen:"CUENTA",cuentaId:${cta10.id},moneda:"USD"},pagos:[{metodo:"EFECTIVO_USD",monto:150}]})`);
ok(R(`Repo.buscar("NOTAS","ID",${vd.id})`).DELIVERY_ORIGEN === 'CAJA', 'al cobrar, el delivery pagado sale del efectivo de la caja');
// Traslado desde la caja mayor
const cm10 = R('cuentasBanco_().filter(function (k) { return k.activa && k.tipo === "EFECTIVO" && k.moneda === "USD" && (!k.zona || k.zona === "MARACAY"); })[0]');
if (cm10) {
  falla(() => R(`registrarIngresoCaja(__S,{sede:"AV",cuentaId:${cm10.id},moneda:"USD",monto:50,billetes:{"10":5}})`), 'gerente o administración', 'traer efectivo de la caja mayor pide autorización');
  const antes = R(`estadoCaja_(cajaAbiertaSede_("AV")).esperado.USD`);
  ctx.__TT = R('autorizarOperacion(__S,"gerente.bq","gerente1","TRASLADO_CAJA")').ticket;
  const tr = R(`registrarIngresoCaja(__S,{sede:"AV",cuentaId:${cm10.id},moneda:"USD",monto:50,billetes:{"10":5},autorizacion:__TT})`);
  const e10 = R(`estadoCaja_(cajaAbiertaSede_("AV"))`);
  ok(Math.abs(e10.esperado.USD - antes - 50) < 0.01 && e10.ingresos.USD >= 50, 'el traslado suma al efectivo esperado de la caja');
  const mv = R(`Repo.buscar("CAJA_MOV","ID",${tr.id})`);
  ok(mv.TIPO === 'INGRESO' && mv.DESTINO === 'CAJA_MAYOR' && mv.AUTORIZO === 'GERENTE.BQ', 'queda como ingreso desde la caja mayor con quien lo autorizó');
  R(`anularEgreso(__S,${tr.id})`);
  ok(Math.abs(R(`estadoCaja_(cajaAbiertaSede_("AV")).esperado.USD`) - antes) < 0.01, 'anular el traslado devuelve la caja a como estaba');
} else console.log('  (sin caja mayor en $ de Maracay: se omite el traslado)');
ok(!!cj10, 'la caja de AV sigue abierta');
R(`guardarParametro(__A, "PERMITIR_STOCK_NEGATIVO", ${J(negAntes)})`);
}
