// Entrega 12 (solo versión Supabase): módulo Fiscal · libro de inventario art. 177.
{
console.log('\n— Entrega 12: libro fiscal art. 177 —');
// AV y SJ comparten un RIF; BQ tiene otro.
R(`(function(){ Repo.filas("SEDES").forEach(function(s){ var r = s.CODIGO === "AV" || s.CODIGO === "SJ" ? "J-50280036-0" : s.CODIGO === "BQ" ? "J-99999999-9" : ""; Repo.actualizar("SEDES", s._fila, { RIF: r, RAZON_SOCIAL: s.CODIGO === "BQ" ? "OTRA C.A." : "REPUESTOS CHINOS C.A." }); }); CacheService.getScriptCache().remove("SEDES"); return true; })()`);
const rifs = R('fiscalInicio(__A)');
const rc = rifs.find(x => x.clave === 'J502800360');
ok(rifs.length === 2 && rc && rc.sedes.join() === 'AV,SJ' && !rc.inicio, 'un libro por RIF: AV y SJ juntas, BQ aparte; todavía sin arranque');
falla(() => R('fiscalInicio(__V)'), 'No tienes permiso', 'el vendedor no entra a Fiscal');
const actual = R('periodoDe_(new Date())'), previo = R(`periodoSig_("${actual}", -1)`);
falla(() => R(`fiscalImportar(__A,${J({ rif: 'J502800360', mes: previo, filas: [{ codigo: 'CTAG-1', unidades: 1, bs: 1 }, { codigo: 'CTAG-1', unidades: 1, bs: 1 }] })})`), 'repetido', 'un código repetido en el archivo se rechaza');
const imp = R(`fiscalImportar(__A,${J({ rif: 'J502800360', mes: previo, archivo: 'libro.xlsx', filas: [
  { codigo: 'CTAG-1', descripcion: 'ACOPLADOR BLOQUEADOR DE RUEDA', unidades: 6, bs: 330750 },
  { codigo: 'CAMG-2', descripcion: 'ACTUADOR ELECTRONICO', unidades: 8, bs: 277040 },
  { codigo: 'VAR-12', descripcion: 'ACEITE 10W/40', unidades: 0, bs: 0 }] })})`);
ok(imp.arranque === actual && imp.codigos === 3 && imp.conExistencia === 2 && imp.bs === 607790, 'el libro del mes anterior queda como existencia inicial del mes actual');
let lib = R(`fiscalLibro(__A,"J502800360","${actual}")`);
ok(lib.totales.iniU === 14 && lib.totales.iniBs === 607790 && lib.filas.length === 2, 'el libro del mes muestra la existencia inicial importada');
ok(R(`fiscalLibro(__A,"J502800360","${actual}",true)`).filas.length === 3, 'con «todos» salen también los códigos sin movimiento (para el Excel)');
// Compra con factura en AV: pendiente por clasificar.
const par = R(`(function(){ var m = {}; Repo.filas("ITEMS").forEach(function(i){ if (String(i.ACTIVO).toUpperCase() === "NO") return; var p = String(i.PROVEEDOR); var k = String(i.CODIGO_INTERNO); m[p] = m[p] || {}; if (!m[p][k]) m[p][k] = Number(i.ID); });
  for (var p in m) { var ids = Object.keys(m[p]).map(function(k){ return m[p][k]; }); if (ids.length >= 2) return { prov: p, a: ids[0], b: ids[1] }; } })()`);
const cpF = R(`registrarCompra(__A,${J({ sede: 'AV', proveedor: par.prov, factura: 'FX-177', condicion: 'CONTADO', items: [{ itemId: par.a, cantidad: 4, costo: 10 }, { itemId: par.b, cantidad: 1, costo: 20 }] })})`);
const bandeja = R('fiscalCompras(__A,"J502800360")');
const pend = bandeja.pendientes.find(c => c.numero === cpF.numero);
ok(!!pend && !bandeja.pendientes.some(c => c.sede === 'BQ'), 'la compra con factura de AV queda por clasificar en el libro de su RIF');
const det = R(`fiscalCompra(__A,${pend.id})`);
ok(det.lineas.length === 2 && det.tasa > 0 && det.baseBsPropuesta === Math.round(det.baseUsd * det.tasa * 100) / 100, 'propone la base en Bs con la BCV del día de la factura');
falla(() => R(`fiscalRegistrarEntrada(__A,${J({ compraId: pend.id, baseBs: 1000, lineas: [{ n: 0, codigo: 'CTAG-1' }] })})`), 'Falta el código', 'cada línea necesita su código 177');
falla(() => R(`fiscalRegistrarEntrada(__A,${J({ compraId: pend.id, baseBs: 1000, lineas: [{ n: 0, codigo: 'CTAG-1' }, { n: 1, codigo: 'NO-EXISTE' }] })})`), 'no existe', 'el código debe existir en el libro');
const nuevo = R('fiscalCrearCodigo(__A,"J502800360","ctag","bomba de agua")');
ok(nuevo.codigo === 'CTAG-2', 'un código nuevo toma el siguiente número de su prefijo');
R(`fiscalRegistrarEntrada(__A,${J({ compraId: pend.id, baseBs: 12000, lineas: [{ n: 0, codigo: 'CTAG-1' }, { n: 1, codigo: 'CTAG-2' }] })})`);
lib = R(`fiscalLibro(__A,"J502800360","${actual}")`);
const f1 = lib.filas.find(x => x.codigo === 'CTAG-1'), f2 = lib.filas.find(x => x.codigo === 'CTAG-2');
ok(f1.entU === 4 && f1.entBs === 8000 && f2.entU === 1 && f2.entBs === 4000, 'la base en Bs se reparte entre las líneas según su costo en $ (40 y 20 → 8.000 y 4.000)');
ok(Math.abs(f1.costo - (330750 + 8000) / 10) < 0.001, 'costo promedio = (inicial Bs + entradas Bs) / (inicial + entradas)');
ok(lib.control.registradas >= 1 && lib.control.baseBs >= 12000, 'el control del mes suma la base en Bs registrada');
falla(() => R(`fiscalRegistrarEntrada(__A,${J({ compraId: pend.id, baseBs: 12000, lineas: [] })})`), 'ya está en el libro', 'una compra no entra dos veces');
// Otra compra del mismo artículo: el código se recuerda.
const cp2 = R(`registrarCompra(__A,${J({ sede: 'SJ', proveedor: par.prov, factura: 'FX-178', condicion: 'CONTADO', items: [{ itemId: par.a, cantidad: 1, costo: 10 }] })})`);
const id2 = R('fiscalCompras(__A,"J502800360")').pendientes.find(c => c.numero === cp2.numero).id;
const d2 = R(`fiscalCompra(__A,${id2})`);
ok(d2.lineas[0].codigo === 'CTAG-1' && d2.lineas[0].recordado, 'la compra siguiente del mismo artículo trae su código 177 recordado (también desde otra tienda del RIF)');
falla(() => R(`fiscalExcluirCompra(__A,${id2},"x")`), 'por qué', 'excluir pide motivo');
R(`fiscalExcluirCompra(__A,${id2},"No es mercancía para la venta")`);
ok(!R('fiscalCompras(__A,"J502800360")').pendientes.some(c => c.id === id2), 'la compra excluida sale de la bandeja');
// Movimientos manuales.
falla(() => R(`fiscalMovimientoManual(__A,${J({ rif: 'J502800360', tipo: 'RETIRO', codigo: 'CAMG-2', cantidad: 9, motivo: 'Retiro de prueba' })})`), 'negativa', 'un retiro no deja existencia negativa');
R(`fiscalMovimientoManual(__A,${J({ rif: 'J502800360', tipo: 'RETIRO', codigo: 'CAMG-2', cantidad: 2, motivo: 'Retiro de prueba' })})`);
const g = R(`fiscalLibro(__A,"J502800360","${actual}")`).filas.find(x => x.codigo === 'CAMG-2');
ok(g.retU === 2 && g.retBs === 69260 && g.finU === 6 && g.finBs === 207780, 'el retiro se valora al costo promedio (2 × 34.630)');
falla(() => R(`fiscalCerrarPeriodo(__A,"J502800360","${actual}")`), 'todavía no termina', 'no se cierra un mes que no ha terminado');
// Sacar la entrada del libro: la compra vuelve a quedar por clasificar.
R(`fiscalAnularEntrada(__A,${pend.id},"Base en Bs equivocada")`);
ok(R('fiscalCompras(__A,"J502800360")').pendientes.some(c => c.id === pend.id) && R(`fiscalLibro(__A,"J502800360","${actual}")`).totales.entU === 0, 'al sacar la entrada, la compra vuelve a la bandeja y el libro la descuenta');
falla(() => R(`fiscalImportar(__A,${J({ rif: 'J502800360', mes: R(`periodoSig_("${previo}", -1)`), filas: [{ codigo: 'CTAG-1', unidades: 1, bs: 1 }] })})`), 'no se puede cambiar el arranque', 'con movimientos ya no se cambia el mes de arranque');
}
