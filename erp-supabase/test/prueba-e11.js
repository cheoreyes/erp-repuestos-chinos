// Entrega 11 (solo versión Supabase): resumen de notas con montos en $ y Bs, pagos, búsqueda por cualquier campo y conciliación verificada.
{
console.log('\n— Entrega 11: resumen de notas —');
const hoy11 = R('diaISO_(new Date())');
const l11 = R(`listarNotas(__A,{sede:"AV",tipo:"VENTA",desde:"2020-01-01",hasta:"${hoy11}"})`);
const n11 = l11.find(n => n.estado === 'PAGADA' && n.pagos.length);
ok(!!n11 && n11.totalBs > 0 && n11.cobrado === Math.round((n11.total - n11.saldo) * 100) / 100 && n11.pagos[0].nombre, 'cada nota trae precio de venta en $ y Bs, lo cobrado y sus pagos con el nombre del método');
const pdv = l11.find(n => n.pagos.some(p => p.referencia || p.banco));
if (pdv) {
  const ref = pdv.pagos.find(p => p.referencia || p.banco);
  const q = ref.referencia || ref.banco;
  ok(R(`listarNotas(__A,${J({ sede: 'AV', tipo: 'VENTA', desde: '2020-01-01', hasta: hoy11, q })})`).some(n => n.id === pdv.id), 'la búsqueda encuentra la nota por la referencia o el banco del pago');
}
const m11 = n11.pagos[0].metodo;
const conM = R(`listarNotas(__A,${J({ sede: 'AV', tipo: 'VENTA', desde: '2020-01-01', hasta: hoy11, metodo: m11 })})`);
ok(conM.length > 0 && conM.every(n => n.pagos.some(p => p.metodo === m11)), 'el filtro por método de pago deja solo las notas con ese método');
ok(R(`listarNotas(__A,${J({ sede: 'AV', tipo: 'VENTA', desde: '2020-01-01', hasta: hoy11, q: n11.total.toFixed(2).replace('.', ',') })})`).some(n => n.id === n11.id), 'se busca también por monto (con coma decimal)');
falla(() => R(`marcarNotasVerificadas(__V,[${n11.id}],true)`), 'No tienes permiso', 'el vendedor no marca la conciliación');
R(`marcarNotasVerificadas(__A,[${n11.id}],true)`);
const ver = R(`listarNotas(__A,${J({ sede: 'AV', tipo: 'VENTA', desde: '2020-01-01', hasta: hoy11, verificada: 'SI' })})`);
ok(ver.some(n => n.id === n11.id && n.verificadaPor === 'ADMIN'), 'la nota queda verificada y sale en el filtro «Verificadas»');
ok(!R(`listarNotas(__A,${J({ sede: 'AV', tipo: 'VENTA', desde: '2020-01-01', hasta: hoy11, verificada: 'NO' })})`).some(n => n.id === n11.id), 'y no sale en «Sin verificar»');
R(`marcarNotasVerificadas(__A,[${n11.id}],false)`);
ok(!R(`Repo.buscar("NOTAS","ID",${n11.id})`).VERIFICADA_POR, 'se puede quitar la marca');
}
