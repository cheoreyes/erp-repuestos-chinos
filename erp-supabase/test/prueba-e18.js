// Entrega 18: diferencial cambiario de los egresos en Bs contra la tasa implícita, tasa del pago en los retiros de caja
// y movimientos fiscales por rango de fechas.
{
  console.log('\n— Entrega 18: diferencial cambiario y fechas —');
  const implAntes = R('tasaActual_().implicita');
  R('actualizarImplicita(__A, 400)');
  const hoy = R('diaISO_(new Date())');
  const ef = () => R(`estadoFinanciero(__A,{desde:"${hoy}",hasta:"${hoy}",zona:"MARACAY"})`).resultados;
  const e0 = ef();
  ok(typeof e0.diferencialGasto === 'number' && typeof e0.diferencialIngreso === 'number', 'el estado financiero trae el diferencial cambiario');
  const cg = R('gastoCuentas_().filter(function (c) { return c.naturaleza === "OPERATIVO" && c.activa; })[0].id');

  // Gasto pagado en Bs a 500 con implícita 400: Bs 50.000 = $ 100 registrados, pero valen $ 125 → gasto por diferencial $ 25.
  R(`registrarGasto(__A,{zona:"MARACAY",cuentaGastoId:${cg},descripcion:"Prueba diferencial",moneda:"BS",monto:50000,tasa:500,pagado:true,pago:{cuentaId:__CB,tasa:500}})`);
  const e1 = ef();
  ok(Math.abs(e1.diferencialGasto - e0.diferencialGasto - 25) < 0.02, 'pagar en Bs por encima de la implícita es gasto por diferencial cambiario');
  // Un gasto en $ no tiene diferencial.
  R(`registrarGasto(__A,{zona:"MARACAY",cuentaGastoId:${cg},descripcion:"Prueba en dolares",moneda:"USD",monto:40,pagado:true,pago:{cuentaId:__GU}})`);
  const e2 = ef();
  ok(Math.abs(e2.diferencialGasto - e1.diferencialGasto) < 0.001 && Math.abs(e2.diferencialIngreso - e1.diferencialIngreso) < 0.001, 'un egreso en dólares no tiene diferencial');

  // Pago a proveedor en Bs a 300 con implícita 400: Bs 30.000 abonan $ 100 pero valen $ 75 → ahorro (ingreso) $ 25.
  const prov = R('proveedores_()')[0].nombre;
  const pg = R(`registrarPagoProveedor(__A, ${J({ zona: 'MARACAY', proveedor: prov, tipo: 'PAGO', cuentaId: 0, monto: 30000, tasa: 300, bcv: 300, referencia: 'e18' })})`.replace('"cuentaId":0', '"cuentaId":__CB'));
  const ab = R(`Repo.filas('CXP_ABONOS').filter(function (a) { return txt_(a.REFERENCIA).toUpperCase() === 'E18'; }).map(function (a) { return { dif: num_(a.DIFERENCIA), usd: num_(a.MONTO_USD) }; })`);
  ok(ab.length === 1 && ab[0].usd === 100 && Math.abs(ab[0].dif + 25) < 0.01, 'el pago al proveedor guarda el diferencial contra la implícita');
  const e3 = ef();
  ok(Math.abs(e3.diferencialIngreso - e2.diferencialIngreso - 25) < 0.02, 'pagar en Bs por debajo de la implícita es ingreso por diferencial (ahorro)');
  ok(Math.abs((e3.utilidadNeta - e2.utilidadNeta) - 25) < 0.02, 'el ahorro por diferencial suma a la utilidad neta');

  // Movimientos fiscales por rango de fechas (además de por mes).
  const rc = R('fiscalInicio(__A)')[0];
  if (rc) {
    const mes = hoy.slice(0, 7);
    const porMes = R(`fiscalMovimientos(__A, ${J(rc.clave)}, ${J(mes)}, "")`);
    const porRango = R(`fiscalMovimientos(__A, ${J(rc.clave)}, ${J({ desde: mes + '-01', hasta: hoy })}, "")`);
    ok(Array.isArray(porRango) && porRango.length >= porMes.filter(m => m.fecha <= hoy).length, 'los movimientos fiscales se filtran por desde y hasta');
    ok(R(`fiscalMovimientos(__A, ${J(rc.clave)}, ${J({ desde: '2000-01-01', hasta: '2000-01-31' })}, "")`).length === 0, 'un rango sin movimientos no trae nada');
  }
  if (implAntes) R(`actualizarImplicita(__A, ${implAntes})`);
}
