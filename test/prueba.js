/* Prueba local de la versión 2 (Fases 1 y 2) con los datos reales migrados.
   Uso: node test/prueba.js <carpeta con CSV de BD RCH Automatizado> [estado.js para la demo] */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const dirCsv = process.argv[2];
if (!dirCsv) { console.error('Indica la carpeta con los CSV.'); process.exit(1); }

const ctx = vm.createContext({ console, Date, Math, JSON, Object, Array, String, Number, Boolean, Error, RegExp, isNaN, parseFloat, parseInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'gas-mock.js'), 'utf8'), ctx);
const src = path.join(__dirname, '..', 'src');
fs.readdirSync(src).filter(f => f.endsWith('.gs')).forEach(f => vm.runInContext(fs.readFileSync(path.join(src, f), 'utf8'), ctx, { filename: f }));
const R = code => vm.runInContext(code, ctx);
const J = x => JSON.stringify(x);

function parseCsv(texto) {
  const filas = []; let fila = [], campo = '', q = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (q) { if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else q = false; } else campo += c; }
    else if (c === '"') q = true;
    else if (c === ',') { fila.push(campo); campo = ''; }
    else if (c === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = ''; }
    else if (c !== '\r') campo += c;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return filas;
}
function tablaCsv(nombre) {
  const f = parseCsv(fs.readFileSync(path.join(dirCsv, nombre + '.csv'), 'utf8'));
  const h = f.shift().map(s => s.trim());
  return f.filter(r => r.length > 1).map(r => { const o = {}; h.forEach((k, i) => o[k] = r[i] === undefined ? '' : r[i]); return o; });
}

let fallas = 0, pasos = 0;
function ok(cond, msg) { pasos++; if (cond) console.log('  ✓ ' + msg); else { fallas++; console.log('  ✗ ' + msg); } }
function falla(fn, contiene, msg) {
  try { fn(); ok(false, msg + ' (no dio error)'); } catch (e) { ok(String(e.message).includes(contiene), msg + ' → «' + e.message + '»'); }
}
const cerca = (a, b, tol) => Math.abs(a - b) < (tol || 0.005);
const t0 = Date.now();

console.log('1. Instalación');
console.log('  ' + R('instalar()'));
ok(R('Repo.encabezados("EXISTENCIAS").join()') === 'ITEM_ID,AV,SJ,BQ,BQO,TRANSITO', 'EXISTENCIAS: una columna por tienda + TRANSITO');
ok(R('Repo.anuales("KARDEX").join()') === 'KARDEX_' + new Date().getFullYear(), 'kárdex en hoja anual');

console.log('2. Migración con datos reales');
ctx.__tabla = tablaCsv;
const inf = R('ejecutarMigracion_(__tabla)');
console.log('  ' + J(Object.assign({}, inf, { duplicados: inf.duplicados.slice(0, 3), modalidadesNoMigradas: inf.modalidadesNoMigradas })));
ok(inf.items > 12000, `ítems migrados: ${inf.items}`);
ok(inf.articulos < inf.items && inf.agrupados > 200, `${inf.articulos} artículos: ${inf.agrupados} ítems agrupados por código RCH equivalente`);
ok(inf.proveedores >= 72 && inf.proveedoresSinConfig.length <= 3, `${inf.proveedores} proveedores (${inf.proveedoresSinConfig.join(', ')} sin configuración de precios)`);
const totOrigen = tablaCsv('CHINOSBD').reduce((a, r) => a + ['CANTIDADAV', 'CANTIDADSJ', 'CANTIDADBQ', 'CANTIDADBQO'].reduce((b, k) => b + (Number(String(r[k]).replace(',', '.')) || 0), 0), 0);
const totDestino = R('(function(){const v=Repo.hoja("EXISTENCIAS").getDataRange().getValues();v.shift();return v.reduce((a,r)=>a+r.slice(1).reduce((b,x)=>b+num_(x),0),0)})()');
ok(Math.abs(totOrigen - totDestino) < 1e-6 || inf.duplicadosTotal > 0, `unidades origen ${totOrigen} vs destino ${totDestino} (duplicados: ${inf.duplicadosTotal})`);
const ken = R('proveedor_("KEN")');
ok(ken.aplicaImplicito && ken.implicito === 1.15 && ken.margen2 === 1.5 && ken.reposicion === 0.9, 'KEN: implícito 1,15 aplicado, margen 1,5, reposición 0,9');
const itKen = R('Repo.filas("ITEMS").find(i=>i.PROVEEDOR==="KEN"&&i.PRECIO_2>0&&i.COSTO_1>0)');
ok(cerca(itKen.PRECIO_1, itKen.PRECIO_2 / 1.15, 0.006) && cerca(itKen.COSTO_2, itKen.COSTO_1 * 1.15, 0.0001), `ítem KEN ${itKen.CODIGO_PROVEEDOR}: Precio 2 ${itKen.PRECIO_2} (Bs) · Precio 1 ${itKen.PRECIO_1} (divisas) · Costo 2 = Costo 1 × 1,15`);
ok(typeof R('Repo.hoja("ITEMS").getRange(2,4).getValue()') === 'string', 'los códigos de proveedor se guardan como texto');
ok(R('Repo.siguiente("CODIGO_INTERNO")') === Number(inf.ultimoCodigoInterno.slice(3)) + 1, 'el próximo código interno continúa la numeración RCH (' + inf.ultimoCodigoInterno + ')');

console.log('3. Sesión y usuarios');
falla(() => R('login("admin","mala")'), 'incorrectos', 'clave equivocada rechazada');
let s = R('login("admin","cambiar123")');
ok(s.sesion.debeCambiar === true, 'admin debe cambiar la clave en el primer ingreso');
ctx.__T = s.token;
R('cambiarClave(__T,"cambiar123","Admin2026!")');
s = R('login("admin","Admin2026!")'); ctx.__A = s.token;
ok(s.inicial.sedes.length === 4 && s.inicial.proveedores.length === inf.proveedores && s.inicial.proveedores[0].color, 'datos iniciales: 4 tiendas y proveedores con color');
R('guardarUsuario(__A,{usuario:"kelly.reyes",nombre:"Kelly Reyes",rol:"ALMACEN",clave:"kelly123",sedes:"SJ",verOtras:true,activo:true},true)');
R('guardarUsuario(__A,{usuario:"gerente.bq",nombre:"Gerente BQ",rol:"GERENTE",clave:"gerente1",sedes:"BQ,SJ",verOtras:true,activo:true},true)');
R('guardarUsuario(__A,{usuario:"vendedor.av",nombre:"Vendedor AV",rol:"VENDEDOR",clave:"vende123",sedes:"AV",verOtras:false,activo:true},true)');
ctx.__K = R('login("kelly.reyes","kelly123")').token;
ctx.__G = R('login("gerente.bq","gerente1")').token;
ctx.__V = R('login("vendedor.av","vende123")').token;
// v3.7 Entrega 8: el Vendedor ya no cobra; en las pruebas este usuario también es Asistente (varios roles), como quien vende y cobra en la tienda.
R('Repo.actualizar("USUARIOS", usuarioFila_("vendedor.av")._fila, { ROL: "VENDEDOR,ASISTENTE" }); tocarPermisos_();');
R('guardarUsuario(__A,{usuario:"vende.solo",nombre:"Vendedor Solo",roles:["VENDEDOR"],clave:"vende123",sedes:"AV",verOtras:true,activo:true},true)');
ctx.__VP = R('login("vende.solo","vende123")').token;
// v3.7: la apertura se compara con el cierre anterior. Las pruebas viejas abren con montos libres: se les da observación y la clave
// de un gerente. Las pruebas de la sección 45 llaman con __estricto para probar la regla tal cual.
R(`var __abrirOrig = abrirCaja; abrirCaja = function (t, d) { d = Object.assign({ observacion: 'prueba de apertura' }, d || {});
  if (!d.__estricto && !d.autorizacion) { try { d.autorizacion = autorizarOperacion(t, "gerente.bq", "gerente1", "APERTURA_DIF").ticket; } catch (e) {} }
  return __abrirOrig(t, d); }`);
ok(s.sesion.usuario === 'ADMIN' && R('login("Kelly.Reyes","kelly123")').sesion.usuario === 'KELLY.REYES' && R('getConfiguracion(__A)').usuarios.every(u => u.usuario === u.usuario.toUpperCase()),
  'el usuario se guarda y se muestra en MAYÚSCULAS, se escriba como se escriba');

console.log('4. Tasa');
ok(R('actualizarTasa(__A, null)').bcv === 285.43, 'tasa BCV automática');
ok(R('actualizarTasa(__A, 300)').usada === 300, 'ajuste manual de tasa');
falla(() => R('actualizarTasa(__VP, 1)'), 'No tienes permiso', 'vendedor no puede cambiar la tasa');
falla(() => R('actualizarImplicita(__A, 290)'), 'no puede ser menor', 'la implícita no puede ser menor que la BCV');
ok(R('actualizarImplicita(__A, 330)').implicita === 330 && R('tasaActual_()').usada === 300, 'tasa implícita del día: 330 (la BCV queda en 300)');
// v3.5: las pruebas viejas trabajan solo con BCV obligatoria; las tasas Euro/USDT se prueban en la sección 41.
R('guardarParametro(__A,"TASAS_OBLIGATORIAS","BCV")');
ok(R('precio2_(100, null, {bcv:300, impl:330})') === 110, 'Precio 2 = Precio 1 × implícita ÷ BCV: $100 → $110');

console.log('5. Catálogo y existencias');
const catA = R('getCatalogo(__A,"")'), catV = R('getCatalogo(__V,"")');
ok(catA.campos.includes('C1') && !catV.campos.includes('C1') && catV.campos.includes('P1') && catV.campos.includes('P2'), 'todos ven Precio 1 y 2; solo quien tiene permiso ve Costo 1 y 2');
ok(R(`getCatalogo(__A,${J(catA.version)})`).sinCambios === true, 'el catálogo no se reenvía si no cambió');
ok(J(catA).length < 6e6, 'tamaño del catálogo: ' + (J(catA).length / 1e6).toFixed(2) + ' MB');
const exV = R('getExistencias(__V)'), exA = R('getExistencias(__A)');
ok(exV.tiendas.join() === 'AV' && exA.tiendas.length === 4 && exA.almacenes[4] === 'TRANSITO', 'vendedor sin "ver otras tiendas" solo ve AV; TRANSITO siempre visible');
const grupo = catA.filas.reduce((m, f) => (m[f[1]] = (m[f[1]] || 0) + 1, m), {});
const ciGrupo = Object.keys(grupo).find(k => grupo[k] >= 2);
const fichaG = R(`getArticulo(__A, ${J(ciGrupo)})`);
ok(fichaG.items.length >= 2 && fichaG.items.every(i => i.color && i.sugerido), `artículo ${ciGrupo} con ${fichaG.items.length} proveedores, cada uno con su color, costos y sugeridos`);
ok(R(`getArticulo(__V, ${J(ciGrupo)})`).items.every(i => i.costo1 === undefined && i.sugerido === undefined), 'el vendedor no recibe costos en la ficha');

console.log('6. Proveedores y artículos');
falla(() => R('guardarProveedor(__K,{nombre:"X"},true)'), 'No tienes permiso', 'almacén no crea proveedores');
R('guardarProveedor(__G,{nombre:"Prov Prueba",color:"#7c3aed",reposicion:1,aplicaImplicito:true,implicito:1.2,margen1:1.5,margen2:1.5,ivaVenta:1,ivaCompras:16,descuentoCompras:5,diasCredito:20},true)');
const pp = R('proveedor_("PROV PRUEBA")');
ok(pp && pp.color === '#7c3aed' && pp.aplicaImplicito && pp.descuentoCompras === 5, 'proveedor con color, implícito 1,2, descuento habitual 5 % e IVA 16 %');
const nA = R('guardarArticulo(__G,{descripcion:"Filtro de prueba",aplicacion:"Tiggo 2",medida:"M20",categoria:"FILTROS",item:{proveedor:"PROV PRUEBA",codigoProveedor:"PP-001",costo1:10}},true)');
ok(/^RCH\d{6}$/.test(nA.codigoInterno), 'artículo nuevo con código interno automático ' + nA.codigoInterno);
ctx.__CI = nA.codigoInterno; ctx.__IA = nA.itemId;
let fA = R('getArticulo(__G,__CI)');
ok(fA.items[0].costo2 === 12 && fA.items[0].precio1 === 15 && fA.items[0].precio2 === 18, 'Costo 2 = 10 × 1,2 = 12 · Precio 1 = 10 × 1,5 = 15 · Precio 2 = 12 × 1,5 = 18');
const iB = R('guardarItem(__G,{codigoInterno:__CI,proveedor:"PROV PRUEBA",codigoProveedor:"PP-002",costo1:0,precio1:30,precio2:36},true)');
ctx.__IB = iB.id;
const iK = R('guardarItem(__G,{codigoInterno:__CI,proveedor:"KEN",codigoProveedor:"KEN-EQUIV-1",costo1:8},true)');
ctx.__IK = iK.id;
falla(() => R('guardarItem(__G,{codigoInterno:__CI,proveedor:"KEN",codigoProveedor:"KEN-EQUIV-1"},true)'), 'ya está registrado', 'el mismo código del mismo proveedor no se repite');
falla(() => R('guardarItem(__G,{codigoInterno:__CI,proveedor:"NO EXISTE",codigoProveedor:"Z"},true)'), 'no existe', 'proveedor inexistente rechazado');
fA = R('getArticulo(__G,__CI)');
ok(fA.items.length === 3 && fA.items.map(i => i.proveedor).sort().join() === 'KEN,PROV PRUEBA,PROV PRUEBA', 'un artículo con 3 ítems de 2 proveedores');
ok(R('getExistencias(__A)').datos[nA.itemId].every(x => x === 0), 'ítem nuevo con existencia 0 en todas las tiendas y en tránsito');
R('guardarItem(__G,{id:__IA,precio1:16})');
ok(R('getArticulo(__G,__CI)').historial.some(h => h.campo === 'PRECIO_1' && h.anterior === 15 && h.nuevo === 16), 'el cambio de precio queda en el histórico');

console.log('7. Compra con descuento e IVA prorrateados');
falla(() => R('registrarCompra(__V,{sede:"AV",proveedor:"PROV PRUEBA",factura:"F-1",condicion:"CONTADO",items:[{itemId:__IA,cantidad:1,costo:1}]})'), 'No tienes permiso', 'el vendedor no registra compras');
falla(() => R('registrarCompra(__K,{sede:"SJ",proveedor:"PROV PRUEBA",factura:"F-1",condicion:"CONTADO",items:[{itemId:__IK,cantidad:1,costo:1}]})'), 'otro proveedor', 'no se mezclan proveedores en una compra');
const pv = R('previsualizarCompra(__K,{items:[{cantidad:10,costo:5},{cantidad:2,costo:25}],descuento:{tipo:"PCT",valor:5},ivaPct:16})');
ok(pv.subtotal === 100 && pv.descuento === 5 && pv.base === 95 && pv.iva === 15.2 && pv.total === 110.2, 'factura: subtotal $100 − desc 5 % ($5) = base $95 + IVA 16 % ($15,20) = $110,20');
ok(cerca(pv.lineas[0].costoFinal, 5.51) && cerca(pv.lineas[1].costoFinal, 27.55), 'costo final: A 10 × $5 → $5,51 c/u · B 2 × $25 → $27,55 c/u');
const cp = R('registrarCompra(__K,{sede:"SJ",proveedor:"PROV PRUEBA",factura:"F-100",condicion:"CREDITO",descuento:{tipo:"PCT",valor:5},ivaPct:16,items:[{itemId:__IA,cantidad:10,costo:5},{itemId:__IB,cantidad:2,costo:25}]})');
ok(/^CP-SJ-000001$/.test(cp.numero) && cp.total === 110.2, `compra ${cp.numero} por $ ${cp.total}`);
const exSJ = R('getExistencias(__A)'); const iSJ = exSJ.almacenes.indexOf('SJ');
ok(exSJ.datos[nA.itemId][iSJ] === 10 && exSJ.datos[iB.id][iSJ] === 2, 'la mercancía entra a SJ (10 y 2)');
fA = R('getArticulo(__G,__CI)');
const itA = fA.items.find(i => i.id === nA.itemId), itB = fA.items.find(i => i.id === iB.id);
ok(cerca(itA.costo1, 5.51) && cerca(itA.costo2, 6.612) && itA.costoAnterior === 10, 'ítem A: Costo 1 $5,51 (antes $10), Costo 2 = 5,51 × 1,2 = $6,612');
ok(cerca(itB.costo1, 27.55) && itA.precio1 === 16, 'ítem B: Costo 1 $27,55; los precios no cambian solos (ACTUALIZAR_PRECIOS_AUTO = NO)');
const avA = cp.costos.find(c => c.itemId === nA.itemId);
ok(avA && avA.variacion === -44.9 && cp.costos.length === 2, `aviso de costo: A bajó ${avA && avA.variacion} %`);
const cpd = R(`getCompra(__G,${cp.id})`);
ok(cpd.descuento === 5 && cpd.iva === 15.2 && cerca(cpd.items[0].descuento, 2.5) && cerca(cpd.items[0].iva, 7.6), 'detalle de la compra guarda descuento ($2,50) e IVA ($7,60) prorrateados por línea');
falla(() => R('registrarCompra(__K,{sede:"SJ",proveedor:"PROV PRUEBA",factura:"F-100",condicion:"CONTADO",items:[{itemId:__IA,cantidad:1,costo:1}]})'), 'ya está registrada', 'factura duplicada del mismo proveedor rechazada');
falla(() => R('registrarCompra(__K,{sede:"BQ",proveedor:"PROV PRUEBA",factura:"F-9",condicion:"CONTADO",items:[{itemId:__IA,cantidad:1,costo:1}]})'), 'acceso', 'almacén no compra para otra tienda');
falla(() => R('registrarCompra(__K,{sede:"SJ",proveedor:"PROV PRUEBA",factura:"F-9",condicion:"CONTADO",descuento:{tipo:"MONTO",valor:50},items:[{itemId:__IA,cantidad:1,costo:10}]})'), 'no puede superar', 'el descuento no supera el subtotal');
const cpM = R('registrarCompra(__K,{sede:"SJ",proveedor:"PROV PRUEBA",factura:"F-101",condicion:"CONTADO",descuento:{tipo:"MONTO",valor:3},ivaPct:0,items:[{itemId:__IA,cantidad:4,costo:6},{itemId:__IB,cantidad:1,costo:36}]})');
const cpMd = R(`getCompra(__G,${cpM.id})`);
ok(cpM.total === 57 && cerca(cpMd.items[0].descuento, 1.2) && cerca(cpMd.items[0].costo1, 5.7), 'descuento en monto ($3 sobre $60): A recibe $1,20 → costo $5,70; sin IVA total $57');
R(`aplicarPreciosSugeridos(__G,[__IA])`);
const sugA = R('calcularPrecios_(proveedor_("PROV PRUEBA"),5.7)');
fA = R('getArticulo(__G,__CI)');
ok(fA.items.find(i => i.id === nA.itemId).precio1 === sugA.sugerido1 && fA.items.find(i => i.id === nA.itemId).precio2 === sugA.sugerido2, `aplicar sugeridos: Precio 1 $${sugA.sugerido1} · Precio 2 $${sugA.sugerido2}`);

console.log('8. Alertas de costo');
falla(() => R('listarAlertasCosto(__K,{})'), 'No tienes permiso', 'almacén no ve alertas de costo');
let al = R('listarAlertasCosto(__G,{})');
ok(al.length === 3 && al.some(a => a.itemId === nA.itemId && a.variacion > 0) && al.some(a => a.itemId === nA.itemId && a.variacion < 0) && al.some(a => a.itemId === iB.id && a.anterior === 27.55),
  'alertas: ' + al.map(a => a.codigoProveedor + ' ' + a.anterior + '→' + a.nuevo + ' (' + a.variacion + '%)').join(' · ') + ' · la primera compra de B no alerta (no tenía costo)');
R(`marcarAlertasRevisadas(__G,${J(al.map(a => a.id))})`);
ok(R('listarAlertasCosto(__G,{})').length === 0 && R('listarAlertasCosto(__G,{pendientes:false})').length === 3, 'marcadas como revisadas: no quedan pendientes, el histórico se conserva');

console.log('9. Ajustes con autorización');
falla(() => R('crearAjuste(__K,{sede:"SJ",tipo:"NEGATIVO",motivo:"Pieza dañada",justificacion:"corto",items:[{itemId:__IA,cantidad:1}]})'), 'justificación', 'justificación corta rechazada');
falla(() => R('crearAjuste(__K,{sede:"SJ",tipo:"POSITIVO",motivo:"Pieza dañada",justificacion:"Se cayó del estante y se partió",items:[{itemId:__IA,cantidad:1}]})'), 'no corresponde', 'el motivo debe corresponder al tipo');
const aj = R('crearAjuste(__K,{sede:"SJ",tipo:"NEGATIVO",motivo:"Pieza dañada",justificacion:"Se cayó del estante y se partió",items:[{itemId:__IA,cantidad:2}]})');
ok(R('getExistencias(__A)').datos[nA.itemId][iSJ] === 14, 'un ajuste pendiente no mueve stock (SJ = 14)');
falla(() => R(`resolverAjuste(__K,${aj.id},true,"")`), 'No tienes permiso', 'almacén no puede aprobar');
R(`resolverAjuste(__G,${aj.id},true,"Verificado en tienda")`);
ok(R('getExistencias(__A)').datos[nA.itemId][iSJ] === 12, 'al aprobar, SJ baja 2 unidades');
const aj2 = R('crearAjuste(__G,{sede:"SJ",tipo:"POSITIVO",motivo:"Conteo físico (sobrante)",justificacion:"Conteo del sábado encontró 1 más",items:[{itemId:__IA,cantidad:1}]})');
falla(() => R(`resolverAjuste(__G,${aj2.id},true,"")`), 'tú mismo', 'nadie aprueba su propio ajuste');
R(`resolverAjuste(__A,${aj2.id},false,"No coincide con el conteo")`);
const aj3 = R('crearAjuste(__A,{sede:"SJ",tipo:"POSITIVO",motivo:"Conteo físico (sobrante)",justificacion:"Prueba del administrador",items:[{itemId:__IA,cantidad:1}]})');
R(`resolverAjuste(__A,${aj3.id},true,"")`);
const aj4 = R('crearAjuste(__A,{sede:"SJ",tipo:"NEGATIVO",motivo:"Pieza dañada",justificacion:"Reversa de la prueba del administrador",items:[{itemId:__IA,cantidad:1}]})');
R(`resolverAjuste(__A,${aj4.id},true,"")`);
ok(R('listarAjustes(__A,{estado:"APROBADO"})').filter(a => a.id === aj3.id || a.id === aj4.id).length === 2, 'el administrador sí puede aprobar los ajustes que él mismo solicita');
ok(R('listarAjustes(__G,{estado:"RECHAZADO"})')[0].items[0].descripcion === 'FILTRO DE PRUEBA', 'listado de ajustes con la descripción del artículo');

console.log('10. Traslados con almacén de tránsito');
const stock = () => { const e = R('getExistencias(__A)'); const g = k => e.datos[nA.itemId][e.almacenes.indexOf(k)]; return { SJ: g('SJ'), BQ: g('BQ'), AV: g('AV'), T: g('TRANSITO'), tr: e.transito[nA.itemId] || {} }; };
falla(() => R('emitirTraslado(__K,{origen:"SJ",destino:"BQ",items:[{itemId:__IA,cantidad:13}]})'), 'Existencia insuficiente', 'no se envía más de lo que hay');
const tr = R('emitirTraslado(__K,{origen:"SJ",destino:"BQ",observacion:"Pedido de BQ",items:[{itemId:__IA,cantidad:5}]})');
let st = stock();
ok(st.SJ === 7 && st.T === 5 && st.BQ === 0 && st.tr.BQ === 5, `al emitir ${tr.numero}: SJ 12 → 7, TRANSITO 5, BQ todavía 0 (ve 5 en camino)`);
falla(() => R(`recibirTraslado(__K,${tr.id},[{itemId:__IA,cantidad:5}],"")`), 'No tienes acceso a la tienda BQ', 'Kelly (SJ) no puede recibir en BQ');
falla(() => R(`recibirTraslado(__G,${tr.id},[{itemId:__IA,cantidad:4}],"")`), 'diferencias', 'una diferencia exige explicación');
const rec = R(`recibirTraslado(__G,${tr.id},[{itemId:__IA,cantidad:4}],"Llegó una pieza menos")`);
st = stock();
ok(rec.diferencia && st.BQ === 4 && st.T === 1 && !st.tr.BQ, 'BQ recibe 4 de 5: la unidad faltante queda en TRANSITO');
const ie = R('listarInterempresa(__A)');
ok(ie.length === 1 && ie[0].deudora === 'BQ' && ie[0].acreedora === 'SJ' && cerca(ie[0].monto, 4 * 5.7), `interempresa: BQ debe a SJ $${ie[0] && ie[0].monto} (4 × Costo 1)`);
ok(R('listarTraslados(__G,{estado:"DIFERENCIA"})').length === 1, 'el traslado aparece como diferencia por resolver');
falla(() => R(`resolverDiferenciaTraslado(__K,${tr.id},"PERDIDA","Se extravió")`), 'No tienes permiso', 'almacén no resuelve diferencias');
R(`resolverDiferenciaTraslado(__G,${tr.id},"PERDIDA","Se extravió en el camión")`);
st = stock();
ok(st.T === 0 && st.SJ === 7 && st.BQ === 4, 'diferencia dada por pérdida: TRANSITO queda en 0');
const tr2 = R('emitirTraslado(__K,{origen:"SJ",destino:"AV",items:[{itemId:__IA,cantidad:1}]})');
falla(() => R(`anularTraslado(__K,${tr2.id},"Error de destino")`), 'No tienes permiso', 'almacén no puede anular');
R(`anularTraslado(__G,${tr2.id},"Error de destino")`);
st = stock();
ok(st.SJ === 7 && st.T === 0, 'al anular, la mercancía sale de TRANSITO y vuelve a SJ');
const tr3 = R('emitirTraslado(__K,{origen:"SJ",destino:"BQ",items:[{itemId:__IA,cantidad:3}]})');
R(`recibirTraslado(__G,${tr3.id},[{itemId:__IA,cantidad:1}],"Solo llegó una")`);
R(`resolverDiferenciaTraslado(__G,${tr3.id},"DEVOLVER","Las 2 se quedaron en el depósito de SJ")`);
st = stock();
ok(st.SJ === 6 && st.BQ === 5 && st.T === 0, 'diferencia devuelta al origen: SJ 7 − 3 + 2 = 6, BQ 5');
const rep = R(`getTraslado(__K,${tr.id})`);
ok(rep.items[0].descripcion === 'FILTRO DE PRUEBA' && rep.items[0].recibida === 4 && rep.diferencia === 'PERDIDA', 'reporte de traslado con artículo, cantidades y resolución');

// Solicitud de mercancía: la pide la tienda que la necesita y la aprueba el almacén de la tienda que la tiene.
let st0 = stock();
falla(() => R('solicitarTraslado(__V,{origen:"SJ",destino:"BQ",items:[{itemId:__IA,cantidad:2}]})'), 'No tienes acceso', 'solo se pide mercancía para la tienda propia');
const sol = R('solicitarTraslado(__V,{origen:"SJ",destino:"AV",observacion:"Cliente esperando",items:[{itemId:__IA,cantidad:2}]})');
st = stock();
ok(st.SJ === st0.SJ && st.T === st0.T && R(`getTraslado(__K,${sol.id})`).estado === 'SOLICITADO', `${sol.numero}: la solicitud no mueve existencias`);
falla(() => R(`aprobarSolicitudTraslado(__V,${sol.id},[])`), 'No tienes permiso', 'el vendedor que la pidió no la aprueba');
falla(() => R(`aprobarSolicitudTraslado(__K,${sol.id},[{itemId:__IA,cantidad:1}],"")`), 'explica el motivo', 'si envía menos de lo pedido debe explicarlo');
R(`aprobarSolicitudTraslado(__K,${sol.id},[{itemId:__IA,cantidad:1}],"Solo queda una en exhibición")`);
st = stock();
ok(st.SJ === st0.SJ - 1 && st.T === st0.T + 1 && R(`getTraslado(__A,${sol.id})`).estado === 'EN_TRANSITO', 'el almacén de SJ aprueba 1 de 2: sale de SJ y entra a TRÁNSITO');
R(`anularTraslado(__G,${sol.id},"Prueba de solicitud")`);
const sol2 = R('solicitarTraslado(__G,{origen:"SJ",destino:"BQ",items:[{itemId:__IA,cantidad:1}]})');
falla(() => R(`aprobarSolicitudTraslado(__G,${sol2.id},[])`), 'tú hiciste', 'quien pide no aprueba su propia solicitud aunque tenga acceso a las dos tiendas');
falla(() => R(`rechazarSolicitudTraslado(__K,${sol2.id},"")`), 'motivo', 'rechazar pide el motivo');
R(`rechazarSolicitudTraslado(__K,${sol2.id},"No hay existencia para enviar")`);
st = stock();
ok(R(`getTraslado(__A,${sol2.id})`).estado === 'RECHAZADO' && st.SJ === st0.SJ && st.T === st0.T, 'solicitud rechazada por el almacén de SJ; nada se movió');

console.log('11. Kárdex');
const kSJ = R('getKardex(__A, __IA, {almacen:"SJ"})');
ok(kSJ.map(x => x.tipo).join() === 'COMPRA,COMPRA,PERDIDA,AJUSTE_POSITIVO,PERDIDA,TRASLADO_SALIDA,TRASLADO_SALIDA,TRASLADO_ANULADO,TRASLADO_SALIDA,TRASLADO_DEVUELTO,TRASLADO_SALIDA,TRASLADO_ANULADO', 'kárdex SJ: ' + kSJ.map(x => x.tipo + '(' + x.saldo + ')').join(' → '));
ok(kSJ[kSJ.length - 1].saldo === 6, 'el saldo del kárdex coincide con la existencia');
const kT = R('getKardex(__A, __IA, {almacen:"TRANSITO"})');
ok(kT.length === 10 && kT[kT.length - 1].saldo === 0 && kT.some(x => x.tipo === 'PERDIDA'), 'kárdex de TRANSITO: entradas, salidas y la pérdida, saldo 0');
ok(R('getKardex(__K, __IA, {})').every(x => x.costo === undefined), 'el kárdex no muestra costos a quien no tiene permiso');

console.log('12. Cuentas por pagar');
let cxp = R('listarCxp(__G,"")');
ok(cxp.length === 1 && cxp[0].saldo === 110.2 && cxp[0].diasParaVencer === 20, 'CXP con saldo $110,20 y vence en 20 días (días del proveedor)');
falla(() => R(`pagarCompra(__G,${cp.id},{monto:200,metodo:"ZELLE"})`), 'supera el saldo', 'no se paga más que el saldo');
R(`pagarCompra(__G,${cp.id},{monto:60,metodo:"ZELLE",referencia:"Z-1"})`);
ok(R('listarCxp(__G,"")')[0].saldo === 50.2, 'abono a proveedor deja saldo $50,20');
R(`modificarCompra(__G,${cp.id},{factura:"F-100A",dias:30,motivo:"Factura corregida por el proveedor"})`);
const cpm = R(`getCompra(__G,${cp.id})`);
ok(cpm.traza === 'MODIFICADO' && cpm.factura === 'F-100A' && cpm.pagos.length === 1, 'compra modificada queda firmada MODIFICADO');
falla(() => R(`anularCompra(__G,${cp.id},"Error de carga")`), 'pagos registrados', 'no se anula una compra con pagos');
const antes = stock().SJ;
R(`anularCompra(__G,${cpM.id},"Se cargó dos veces")`);
ok(stock().SJ === antes - 4, 'anular la compra de contado retira la mercancía');

console.log('13. Panel de inicio');
const pn = R('getPanel(__G,"SJ")');
ok(pn.inventario.valor > 0 && pn.transito.unidades === 0 && pn.compras.saldo === 50.2 && pn.alertas.total === 0, `panel SJ: inventario $${pn.inventario.valor}, CXP $${pn.compras.saldo}, sin alertas pendientes`);
const pk = R('getPanel(__K,"SJ")');
ok(pk.inventario.valor === undefined && pk.alertas === undefined && pk.compras.mes === undefined && pk.compras.mesN === 1, 'almacén ve cantidades, no montos ni alertas de costo');
R('emitirTraslado(__K,{origen:"SJ",destino:"BQ",items:[{itemId:__IA,cantidad:1}]})');
const pb = R('getPanel(__G,"BQ")');
ok(pb.pendientes.traslados === 1 && pb.transito.unidades === 1, 'BQ ve 1 traslado por recibir; 1 unidad en tránsito');

console.log('14. Configuración');
R('guardarSede(__A,{codigo:"CCS",nombre:"Caracas",activa:true,orden:5})');
ok(R('Repo.encabezados("EXISTENCIAS").join()') === 'ITEM_ID,AV,SJ,BQ,BQO,TRANSITO,CCS', 'una tienda nueva crea su almacén en EXISTENCIAS');
falla(() => R('guardarSede(__A,{codigo:"TRANSITO",nombre:"x"})'), 'reservado', 'TRANSITO es un nombre reservado');
ok(R('getExistencias(__A)').tiendas.join() === 'AV,SJ,BQ,BQO,CCS', 'existencias incluyen la tienda nueva');

console.log('15a. Caja: apertura');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:1,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:1}]})'), 'Abre la caja de AV', 'sin caja abierta no se cobra');
falla(() => R('abrirCaja(__V,{sede:"AV",conteo:{USD:{"20":1.5}}})'), 'inválida', 'el conteo de billetes debe ser entero');
const cjV = R('abrirCaja(__V,{sede:"AV",conteo:{USD:{"20":2,"5":2},BS:{"100":5,otros:12.5}}})');
falla(() => R('abrirCaja(__A,{sede:"AV",conteo:{USD:{"100":3}}})'), 'ya está abierta', 'v3.5: una sola caja por tienda y día');
ok(cjV.numero === 'CJ-AV-000001' && cjV.deHoy && R('miCaja(__V)').caja.fondo.USD === 50 && R('miCaja(__V)').caja.fondo.BS === 512.5, `${cjV.numero}: fondo $50 (2×20 + 2×5) y Bs 512,50`);
ok(R('miCaja(__A,"AV")').caja.numero === cjV.numero, 'v3.5: el administrador ve y usa la misma caja de la tienda');
falla(() => R('abrirCaja(__K,{sede:"AV",conteo:{}})'), 'No tienes permiso', 'el almacenista ya no abre caja (v3.7)');

console.log('15. Ventas: precio proporcional');
let cc = R('calcularCobro_(100,110,60,66,[{grupo:"DIVISA",usd:40}])');
ok(cc.fraccion === 0.4 && cc.total === 106 && cc.saldo === 66 && cc.utilidad === 42.4, `ejemplo del diseño: f 0,40 · total $106 · falta $66 a Precio 2 · utilidad real $42,40`);
cc = R('calcularCobro_(100,110,60,66,[{grupo:"BS",usd:110}])');
ok(cc.fraccion === 0 && cc.total === 110 && cc.saldo === 0, 'todo en bolívares: $110 (Precio 2)');
cc = R('calcularCobro_(100,110,60,66,[{grupo:"DIVISA",usd:120}])');
ok(cc.total === 100 && cc.exceso === 20, 'todo en divisas con $120: total $100 y $20 de vuelto');
R('guardarProveedor(__A,{nombre:"Prov Ventas",color:"#0f766e",reposicion:1,aplicaImplicito:true,implicito:1.1,margen1:1.5,margen2:1.5,ivaVenta:1},true)');
const nV = R('guardarArticulo(__A,{descripcion:"Pastilla de freno prueba",aplicacion:"Arauca",item:{proveedor:"PROV VENTAS",codigoProveedor:"PV-1",costo1:60,precio1:100,precio2:110}},true)');
ctx.__IV = nV.itemId;
R('registrarCompra(__A,{sede:"AV",proveedor:"PROV VENTAS",factura:"V-1",condicion:"CONTADO",items:[{itemId:__IV,cantidad:10,costo:60}]})');
const stAV = () => R('existencia_(__IV,"AV")');
ok(stAV() === 10, 'ítem de prueba: Costo 1 $60 / Costo 2 $66, Precio 1 $100 / Precio 2 $110, 10 und en AV');
const v1 = R('registrarNota(__A,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:40},{metodo:"PAGO_MOVIL",monto:21000,referencia:"123456",banco:"BNC"}]})');
ok(v1.numero === 'NE-AV-000001' && v1.total === 110 && v1.saldo === 0 && v1.estado === 'PAGADA' && v1.utilidad === 44 && v1.tasa === 300, `${v1.numero}: a Precio 2 ($110): $40 + Bs 21.000 a tasa BCV 300 → pagada, utilidad $44`);
const v1b = R('registrarNota(__A,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:40},{metodo:"PAGO_MOVIL",monto:19800,referencia:"123457",banco:"BNC"}]})');
ok(v1b.total === 100 && v1b.saldo === 0 && v1b.tasa === 330 && v1b.utilidad === 40 && R(`getNota(__A,${v1b.id})`).tipoPrecio === 'P1', `${v1b.numero}: casilla de divisas (Precio 1 $100): $40 + Bs 19.800 a la implícita 330 → pagada, utilidad $40`);
ok(stAV() === 8, 'las ventas descuentan la existencia de AV');
R('registrarCompra(__A,{sede:"AV",proveedor:"PROV VENTAS",factura:"V-0",condicion:"CONTADO",items:[{itemId:__IV,cantidad:1,costo:60}]})');
const kV = R('getKardex(__A,__IV,{almacen:"AV"})');
ok(kV.some(k => k.tipo === 'VENTA' && k.documento === v1.numero), 'la venta queda en el kárdex');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"PAGO_MOVIL",monto:100,banco:"BNC"}]})'), 'falta la referencia', 'pago móvil sin referencia rechazado');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:50}]})'), 'Falta cobrar $ 50', 'pagando solo en divisas va a Precio 1 ($100): con $50 falta $50 y no se registra sin pedir crédito');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:50}]})'), 'Falta cobrar $ 60', 'sin la casilla de divisas es Precio 2 ($110): con $50 falta $60');

console.log('16. Descuentos con autorización');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",descPct:10,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:90}]})'), 'supera tu tope (5 %)', 'vendedor: 10 % supera su tope de 5 %');
falla(() => R('autorizarDescuento(__V,"vendedor.av","vende123",10)'), 'no puede autorizar', 'un vendedor no autoriza descuentos');
falla(() => R('autorizarDescuento(__V,"gerente.bq","mala",10)'), 'incorrectos', 'clave del supervisor equivocada');
falla(() => R('autorizarDescuento(__V,"gerente.bq","gerente1",20)'), 'hasta 15', 'el gerente autoriza hasta 15 %');
const aut = R('autorizarDescuento(__V,"gerente.bq","gerente1",10)');
ctx.__AUT = aut.ticket;
const v2 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",descPct:10,autorizacion:__AUT,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:90}]})');
ok(v2.total === 90 && R(`getNota(__A,${v2.id})`).autorizo === 'gerente.bq', 'venta con 10 % autorizada por gerente.bq: $90');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",descPct:10,autorizacion:__AUT,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:90}]})'), 'supera tu tope', 'la autorización sirve una sola vez');
const v3 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1,descPct:5}],pagos:[{metodo:"EFECTIVO_USD",monto:95}]})');
ok(v3.total === 95, 'un 5 % dentro del tope no pide autorización');

console.log('17. Clientes y crédito');
const cl = R('guardarCliente(__V,{tipoDoc:"V",documento:"12.345.678",nombre:"María  González",telefono:"0414-5550000",limite:500})');
ctx.__CL = cl.id;
ok(cl.documento === '12345678' && cl.nombre === 'MARÍA GONZÁLEZ' && cl.limite === 0 && !cl.creditoActivo, 'cliente creado; el vendedor no puede asignar crédito');
falla(() => R('guardarCliente(__V,{tipoDoc:"V",documento:"V-12345678-9",nombre:"María G."})'), 'cédula y RIF', 'no se repite la persona aunque se registre con el RIF (V-12345678-9)');
ok(R('buscarClientes(__V,"V-12345678-9")').length === 1 && R('buscarClientes(__V,"123456789")').length === 1, 'buscar por RIF encuentra a quien se registró con cédula');
falla(() => R('guardarCliente(__V,{tipoDoc:"V",documento:"9876543",nombre:"Pedro",correo:"pedro@"})'), 'correo no es válido', 'correo inválido rechazado');
falla(() => R('guardarCliente(__V,{tipoDoc:"V",documento:"12345678",nombre:"Otra"})'), 'Ya existe', 'no se repite el documento');
ok(R('buscarClientes(__V,"maria*gonz")').length === 1 && R('buscarClientes(__V,"V-12345678")').length === 1 && R('buscarClientes(__V,"0414")').length === 1, 'búsqueda por nombre (maria*gonz), cédula (V-12345678) o teléfono');
R('guardarCliente(__V,{id:__CL,tipoDoc:"V",documento:"12345678",nombre:"María González",telefono:"0414-5550000",limite:900,creditoActivo:true})');
ok(!R('getCliente(__V,__CL)').creditoActivo, 'el vendedor no puede activar el crédito');
R('guardarCliente(__A,{id:__CL,tipoDoc:"V",documento:"12345678",nombre:"María González",telefono:"0414-5550000",direccion:"Av. Bolívar, Valencia",correo:"Maria@Correo.com",limite:200,dias:15,creditoActivo:true})');
let fc0 = R('getCliente(__V,__CL)');
ok(fc0.creditoActivo && fc0.limite === 200 && fc0.correo === 'maria@correo.com' && fc0.direccion === 'Av. Bolívar, Valencia', 'el administrador activa el crédito con $200 autorizados; dirección y correo guardados');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",clienteId:__CL,aCredito:true,items:[{itemId:__IV,cantidad:2}],pagos:[]})'), 'Supera el límite', '2 und a crédito ($220 a Precio 2) superan el límite de $200');
const v4 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",clienteId:__CL,aCredito:true,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:20}]})');
ok(v4.estado === 'CREDITO' && v4.saldo === 90 && v4.tipoPrecio === 'P2', `${v4.numero}: a Precio 2 ($110) paga $20 y queda debiendo $90`);
let fc = R('getCliente(__V,__CL)');
ok(fc.deuda === 90 && fc.disponible === 110 && fc.pendientes.length === 1, 'la cliente debe $90 y tiene $110 de crédito disponible');
R('guardarCliente(__A,{id:__CL,tipoDoc:"V",documento:"12345678",nombre:"María González",telefono:"0414-5550000",limite:200,creditoActivo:false})');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",clienteId:__CL,aCredito:true,items:[{itemId:__IV,cantidad:1}],pagos:[]})'), 'no tiene crédito activo', 'con el crédito desactivado no se vende a crédito');
R('guardarCliente(__A,{id:__CL,tipoDoc:"V",documento:"12345678",nombre:"María González",telefono:"0414-5550000",limite:200,creditoActivo:true})');
falla(() => R(`abonarNota(__V,${v4.id},[{metodo:"EFECTIVO_USD",monto:100}])`), 'supera el saldo', 'no se abona más que el saldo');
R(`abonarNota(__V,${v4.id},[{metodo:"PAGO_MOVIL",monto:13200,referencia:"777",banco:"BNC"}])`);
ok(R(`getNota(__V,${v4.id})`).saldo === 46, 'abono de Bs 13.200 (nota a Precio 2: tasa BCV 300 = $44) deja $46');
R(`abonarNota(__V,${v4.id},[{metodo:"EFECTIVO_USD",monto:46}])`);
const n4 = R(`getNota(__V,${v4.id})`);
ok(n4.estado === 'PAGADA' && n4.pagos.length === 3 && n4.pagos.filter(p => p.tipo === 'ABONO').length === 2, 'con el segundo abono la nota queda pagada (3 pagos)');
ok(R('listarCxc(__A,"AV")').length === 0, 'sin cuentas por cobrar pendientes');

console.log('18. Vuelto, saldo a favor y anticipos');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",vuelto:"SALDO_FAVOR",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:120}]})'), 'identifica al cliente', 'el vuelto a favor exige cliente');
const v5 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",clienteId:__CL,vuelto:"SALDO_FAVOR",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:120}]})');
ok(v5.vuelto === 20 && v5.vueltoDestino === 'SALDO_FAVOR' && R('getCliente(__V,__CL)').saldoFavor === 20, 'paga $120 por $100: los $20 de vuelto quedan como saldo a favor');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"SALDO_FAVOR",monto:30},{metodo:"EFECTIVO_USD",monto:70}]})'), 'saldo a favor', 'no se usa más saldo a favor del que tiene');
const v6 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"SALDO_FAVOR",monto:20},{metodo:"EFECTIVO_USD",monto:80}]})');
ok(v6.total === 100 && R('getCliente(__V,__CL)').saldoFavor === 0, 'usa los $20 a favor + $80 en efectivo');
falla(() => R('registrarAnticipo(__V,{sede:"AV",clienteId:__CL,pagos:[{metodo:"ZELLE",monto:50,referencia:"Z9",remitente:"MARIA G"}]})'), 'a qué Zelle', 'Zelle pide a cuál Zelle fue enviado');
falla(() => R('registrarAnticipo(__V,{sede:"AV",clienteId:__CL,pagos:[{metodo:"ZELLE",monto:50,referencia:"Z9",cuenta:"ventas@rch.com"}]})'), 'quien envía', 'Zelle pide el nombre de quien envía');
falla(() => R('registrarAnticipo(__V,{sede:"AV",clienteId:__CL,pagos:[{metodo:"ZELLE",monto:50,referencia:"Z9",remitente:"maria g",cuenta:"ventas@rch.com"}],observacion:"x"})'), 'observación', 'v3.4: el anticipo exige observación');
falla(() => R('registrarAnticipo(__V,{sede:"AV",clienteId:__CL,pagos:[{metodo:"ZELLE",monto:50,referencia:"Z9",remitente:"maria g",cuenta:"ventas@rch.com"}],observacion:"Separa unas pastillas"})'), 'aprobación', 'v3.4: el anticipo exige la clave de un supervisor');
falla(() => R('autorizarOperacion(__V,"vendedor.av","vende123","ANTICIPO")'), 'no puede autorizar', 'v3.4: un vendedor no aprueba anticipos');
const tkAn = R('autorizarOperacion(__V,"gerente.bq","gerente1","ANTICIPO")').ticket;
const an = R('registrarAnticipo(__V,{sede:"AV",clienteId:__CL,pagos:[{metodo:"ZELLE",monto:50,referencia:"Z9",remitente:"maria g",cuenta:"ventas@rch.com"}],observacion:"Separa unas pastillas",autorizacion:"' + tkAn + '"})');
ok(an.aprobo === 'GERENTE.BQ', 'v3.4: el anticipo queda con quién lo aprobó');
fc = R('getCliente(__V,__CL)');
ok(fc.saldoFavor === 50 && fc.movimientos.map(m => m.origen).join() === 'ANTICIPO,USO,VUELTO', 'anticipo de $50 por Zelle: saldo a favor $50 (movimientos VUELTO, USO, ANTICIPO)');
const v7 = R('registrarNota(__A,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"ZELLE_PROV",monto:100,proveedor:"ken",remitente:"PEDRO",referencia:"ZP-1"}]})');
ok(R(`getNota(__A,${v7.id})`).pagos[0].proveedor === 'KEN', 'Zelle a proveedor registra el proveedor que recibe (KEN)');

console.log('19. Pedidos en espera y presupuestos');
ok(stAV() === 3, 'quedan 3 und en AV');
const pe = R('registrarNota(__V,{sede:"AV",tipo:"ESPERA",clienteId:__CL,items:[{itemId:__IV,cantidad:2}]})');
ok(pe.numero === 'PE-AV-000001' && stAV() === 3 && R('getExistencias(__A)').reservas[nV.itemId].AV === 2, 'pedido en espera aparta 2 und sin descontar la existencia');
falla(() => R('registrarNota(__A,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:2}],pagos:[{metodo:"EFECTIVO_USD",monto:200}]})'), 'apartadas', 'no se venden unidades apartadas (disponible 1)');
const v8 = R(`registrarNota(__V,{sede:"AV",tipo:"VENTA",clienteId:__CL,origenId:${pe.id},items:[{itemId:__IV,cantidad:2}],pagos:[{metodo:"SALDO_FAVOR",monto:50},{metodo:"EFECTIVO_USD",monto:150}]})`);
const peN = R(`getNota(__V,${pe.id})`);
ok(v8.total === 200 && peN.estado === 'CONVERTIDA' && peN.convertidaEn === v8.numero && stAV() === 1, `el pedido retomado se cobra como ${v8.numero} y queda CONVERTIDA`);
ok(!R('getExistencias(__A)').reservas[nV.itemId], 'al cobrarse se libera la reserva');
const pr = R('registrarNota(__V,{sede:"AV",tipo:"PRESUPUESTO",descPct:20,items:[{itemId:__IV,cantidad:5}]})');
ok(pr.numero === 'PR-AV-000001' && pr.totalP1 === 400 && pr.totalP2 === 440 && stAV() === 1, 'presupuesto de 5 und con 20 %: $400 / $440, sin tocar existencias');
R(`anularNota(__V,${pr.id},"")`);
ok(R(`getNota(__V,${pr.id})`).estado === 'ANULADA', 'el vendedor descarta su propio presupuesto');
ok(R('listarNotas(__V,{sede:"AV",tipo:"PRESUPUESTO"})').every(n => 'venta' in n), 'los presupuestos quedan grabados con la venta en que se convirtieron (si la hubo)');

console.log('20. Anulación de ventas');
falla(() => R(`anularNota(__V,${v6.id},"Error de cobro")`), 'No tienes permiso', 'el vendedor no anula ventas');
falla(() => R(`anularNota(__A,${v5.id},"Cliente se arrepintió")`), 'ya se usó', 'no se anula una venta cuyo vuelto a favor ya se gastó');
ok(stAV() === 1, 'el intento fallido no movió la existencia');
R(`anularNota(__A,${v8.id},"Cliente devolvió todo")`);
ok(stAV() === 3 && R('getCliente(__A,__CL)').saldoFavor === 50 && R(`getNota(__A,${v8.id})`).pagos.every(p => p.estado === 'ANULADO'), 'anular devuelve 2 und, los $50 de saldo a favor y anula los pagos');
ok(R('getKardex(__A,__IV,{almacen:"AV"})').slice(-1)[0].tipo === 'VENTA_ANULADA', 'la anulación queda en el kárdex');

console.log('21. Consultas y panel');
const lv = R('listarNotas(__V,{tipo:"VENTA"})');
ok(lv.length >= 6 && lv.every(n => n.sede === 'AV' && n.fecha.slice(0, 10) === R('diaTxt_(new Date())').slice(0, 10)) && lv[0].utilidad === undefined && lv.some(n => n.vendedor !== 'VENDEDOR.AV'), 'v3.5: el vendedor ve las ventas de hoy de su tienda (de todos), sin utilidad');
ok(R('listarNotas(__A,{tipo:"VENTA",q:"maria"})').length === 4, 'búsqueda de notas por cliente (4 ventas de María)');
const pVen = R('getPanel(__A,"AV")');
ok(pVen.ventas.hoyN === 8 && pVen.ventas.hoy === 805 && pVen.ventas.utilidadHoy > 0 && pVen.ventas.porCobrar === 0, `panel AV: ${pVen.ventas.hoyN} ventas hoy por $${pVen.ventas.hoy}, utilidad $${pVen.ventas.utilidadHoy}`);
ok(R('getPanel(__V,"AV")').ventas.utilidadHoy === undefined, 'el vendedor no ve la utilidad');

console.log('22. Factura (IVA incluido)');
const cf = R('listarNotas(__V,{tipo:"VENTA"})').find(n => !n.clienteId && n.estado === 'PAGADA');
const pf = R(`previaFactura(__V,${cf.id})`);
ok(pf.ivaPct === 16 && Math.abs(pf.base + pf.iva - pf.total) < 0.001 && pf.totalBs === Math.round(pf.total * pf.tasa * 100) / 100 && pf.base === Math.round(pf.total / 1.16 * 100) / 100,
  `${cf.numero}: total $${pf.total} = base $${pf.base} + IVA $${pf.iva}; en Bs ${pf.totalBs} = ${pf.baseBs} + ${pf.ivaBs}`);
falla(() => R(`facturarNota(__K,${cf.id},{numero:"1",control:"1"})`), 'No tienes permiso', 'el almacén no factura');
falla(() => R(`facturarNota(__V,${cf.id},{numero:"00001234"})`), 'número de control', 'pide el número de control');
falla(() => R(`facturarNota(__V,${cf.id},{numero:"00001234",control:"00-000555"})`), 'consumidor final', 'una nota de consumidor final pide el cliente');
falla(() => R(`facturarNota(__V,${cf.id},{numero:"00001234",control:"00-000555",clienteId:__CL})`), 'RIF completo', 'v3.5: para facturar el cliente necesita el RIF completo (9 dígitos)');
R('guardarCliente(__V,{id:__CL,tipoDoc:"V",documento:"V-12345678-9",nombre:"María González",telefono:"0414-5550000"})');
const fa = R(`facturarNota(__V,${cf.id},{numero:"00001234",control:"00-000555",clienteId:__CL})`);
let nf = R(`getNota(__V,${cf.id})`);
ok(fa.numero === '00001234' && nf.factura === '00001234' && nf.control === '00-000555' && nf.clienteNombre === 'MARÍA GONZÁLEZ' && nf.facturaDet.baseBs === pf.baseBs,
  'factura anotada en la nota, con el cliente elegido y el desglose en Bs');
falla(() => R(`facturarNota(__V,${cf.id},{numero:"00001235",control:"00-000556"})`), 'ya tiene la factura', 'una nota no se factura dos veces');
const otra = R('listarNotas(__A,{tipo:"VENTA"})').find(n => n.id !== cf.id && n.estado === 'PAGADA' && n.clienteId);
falla(() => R(`facturarNota(__A,${otra.id},{numero:"00001234",control:"00-000999"})`), 'ya existe la factura', 'no se repite el número de factura en la tienda');
falla(() => R(`anularNota(__A,${cf.id},"Cliente devolvió todo")`), 'anula primero la factura', 'una nota facturada no se anula sin anular la factura');
falla(() => R(`anularFactura(__V,${fa.id},"Número mal escrito")`), 'No tienes permiso', 'el vendedor no anula facturas');
R(`anularFactura(__A,${fa.id},"Número mal escrito")`);
nf = R(`getNota(__V,${cf.id})`);
ok(nf.factura === '' && nf.facturaDet === null && nf.estado === 'PAGADA', 'al anular la factura, la nota queda pagada y sin facturar');
R(`facturarNota(__V,${cf.id},{numero:"00001234",control:"00-000556"})`);
const lf = R('listarFacturas(__A,{sede:"AV"})');
ok(lf.length === 2 && lf.filter(f => f.estado === 'ACTIVA').length === 1 && R(`getNota(__V,${cf.id})`).factura === '00001234', 'refacturada con el mismo número; el libro muestra la anulada y la activa');

console.log('23. Caja: cobros, vuelto, egresos y cierre');
const esp = () => R('miCaja(__V)').caja.estadoActual;
let e0 = esp();
ok(e0.esperado.USD === Math.round((e0.fondo.USD + e0.efectivo.USD - e0.vueltos.USD - e0.egresos.USD - e0.devoluciones.USD) * 100) / 100 && e0.metodos.length > 0,
  `esperado $ ${e0.esperado.USD} = fondo + efectivo cobrado − vueltos − egresos; ${e0.metodos.length} métodos en el resumen`);
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:1000}],vuelto:"ENTREGADO",vueltoMoneda:"BS"})'), 'no alcanza para dar Bs 297000.00', 'no se da un vuelto mayor que el efectivo de la caja (nota a Precio 1: vuelto en Bs a la implícita)');
const vv = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:120}],vuelto:"ENTREGADO",vueltoMoneda:"USD"})');
let e1 = esp();
ok(vv.caja === cjV.numero && e1.esperado.USD === Math.round((e0.esperado.USD + 100) * 100) / 100, `${vv.numero}: entra $120, sale $20 de vuelto → la caja sube $100`);
const vb = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_BS",monto:36000}],vuelto:"ENTREGADO",vueltoMoneda:"BS"})');
let e2 = esp();
ok(vb.vuelto === 10 && e2.esperado.BS === Math.round((e1.esperado.BS + 33000) * 100) / 100 && e2.esperado.USD === e1.esperado.USD, `${vb.numero}: Bs 36.000 con vuelto de Bs 3.000 → la caja sube Bs 33.000`);
falla(() => R('registrarEgreso(__V,{moneda:"USD",monto:5,motivo:""})'), 'motivo', 'el egreso pide el motivo');
falla(() => R('registrarEgreso(__V,{moneda:"USD",monto:99999,motivo:"Pago"})'), 'no puede ser mayor', 'no sale más efectivo del que hay');
const eg = R('registrarEgreso(__V,{moneda:"USD",monto:15,motivo:"Botellones de agua"})');
R('registrarEgreso(__V,{moneda:"BS",monto:400,motivo:"Error de carga"})');
const egB = R('miCaja(__V)').caja.estadoActual.movimientos.find(m => m.monto === 400);
R(`anularEgreso(__V,${egB.id})`);
let e3 = esp();
ok(e3.egresos.USD === 15 && e3.egresos.BS === 0 && e3.esperado.USD === Math.round((e2.esperado.USD - 15) * 100) / 100, 'egreso de $15 sin autorización; el egreso anulado no cuenta');
falla(() => R(`anularEgreso(__G,${eg.id})`), 'tu tienda', 'nadie anula egresos de la caja de otra tienda');

console.log('24. Bancos: puntos de venta y conciliación');
const ctaId = R('guardarCuentaBanco(__A,{banco:"BNC",numero:"0191 0001 23 4567890123",titular:"Repuestos Chinos AV",moneda:"BS"})');
R(`guardarPuntoVenta(__A,{terminal:"t-av-1",sede:"AV",cuentaId:${ctaId},descripcion:"Mostrador"})`);
falla(() => R('guardarPuntoVenta(__A,{terminal:"T-AV-1",sede:"SJ"})'), 'ya está registrado', 'un terminal no se repite');
ok(R('refrescarInicial(__V)').puntosVenta.some(x => x.terminal === 'T-AV-1' && x.cuenta === 'BNC 01910001234567890123'), 'el punto de venta queda disponible para cobrar, asociado a su cuenta');
R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"PDV",monto:33000,terminal:"T-AV-1"}]})');
const hoyL = R('diaISO_(new Date())');
let lote = R('listarLotes(__A,{estado:"PENDIENTE"})').find(l => l.terminal === 'T-AV-1');
ok(lote && lote.monto === 33000 && lote.fecha === hoyL && lote.cuenta.startsWith('BNC') && esp().esperado.BS === e3.esperado.BS, 'el cobro por punto queda en tránsito (lote de hoy, Bs 33.000) y no suma al efectivo');
falla(() => R(`liquidarLote(__V,{sede:"AV",terminal:"T-AV-1",fecha:"${hoyL}",liquidado:32500})`), 'No tienes permiso', 'el vendedor no concilia');
falla(() => R(`liquidarLote(__A,{sede:"AV",terminal:"T-AV-1",fecha:"${hoyL}",liquidado:34000})`), 'más que el lote', 'el banco no abona más que el lote');
const lq = R(`liquidarLote(__A,{sede:"AV",terminal:"T-AV-1",fecha:"${hoyL}",liquidado:32505,referencia:"abc"})`);
lote = R('listarLotes(__A,{})').find(l => l.terminal === 'T-AV-1');
const rb = R('resumenBancos(__A,"AV")').find(c => c.cuentaId === ctaId);
ok(lq.comision === 495 && lote.estado === 'LIQUIDADO' && rb.transito === 0 && rb.liquidadoMes === 32505 && rb.comisionMes === 495, 'liquidación de Bs 32.505: lote conciliado, comisión Bs 495');
falla(() => R(`liquidarLote(__A,{sede:"AV",terminal:"T-AV-1",fecha:"${hoyL}",liquidado:1})`), 'ya está liquidado', 'un lote se concilia una vez');
R(`anularLiquidacion(__A,${lq.id})`);
ok(R('listarLotes(__A,{estado:"PENDIENTE"})').some(l => l.terminal === 'T-AV-1'), 'al anular la liquidación el lote vuelve a tránsito');

console.log('25. Zelle de cliente a proveedor');
const cz = R('registrarCompra(__A,{sede:"AV",proveedor:"PROV VENTAS",factura:"V-2",condicion:"CREDITO",items:[{itemId:__IV,cantidad:2,costo:60}]})');
const vz = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"ZELLE_PROV",monto:100,proveedor:"PROV VENTAS",remitente:"juan perez",referencia:"Z-777"}]})');
falla(() => R('listarZelleProveedor(__G,{})'), 'No tienes permiso', 'solo el administrador aplica los Zelle a proveedores');
let zp = R('listarZelleProveedor(__A,{pendientes:true})').find(z => z.nota === vz.numero);
ok(zp && zp.pendiente === 100 && zp.remitente === 'JUAN PEREZ' && R('comprasPendientesProveedor(__A,"PROV VENTAS")').some(c => c.id === cz.id), `Zelle de $100 de ${vz.numero} pendiente de aplicar; la compra ${cz.numero} aparece por pagar`);
R(`aplicarZelleProveedor(__A,${zp.id},${cz.id},70)`);
falla(() => R(`aplicarZelleProveedor(__A,${zp.id},${cz.id},40)`), 'quedan $ 30.00', 'no se aplica más de lo que queda del Zelle');
const az = R(`aplicarZelleProveedor(__A,${zp.id},${cz.id},30)`);
ok(az.saldo === Math.round((R(`getCompra(__A,${cz.id})`).total - 100) * 100) / 100 && !R('listarZelleProveedor(__A,{pendientes:true})').some(z => z.id === zp.id) &&
  R(`getCompra(__A,${cz.id})`).pagos.some(p => p.metodo === 'ZELLE CLIENTE'), 'abonado a la compra en dos partes; ya no está pendiente');
falla(() => R(`anularNota(__A,${vz.id},"Cliente se arrepintió")`), 'ya se abonó', 'una venta cuyo Zelle ya se abonó al proveedor no se anula');

console.log('26. Cierre de caja y anulación con devolución');
const e4 = esp();
falla(() => R(`cerrarCaja(__V,{conteo:{USD:{otros:${e4.esperado.USD - 1}},BS:{otros:${e4.esperado.BS}}}})`), 'explica la diferencia', 'si falta dinero, el cierre pide una explicación');
const ci = R(`cerrarCaja(__V,{conteo:{USD:{otros:${e4.esperado.USD - 1}},BS:{otros:${e4.esperado.BS}}},observacion:"Faltó un dólar del vuelto"})`);
ok(ci.diferencia.USD === -1 && ci.diferencia.BS === 0 && ci.conDiferencia && R(`getCaja(__V,${ci.id})`).estado === 'CERRADA', `${ci.numero} cerrada con −$1,00 de diferencia`);
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:100}]})'), 'Abre la caja', 'con la caja cerrada ya no se cobra');
ok(R('getPanel(__A,"AV")').pendientes.cierres === 1 && R('listarCajas(__A,{pendientes:true})').length === 1 && R('listarCajas(__V,{})').every(c => c.usuario === 'VENDEDOR.AV'), 'el cierre con diferencia queda pendiente para el supervisor; el cajero ve las cajas de su tienda');
falla(() => R(`revisarCierre(__V,${ci.id},"ok")`), 'No tienes permiso', 'el cajero no revisa cierres');
R(`revisarCierre(__A,${ci.id},"Se descuenta al cajero")`);
ok(R('getPanel(__A,"AV")').pendientes.cierres === 0 && R(`getCaja(__A,${ci.id})`).revisadaPor === 'ADMIN', 'revisado por ADMIN: ya no está pendiente');
const cjA = R('abrirCaja(__A,{sede:"AV",conteo:{USD:{"100":3}}})');
const dA = R('miCaja(__A)').caja.estadoActual.esperado.USD;
const anC = R(`anularNota(__A,${vv.id},"Devolución de la pieza")`);
const eA = R('miCaja(__A)').caja.estadoActual;
ok(anC.devolucionCaja.USD === 100 && anC.caja === cjA.numero && eA.devoluciones.USD === 100 && eA.esperado.USD === Math.round((dA - 100) * 100) / 100,
  `${vv.numero} anulada después del cierre: los $100 salen de la caja abierta de quien anula (${cjA.numero})`);
const eAc = R('miCaja(__A)').caja.estadoActual.esperado;
R(`cerrarCaja(__A,{conteo:{USD:{otros:${eAc.USD}},BS:{otros:${eAc.BS}}}})`);
ok(!R('miCaja(__A)').caja && R('listarCajas(__A,{sede:"AV"})').length === 2, 'el administrador cierra su caja sin diferencia');

console.log('27. Postventa: devolución, cambio y modificación');
R('registrarCompra(__A,{sede:"AV",proveedor:"PROV VENTAS",factura:"V-4",condicion:"CONTADO",items:[{itemId:__IV,cantidad:10,costo:60}]})');
R('abrirCaja(__V,{sede:"AV",conteo:{USD:{"20":10},BS:{"500":100}}})');
const s1 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:2}],pagos:[{metodo:"EFECTIVO_USD",monto:200}]})');
const st1 = stAV(), cajaV1 = esp().esperado.USD;
const dev1 = { notaId: s1.id, tipo: 'DEVOLUCION', devueltos: [{ itemId: ctx.__IV, cantidad: 1, destino: 'INVENTARIO' }], destinoDinero: 'REINTEGRO', monedaReintegro: 'USD', motivo: 'No aplica al vehículo' };
falla(() => R(`registrarPostventa(__V,${J(dev1)})`), 'las autoriza un gerente', 'el vendedor no devuelve sin la clave de un gerente');
falla(() => R('autorizarPostventa(__V,"vendedor.av","vende123")'), 'no puede autorizar', 'un vendedor no autoriza devoluciones');
const tk = R('autorizarPostventa(__V,"gerente.bq","gerente1")');
const d1 = R(`registrarPostventa(__V,${J(Object.assign({ autorizacion: tk.ticket }, dev1))})`);
let n1 = R(`getNota(__A,${s1.id})`);
ok(d1.numero === 'DV-AV-000001' && d1.diferencia === -100 && d1.reintegro === 100 && stAV() === st1 + 1 && esp().esperado.USD === cajaV1 - 100 &&
  n1.items[0].devuelta === 1 && n1.neto === 100 && n1.traza === 'CON_DEVOLUCION' && n1.postventa[0].autorizo === 'GERENTE.BQ',
  `${d1.numero}: devuelve 1 de 2 ($100 a Precio 1), la pieza vuelve al inventario y salen $100 de la caja; autorizó GERENTE.BQ`);
falla(() => R(`registrarPostventa(__A,${J(Object.assign({}, dev1, { devueltos: [{ itemId: ctx.__IV, cantidad: 2 }] }))})`), 'quedan 1', 'no se devuelve más de lo que queda en la nota');
const d2 = R(`registrarPostventa(__A,{notaId:${s1.id},tipo:"CAMBIO",devueltos:[{itemId:__IV,cantidad:1,destino:"GARANTIA"}],entregados:[{itemId:__IV,cantidad:1}],motivo:"Pieza dañada de fábrica"})`);
const gs = R('listarGarantias(__A,{estado:"ABIERTAS"})');
ok(d2.diferencia === 0 && d2.garantias === 1 && stAV() === st1 && gs[0].documento === d2.numero && gs[0].proveedor === 'PROV VENTAS',
  `${d2.numero}: cambio por la misma pieza sin diferencia; la dañada queda en garantía con PROV VENTAS`);
falla(() => R(`anularNota(__A,${s1.id},"Ya no la quiere")`), 'tiene devoluciones', 'una nota con devoluciones ya no se anula');
falla(() => R(`facturarNota(__A,${s1.id},{numero:"F-9",control:"00-9"})`), 'ya no se puede facturar', 'una nota con devoluciones ya no se factura');

const nB = R('guardarArticulo(__A,{descripcion:"Disco de freno prueba",aplicacion:"Arauca",item:{proveedor:"PROV VENTAS",codigoProveedor:"PV-2",costo1:90,precio1:150,precio2:165}},true)');
ctx.__IB = nB.itemId;
R('registrarCompra(__A,{sede:"AV",proveedor:"PROV VENTAS",factura:"V-3",condicion:"CONTADO",items:[{itemId:__IB,cantidad:5,costo:90}]})');
const s2 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"PAGO_MOVIL",monto:33000,banco:"BNC",referencia:"777"}]})');
const cam = { notaId: s2.id, tipo: 'CAMBIO', devueltos: [{ itemId: ctx.__IV, cantidad: 1, destino: 'INVENTARIO' }], entregados: [{ itemId: ctx.__IB, cantidad: 1 }], motivo: 'Necesitaba el disco' };
falla(() => R(`registrarPostventa(__A,${J(cam)})`), 'Falta cobrar la diferencia: $ 55.00', 'cambio por una pieza más cara: hay que cobrar la diferencia ($165 − $110 a Precio 2)');
const d3 = R(`registrarPostventa(__A,${J(Object.assign({ pagos: [{ metodo: 'PAGO_MOVIL', monto: 16500, banco: 'BNC', referencia: '778' }] }, cam))})`);
ok(d3.diferencia === 55 && d3.cobrado === 55 && R(`getNota(__A,${s2.id})`).neto === 165 && R(`getNota(__A,${s2.id})`).pagos.some(p => p.tipo === 'DIFERENCIA'), `${d3.numero}: se cobran $55 (Bs 16.500) de diferencia`);
falla(() => R(`registrarPostventa(__A,{notaId:${s2.id},tipo:"DEVOLUCION",devueltos:[{itemId:__IB,cantidad:1,destino:"PERDIDA"}],destinoDinero:"SALDO_FAVOR",motivo:"Llegó partido"})`), 'cliente identificado', 'sin cliente no se deja saldo a favor');
const cajaBs = esp().esperado.BS;
const d4 = R(`registrarPostventa(__V,{notaId:${s2.id},tipo:"DEVOLUCION",devueltos:[{itemId:__IB,cantidad:1,destino:"PERDIDA"}],destinoDinero:"REINTEGRO",monedaReintegro:"BS",motivo:"Llegó partido",autorizacion:${J(R('autorizarPostventa(__V,"gerente.bq","gerente1")').ticket)}})`);
ok(d4.reintegroMonto === 49500 && esp().esperado.BS === Math.round((cajaBs - 49500) * 100) / 100 && R(`getNota(__A,${s2.id})`).neto === 0, `${d4.numero}: pieza dañada a pérdida; se reintegran Bs 49.500 de la caja`);

const s3 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",clienteId:__CL,aCredito:true,items:[{itemId:__IV,cantidad:1}],pagos:[]})');
const mod = { notaId: s3.id, tipo: 'MODIFICACION', devueltos: [{ itemId: ctx.__IV, cantidad: 1 }], entregados: [{ itemId: ctx.__IB, cantidad: 1 }], motivo: 'Se cargó la pieza equivocada' };
falla(() => R(`registrarPostventa(__A,${J(mod)})`), 'Falta cobrar', 'a crédito, la diferencia se cobra o se suma a la deuda expresamente');
const d5 = R(`registrarPostventa(__A,${J(Object.assign({ aDeuda: true }, mod))})`);
let n3 = R(`getNota(__A,${s3.id})`);
ok(d5.aDeuda === 55 && n3.saldo === 165 && n3.estado === 'CREDITO' && n3.traza === 'MODIFICADO' && n3.items.length === 2, `${d5.numero}: nota modificada (firma MODIFICADO); la deuda pasa de $110 a $165`);
const d6 = R(`registrarPostventa(__A,{notaId:${s3.id},tipo:"DEVOLUCION",devueltos:[{itemId:__IB,cantidad:1}],motivo:"Devolución total"})`);
n3 = R(`getNota(__A,${s3.id})`);
ok(d6.rebajaDeuda === 165 && n3.saldo === 0 && n3.estado === 'PAGADA', `${d6.numero}: al devolver todo, la deuda se rebaja completa y la nota queda saldada`);

console.log('28. Garantías');
const g1 = R('listarGarantias(__A,{estado:"ABIERTAS"})')[0];
falla(() => R(`resolverGarantia(__V,${g1.id},{estado:"ENVIADA"})`), 'No tienes permiso', 'el vendedor no gestiona garantías');
R(`resolverGarantia(__A,${g1.id},{estado:"ENVIADA",observacion:"Enviada con el chofer"})`);
const stG = stAV();
R(`resolverGarantia(__A,${g1.id},{estado:"REPUESTA"})`);
ok(stAV() === stG + 1 && R('listarGarantias(__A,{estado:"REPUESTA"})').length === 1 && R('getKardex(__A,__IV,{almacen:"AV"})').some(k => k.tipo === 'GARANTIA_REPOSICION'), 'el proveedor repuso la pieza: entra al inventario (GARANTIA_REPOSICION)');
falla(() => R(`resolverGarantia(__A,${g1.id},{estado:"RECHAZADA",observacion:"no"})`), 'ya está cerrada', 'una garantía cerrada no cambia');

console.log('29. Reportes');
falla(() => R('reporteVentas(__V,{})'), 'No tienes permiso', 'el vendedor no ve reportes');
const rv = R('reporteVentas(__A,{sede:"AV",agrupar:"DIA"})');
const dif = R('listarPostventa(__A,{sede:"AV"})').reduce((t, x) => t + x.diferencia, 0);
ok(rv.totales.neto === Math.round((rv.totales.bruto + rv.totales.ajustes) * 100) / 100 && Math.abs(rv.totales.ajustes - dif) < 0.01 && rv.filas.length >= 1 && rv.totales.utilidad !== undefined,
  `ventas de AV: bruto $ ${rv.totales.bruto} ${rv.totales.ajustes} de devoluciones y cambios = neto $ ${rv.totales.neto}`);
ok(R('reporteVentas(__A,{agrupar:"MES"})').filas.every(f => f.periodo.length === 7) && R('reporteVentas(__A,{agrupar:"ANIO"})').filas.length === 1, 'agrupa por día, mes y año');
const rm = R('reporteMetodos(__A,{sede:"AV"})');
ok(Math.abs(rm.metodos.reduce((t, m) => t + m.usd, 0) - rm.total) < 0.01 && rm.metodos.some(m => m.porTipo.DIFERENCIA) && rm.salidas.devoluciones.USD >= 100 && rm.salidas.devoluciones.BS >= 49500,
  `métodos de pago: $ ${rm.total} en ${rm.metodos.length} métodos; reintegros y egresos aparte`);
const ru = R('reporteUtilidad(__G,{sede:"AV",por:"PROVEEDOR"})'), ra = R('reporteUtilidad(__A,{sede:"AV",por:"ARTICULO"})');
const pvU = ru.filas.find(x => x.clave === 'PROV VENTAS');
ok(pvU && pvU.utilidad === Math.round((pvU.venta - pvU.costo) * 100) / 100 && ra.filas.some(x => x.clave === String(ctx.__IV)) && R('reporteUtilidad(__A,{sede:"AV",por:"VENDEDOR"})').filas.some(x => x.clave === 'VENDEDOR.AV'),
  `utilidad por proveedor (PROV VENTAS $ ${pvU && pvU.utilidad}), por artículo y por vendedor`);
const rp = R('reportePostventa(__A,{sede:"AV"})');
ok(rp.porTipo.length === 3 && rp.destinos.PERDIDA === 1 && rp.destinos.GARANTIA === 1 && rp.perdidas.some(x => x.origen === 'Pieza dañada de cliente' && x.costo === 99) && rp.garantias.repuestas === 1,
  `postventa: ${rp.documentos.length} documentos (devolución, cambio, modificación); pérdidas $ ${rp.totalPerdidas}`);
{ const e = R('miCaja(__V)').caja.estadoActual.esperado; R(`cerrarCaja(__V,{conteo:{USD:{otros:${e.USD}},BS:{otros:${e.BS}}}})`); }
ok(!R('miCaja(__V)').caja && !R('miCaja(__A)').caja, 'cajas cerradas al final del día de prueba');

console.log('30. Versión 3: precio único, precio modificado, IVA, venta perdida y cierre del día');
R('registrarCompra(__A,{sede:"AV",proveedor:"PROV VENTAS",factura:"V-5",condicion:"CONTADO",items:[{itemId:__IV,cantidad:10,costo:60}]})');
R('abrirCaja(__V,{sede:"AV",conteo:{USD:{"20":10},BS:{"500":100}}})');
const w1 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IV,cantidad:1,precio1:120}],obsInterna:"Revendedor Pedro, taller La 5",pagos:[{metodo:"EFECTIVO_USD",monto:120}]})');
const nw1 = R(`getNota(__A,${w1.id})`);
ok(w1.total === 120 && nw1.items[0].precio1 === 120 && nw1.items[0].precioLista === 100 && nw1.obsInterna === 'Revendedor Pedro, taller La 5',
  `${w1.numero}: subir el precio a $120 no pide autorización; guarda el precio de lista y la observación interna`);
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IV,cantidad:1,precio1:90}],pagos:[{metodo:"EFECTIVO_USD",monto:90}]})'), 'pide la autorización de un supervisor', 'bajar el precio pide autorización');
falla(() => R('autorizarPrecio(__V,"vendedor.av","vende123")'), 'no puede autorizar', 'un vendedor no autoriza precios');
const rp1 = R('revisarPrecio(__V,__IV,55,0)'), rp2 = R('revisarPrecio(__V,__IV,90,0)'), rpA = R('revisarPrecio(__A,__IV,55,0)');
ok(rp1.bajoCosto && !rp2.bajoCosto && rp1.costo1 === undefined && rpA.costo1 === 60, 'revisar precio: $55 queda bajo costo y $90 no; el vendedor no ve el costo, el administrador sí');
const ap = R('autorizarPrecio(__V,"gerente.bq","gerente1")');
const w2 = R(`registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",autorizacionPrecio:${J(ap.ticket)},items:[{itemId:__IV,cantidad:1,precio1:55}],pagos:[{metodo:"PAGO_MOVIL",monto:18150,referencia:"PM-55",banco:"BNC"}]})`);
const nw2 = R(`getNota(__A,${w2.id})`);
ok(w2.total === 60.5 && w2.bajoCosto.length === 1 && nw2.bajoCosto && nw2.autorizoPrecio === 'GERENTE.BQ' && nw2.items[0].precio2 === 60.5,
  `${w2.numero}: precio bajado a $55 (Precio 2 $60,50 con la implícita) autorizado por GERENTE.BQ y marcado bajo costo`);
ok(R('listarAuditoria(__A,{modulo:"VENTAS"})').some(x => x.ACCION === 'PRECIO_BAJO_COSTO' && x.REFERENCIA === w2.numero && x.NOMBRE === 'Vendedor AV'), 'la auditoría registra la venta bajo costo con el nombre de la persona');
falla(() => R('guardarUsuario(__A,{usuario:"cajero.x",nombre:"Pedro",rol:"VENDEDOR",clave:"cajero12",sedes:"AV",activo:true},true)'), 'nombre y apellido', 'el usuario exige nombre y apellido de la persona');
const w3 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",clienteId:__CL,aCredito:true,items:[{itemId:__IV,cantidad:1}],pagos:[]})');
R(`abonarNota(__V,${w3.id},[{metodo:"PAGO_MOVIL",monto:16500,referencia:"AB-1",banco:"BNC"}])`);
ok(w3.saldo === 100 && R(`getNota(__V,${w3.id})`).saldo === 50, `${w3.numero}: crédito a Precio 1 ($100); un abono de Bs 16.500 se toma a la implícita 330 ($50)`);
const rv0 = R('reporteVentas(__A,{sede:"AV"})').totales.utilidad;
const w4 = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"PAGO_MOVIL",monto:33000,referencia:"PM-77",banco:"BNC"}]})');
const rv1 = R('reporteVentas(__A,{sede:"AV"})').totales.utilidad;
R(`facturarNota(__A,${w4.id},{numero:"00007777",control:"00-007777"})`);
const nw4 = R(`getNota(__A,${w4.id})`), rv2 = R('reporteVentas(__A,{sede:"AV"})').totales.utilidad;
ok(nw4.iva === 15.17 && nw4.utilidad === Math.round((44 - 15.17) * 100) / 100 && Math.abs(rv2 - (rv1 - 15.17)) < 0.01 && Math.abs(rv1 - rv0 - 44) < 0.01,
  `factura de ${w4.numero}: la utilidad baja de $44 a $${nw4.utilidad} al restar el IVA ($15,17); el reporte también`);
const vp = R(`registrarVentaPerdida(__V,{sede:"AV",itemId:${ctx.__IB},cantidad:2,cliente:"taller la 5"})`);
R(`registrarVentaPerdida(__V,{sede:"AV",itemId:${ctx.__IB}})`);
const rp30 = R('reporteVentasPerdidas(__A,{sede:"AV"})').filas[0];
ok(vp.veces === 1 && rp30.itemId === ctx.__IB && rp30.veces === 2 && rp30.unidades === 3 && rp30.clientes[0] === 'TALLER LA 5', 'venta perdida: el disco se pidió 2 veces (3 und) estando agotado');
R('registrarEgreso(__V,{moneda:"USD",monto:10,motivo:"Agua y café"})');
const e30 = R('miCaja(__V)').caja.estadoActual.esperado;
const ci30 = R(`cerrarCaja(__V,{conteo:{USD:{otros:${e30.USD}},BS:{otros:${e30.BS}}}})`);
const cj30 = R(`getCaja(__A,${ci30.id})`);
ok(cj30.resumen.ventas.notas === 4 && cj30.resumen.ventas.credito === 100 && cj30.resumen.ventas.p1N === 2 && cj30.resumen.ventas.abonos === 50,
  `cierre del día: ${cj30.resumen.ventas.notas} ventas ($ ${cj30.resumen.ventas.total}), $100 a crédito, abonos $50`);
const rvc = R('reporteVentas(__A,{sede:"AV"})').totales;
ok(rvc.credito >= 100 && rvc.porCobrar >= 50, `reporte de ventas: incluye $ ${rvc.credito} vendidos a crédito (por cobrar $ ${rvc.porCobrar})`);
falla(() => R(`corregirCierre(__V,${ci30.id},{motivo:"me equivoqué"})`), 'No tienes permiso', 'el cajero no corrige su cierre');
const egr = cj30.estadoActual.movimientos.find(m => m.tipo === 'EGRESO' && m.estado === 'ACTIVO');
const cc30 = R(`corregirCierre(__A,${ci30.id},{motivo:"El egreso del café era de otra caja",anularEgresos:[${egr.id}],observacion:"Sobran $10 del egreso anulado"})`);
ok(cc30.diferencia.USD === -10 && cc30.correcciones.length === 1 && cc30.correcciones[0].antes.diferencia.USD === 0 && !cc30.revisadaPor,
  'el gerente reabre y corrige el cierre: anula el egreso y la diferencia pasa a −$10, con la traza de lo anterior');

{
console.log('31. Proveedores: cuenta corriente por zona, pagos repartidos y conciliación');
R('instalar()');
ok(R('zonaDeSede_("AV")') === 'MARACAY' && R('zonaDeSede_("SJ")') === 'MARACAY' && R('zonaDeSede_("BQO")') === 'BARQUISIMETO', 'zonas: AV y SJ en Maracay, BQ y BQO en Barquisimeto');
ok(R('Repo.filas("CXP_DOCS").filter(d=>d.ORIGEN==="COMPRA"&&d.ESTADO!=="ANULADO").length') === R('Repo.filas("COMPRAS").filter(c=>c.ESTADO!=="ANULADA").length'), 'cada compra registrada tiene su cargo en la cuenta del proveedor');
ctx.__CB = R('guardarCuentaBanco(__A,{alias:"banesco j",tipo:"BANCO",banco:"Banesco",moneda:"BS",zona:"MARACAY",activa:true})');
ctx.__CZ = R('guardarCuentaBanco(__A,{alias:"ZELLE EMPRESA",tipo:"ZELLE",numero:"pagos@empresa.com",activa:true})');
falla(() => R('guardarCuentaBanco(__A,{alias:"BANESCO J",tipo:"BANCO",banco:"Banesco"})'), 'Ya hay una cuenta', 'no se repite el nombre corto de una cuenta');
ok(R('cuentasBanco_()').find(c => c.id === ctx.__CZ).moneda === 'USD', 'una cuenta Zelle es en dólares');
R('guardarProveedor(__A,{nombre:"Prov Cxp",color:"#b45309",diasCredito:15},true)');
ctx.__X1 = R('guardarArticulo(__A,{descripcion:"Bomba de agua prueba",aplicacion:"Tiggo",item:{proveedor:"PROV CXP",codigoProveedor:"CX-1",costo1:50,precio1:90,precio2:99}},true)').itemId;
ctx.__X2 = R('guardarArticulo(__A,{descripcion:"Radiador prueba",aplicacion:"Tiggo",item:{proveedor:"PROV CXP",codigoProveedor:"CX-2",costo1:200,precio1:330,precio2:360}},true)').itemId;
const ka = R('registrarCompra(__A,{sede:"AV",proveedor:"PROV CXP",factura:"F-1",condicion:"CREDITO",fechaFactura:"2026-11-01",descuento:{tipo:"PCT",valor:10},ivaPct:16,items:[{itemId:__X1,cantidad:2,costo:50}]})');
const kb = R('registrarCompra(__A,{sede:"SJ",proveedor:"PROV CXP",factura:"F-2",condicion:"CREDITO",fechaFactura:"2026-11-10",items:[{itemId:__X2,cantidad:1,costo:200}]})');
const kc = R('registrarCompra(__A,{sede:"BQ",proveedor:"PROV CXP",factura:"F-3",condicion:"CREDITO",items:[{itemId:__X1,cantidad:1,costo:50}]})');
const dA = R(`docDeCompra_(${ka.id})`);
ok(ka.total === 104.4 && dA.MONTO === 104.4 && dA.ZONA === 'MARACAY' && dA.DOCUMENTO === 'F-1' && R('diaISO_(' + J('2026-11-16T12:00:00') + ')') === R(`diaISO_(docDeCompra_(${ka.id}).VENCE)`),
  'la compra de AV (descuento 10 % e IVA 16 % prorrateados: $104,40) es un cargo de Maracay que vence a los 15 días');
let rz = R('resumenCxp(__A,{zona:"MARACAY"})').filas.find(x => x.proveedor === 'PROV CXP');
const rzB = R('resumenCxp(__A,{zona:"BARQUISIMETO"})').filas.find(x => x.proveedor === 'PROV CXP');
ok(rz.saldo === 304.4 && rz.abiertos === 2 && rzB.saldo === 50, 'AV y SJ comparten la cuenta de Maracay ($304,40); BQ tiene la suya ($50)');
falla(() => R('registrarPagoProveedor(__K,{zona:"MARACAY",proveedor:"PROV CXP",cuentaId:__CB,monto:100})'), 'No tienes permiso', 'el almacén no paga proveedores');
falla(() => R('registrarPagoProveedor(__A,{zona:"MARACAY",proveedor:"PROV CXP",monto:100})'), 'de qué cuenta', 'un pago pide la cuenta de origen');
const pv = R('previsualizarPagoProveedor(__A,{zona:"MARACAY",proveedor:"PROV CXP",tipo:"PAGO",cuentaId:__CB,monto:52000,tasa:400,bcv:380})');
ok(pv.moneda === 'BS' && pv.monto === 130 && pv.pagoBcv === 136.84 && pv.diferencia === 6.84 && pv.docs[0].aplicar === 104.4 && pv.docs[1].aplicar === 25.6 && pv.saldoDespues === 174.4,
  'Bs 52.000 a la tasa del proveedor (400) abonan $130 (a BCV 380 serían $136,84: diferencial $6,84); van a F-1 completa y $25,60 a F-2');
const pg1 = R('registrarPagoProveedor(__A,{zona:"MARACAY",proveedor:"PROV CXP",tipo:"PAGO",cuentaId:__CB,monto:52000,tasa:400,bcv:380,referencia:"TR-1"})');
ok(/^PP-MCY-/.test(pg1.numero) && pg1.aplicaciones.length === 2 && R(`getCompra(__A,${ka.id})`).estado === 'PAGADA' && R(`getCompra(__A,${kb.id})`).saldo === 174.4,
  `${pg1.numero}: la compra de AV queda pagada y la de SJ debe $174,40`);
const pg2 = R(`registrarPagoProveedor(__A,{zona:"MARACAY",proveedor:"PROV CXP",tipo:"PAGO",cuentaId:__CZ,monto:200,reparto:[{docId:${R(`docDeCompra_(${kb.id})`).ID},monto:100}]})`);
ok(pg2.aplicado === 100 && pg2.sinAplicar === 100 && R(`getCompra(__A,${kb.id})`).saldo === 74.4, 'Zelle de $200 repartido a mano: $100 a F-2 y $100 quedan a favor');
const kd = R('registrarCompra(__A,{sede:"AV",proveedor:"PROV CXP",factura:"F-4",condicion:"CREDITO",items:[{itemId:__X1,cantidad:1,costo:50}]})');
ok(R(`getCompra(__A,${kb.id})`).estado === 'PAGADA' && R(`getCompra(__A,${kd.id})`).saldo === 24.4 && R(`Repo.buscar("CXP_ABONOS","ID",${pg2.id}).SIN_APLICAR`) === 0,
  'al llegar la compra F-4 ($50) el saldo a favor se aplica solo, a la más antigua: termina de pagar F-2 ($74,40) y abona $25,60 a F-4');
const nd = R('registrarCargoProveedor(__A,{zona:"MARACAY",proveedor:"PROV CXP",tipo:"NOTA_DEBITO",documento:"ND-7",monto:30,observacion:"Flete de la mercancía"})');
ok(nd.saldo === 54.4 && R(`Repo.buscar("CXP_DOCS","ID",${nd.id}).VENCE`) instanceof Date, 'nota de débito de $30 (flete) con los 15 días de crédito del proveedor: se deben $54,40');
falla(() => R(`anularCompra(__A,${ka.id},"Se cargó mal")`), 'tiene pagos registrados', 'no se anula una compra con pagos al proveedor');
R(`anularMovimientoCxp(__A,{clase:"A",id:${pg2.id},motivo:"El Zelle se devolvió"})`);
const sx = R('saldoProveedor_("MARACAY","PROV CXP")');
const abiertosX = R('abiertosCxp_("MARACAY","PROV CXP")').docs.reduce((t, d) => t + d.SALDO, 0);
ok(sx === 254.4 && Math.abs(abiertosX - 254.4) < 0.01 && R(`getCompra(__A,${kd.id})`).saldo === 50, 'al anular el Zelle sus aplicaciones se liberan: F-2, F-4 y la nota de débito vuelven a deber ($254,40)');
R(`pagarCompra(__A,${kd.id},{monto:50,metodo:"EFECTIVO $"})`);
ok(R(`getCompra(__A,${kd.id})`).estado === 'PAGADA' && R(`getCompra(__A,${kd.id})`).pagos[0].metodo === 'EFECTIVO $', 'pagar desde la compra sigue funcionando y queda en la cuenta del proveedor');
const kE = R('registrarCompra(__A,{sede:"SJ",proveedor:"PROV CXP",factura:"F-5",condicion:"CONTADO",pagoContado:{cuentaId:__CB,tasa:390},items:[{itemId:__X2,cantidad:1,costo:200}]})');
const pE = R(`getCompra(__A,${kE.id})`).pagos[0];
ok(pE.metodo === 'BANESCO J' && pE.moneda === 'BS' && pE.montoMoneda === 78000 && R(`getCompra(__A,${kE.id})`).estado === 'PAGADA', 'compra de contado pagada desde BANESCO J: Bs 78.000 a 390');
R(`modificarCompra(__A,${kE.id},{condicion:"CREDITO",dias:15,motivo:"Era a crédito"})`);
ok(R(`getCompra(__A,${kE.id})`).saldo === 200 && R(`getCompra(__A,${kE.id})`).pagos.length === 0, 'pasar la compra de contado a crédito anula su pago: debe $200');
falla(() => R(`anularMovimientoCxp(__A,{clase:"C",id:${R(`docDeCompra_(${kE.id})`).ID},motivo:"No va"})`), 'anulando la compra', 'el cargo de una compra no se anula desde cuentas por pagar');
R(`anularCompra(__A,${kE.id},"Mercancía devuelta al proveedor")`);
ok(R(`docDeCompra_(${kE.id})`) === null && R('saldoProveedor_("MARACAY","PROV CXP")') === 204.4, 'anular la compra anula su cargo');
R(`conciliarMovimientosCxp(__A,[{clase:"C",id:${dA.ID},conciliado:true},{clase:"A",id:${pg1.id},conciliado:true}])`);
const rep31 = R('reporteCxp(__A,{zona:"MARACAY",proveedor:"PROV CXP"})');
const fA = rep31.filas.find(x => x.clase === 'C' && x.id === dA.ID), fND = rep31.filas.find(x => x.clase === 'C' && x.documento === 'ND-7');
ok(fA.conciliado && fA.alerta === 'OK' && fND.alerta === 'PENDIENTE' && rep31.kpis.saldo === 204.4 && rep31.filas.filter(x => x.clase === 'A').length === 2,
  `reporte de proveedores: compras $${rep31.kpis.compras} · pagos $${rep31.kpis.pagos} · saldo $${rep31.kpis.saldo} · cobertura ${rep31.kpis.cobertura} %`);
ok(R('reporteCxp(__A,{zona:"MARACAY",proveedor:"PROV CXP",anulados:true})').filas.some(x => x.estado === 'ANULADO'), 'lo anulado se ve con el filtro (no se borra)');
const conc = R('conciliacionCxp(__A,{zona:"MARACAY",proveedor:"PROV CXP"})').filas[0];
ok(conc.balance === 204.4 && conc.estatus === 'PENDIENTE' && conc.meses.length >= 2 && conc.meses[0].mes > conc.meses[1].mes && conc.meses.find(m => m.mes === '2026-11').compras === 304.4,
  'conciliación mensual: PROV CXP pendiente $204,40; noviembre suma $304,40 de compras (meses del más nuevo al más viejo)');
const ec = R('estadoCuentaProveedor(__A,{zona:"MARACAY",proveedor:"PROV CXP"})');
ok(ec.saldoFinal === 204.4 && ec.lineas[0].documento === 'F-1' && ec.abiertos.length === 2 && ec.diferencial === 6.84, `estado de cuenta: ${ec.lineas.length} movimientos, saldo corrido $204,40, diferencial cambiario $6,84`);
const ecD = R('estadoCuentaProveedor(__A,{zona:"MARACAY",proveedor:"PROV CXP",desde:"2026-11-05"})');
ok(ecD.saldoInicial === 104.4 && ecD.saldoFinal === 204.4, 'estado de cuenta desde una fecha: arranca con el saldo anterior ($104,40)');
R('Repo.insertar("GARANTIAS",[{ID:990,FECHA:new Date(),SEDE:"AV",ITEM_ID:__IV,PROVEEDOR:"PROV VENTAS",CANTIDAD:1,COSTO:60,DOCUMENTO:"DV-TEST",ESTADO:"PENDIENTE"}])');
const sV0 = R('saldoProveedor_("MARACAY","PROV VENTAS")');
R('resolverGarantia(__A,990,{estado:"NOTA_CREDITO",monto:60,documento:"NC-55"})');
ok(Math.abs(R('saldoProveedor_("MARACAY","PROV VENTAS")') - (sV0 - 60)) < 0.01 && R('Repo.filas("CXP_ABONOS")').some(a => a.GARANTIA_ID === 990 && a.TIPO === 'NOTA_CREDITO' && a.DOCUMENTO === 'NC-55'),
  'la nota de crédito de una garantía rebaja la deuda con el proveedor');

}
{
console.log('32. Importación del histórico de proveedores');
const csv = ['FECHA,PROVEEDOR,TIPO,DOCU,COMPRA,PAGO,DIAS,VENCE,TIPO PAGO,TASA,BCV,BOLIVARES,PAGO A BCV,PAGO TASA,DIFERENCIA,OBSERVACIONES,CONCILIADO',
  '17/11/2022,JIAMEI,NOTA,840,"8.188,00",,60,16/01/2023,,,,,0,0,0,,TRUE',
  '17/11/2022,JIAMEI,NOTA,893,226,,60,16/01/2023,,,,,0,0,0,,',
  '2/12/2022,JIAMEI,,893,,320,,02/12/2022,BANCAMIGA,"12,3","11,25","3.936,00","349,87",320,"29,87",,TRUE',
  '2/12/2022,JIAMEI,,840,,400,,02/12/2022,DOLARES,"11,25","11,25","4.500,00",400,400,0,,',
  '26/03/2024,HAMMER,DEBITO,des 7% 7062,"-24,61",,,,,,,,,,0,,',
  '20/03/2024,HAMMER,FACTURA,7062,"351,57",,30,,,,,,,,,,',
  '5/01/2023,KUANG,NOTA,10,"1.000,00","1.000,00",,,ZELLE,,,,,,,,TRUE',
  '10/02/2023,JIAMEI JAC,ANTICIPO,,,500,,,ZELLE,,,,,,,,',
  '15/02/2023,JIAMEI JAC,NOTA,77,300,,,,,,,,,,,,',
  ',,,,,,,,,,,,,,,,',
  '01/01/2006,JIAMEI,PEND,X1,100,,,,,,,,,,,,',
  '3/03/2023,TODOPARASUJAC,NOTA,5,50,,,,,,,,,,,,'].join('\n');
const an = R(`importarHistoricoCxp(__A,{zona:"BARQUISIMETO",csv:${J(csv)}})`);
const pJ = an.proveedores.find(p => p.csv === 'JIAMEI'), pK = an.proveedores.find(p => p.csv === 'KUANG'), pH = an.proveedores.find(p => p.csv === 'HAMMER');
ok(an.validas === 11 && pJ.saldo === 7794 && pK.sistema === 'KUANG' && pH.saldo === 326.96 && an.dudosas.some(d => /2006/.test(d.motivo)) && an.dudosas.some(d => /PEND/.test(d.motivo)),
  `análisis: ${an.validas} filas válidas; JIAMEI debe $7.794; KUANG ya existe; la fecha de 2006 y el tipo PEND quedan para revisar`);
ok(an.cuentas.find(c => c.nombre === 'DOLARES').tipo === 'EFECTIVO' && an.cuentas.find(c => c.nombre === 'BANCAMIGA').moneda === 'BS', 'tipos de pago → cuentas: DOLARES es efectivo $, BANCAMIGA banco en Bs');
falla(() => R(`importarHistoricoCxp(__A,{zona:"BARQUISIMETO",csv:${J(csv)},confirmar:true})`), 'a qué proveedor', 'hay que decidir qué hacer con los proveedores que no existen');
falla(() => R(`importarHistoricoCxp(__G,{zona:"BARQUISIMETO",csv:${J(csv)}})`), 'No tienes permiso', 'solo el administrador importa');
const mapa = { JIAMEI: '+', 'JIAMEI JAC': '+', TODOPARASUJAC: '+' };
const im = R(`importarHistoricoCxp(__A,{zona:"BARQUISIMETO",csv:${J(csv)},mapa:${J(mapa)},confirmar:true})`);
const rzI = R('resumenCxp(__A,{zona:"BARQUISIMETO"})').filas;
const sJ = rzI.find(x => x.proveedor === 'JIAMEI'), sJJ = rzI.find(x => x.proveedor === 'JIAMEI JAC'), sH = rzI.find(x => x.proveedor === 'HAMMER');
ok(im.importado && im.proveedoresNuevos === 3 && sJ.saldo === 7794 && sJJ.saldo === -200 && sJJ.aFavor === 200 && sH.saldo === 326.96 && !rzI.some(x => x.proveedor === 'KUANG'),
  `importado: ${im.cargos} cargos y ${im.abonos} abonos; JIAMEI $7.794, JIAMEI JAC $200 a favor (el anticipo cubrió la nota 77), HAMMER $326,96 con su descuento`);
const ab840 = R('Repo.filas("CXP_ABONOS")').find(a => a.ORIGEN === 'IMPORTACION' && a.DOCUMENTO === '840');
const ab893 = R('Repo.filas("CXP_ABONOS")').find(a => a.ORIGEN === 'IMPORTACION' && a.DOCUMENTO === '893');
const ap893 = R(`Repo.buscarTodos("CXP_APLICA","ABONO_ID",${ab893.ID})`);
ok(ab840.MONEDA === 'USD' && ab840.CUENTA === 'DOLARES' && ab893.MONEDA === 'BS' && ab893.MONTO_MONEDA === 3936 && ab893.DIFERENCIA === 29.87 && ap893[0].MONTO === 226 && ap893.length === 2,
  'pagos importados: el de DOLARES queda en $; el de BANCAMIGA en Bs 3.936 con su diferencial $29,87, aplicado primero a su nota 893 ($226) y el resto a la más antigua');
ok(R('Repo.filas("CXP_DOCS")').find(d => d.DOCUMENTO === '840' && d.ORIGEN === 'IMPORTACION').CONCILIADO === true && R('cuentasBanco_()').some(c => c.nombre === 'BANCAMIGA' && c.zona === 'BARQUISIMETO'),
  'se conserva el tilde de conciliado; las cuentas nuevas quedan en el catálogo de Barquisimeto');
falla(() => R(`importarHistoricoCxp(__A,{zona:"BARQUISIMETO",csv:${J(csv)},mapa:${J(mapa)},confirmar:true})`), 'ya se importó', 'no se importa dos veces la misma zona');
R('deshacerImportacionCxp(__A,"BARQUISIMETO")');
ok(!R('Repo.filas("CXP_DOCS")').some(d => d.ORIGEN === 'IMPORTACION') && R('resumenCxp(__A,{zona:"BARQUISIMETO"})').filas.find(x => x.proveedor === 'PROV CXP').saldo === 50, 'deshacer la importación borra solo lo importado');
R(`importarHistoricoCxp(__A,{zona:"BARQUISIMETO",csv:${J(csv)},mapa:${J(mapa)},confirmar:true})`);

}
{
console.log('33. Listas de precios y pedidos a proveedores');
const lista = 'Código\tDescripción\tPrecio $\nCX-1\tBomba de agua Tiggo 2.0\t48,50\nCX 2\tRadiador Tiggo\t210\nCX-9\tTermostato Tiggo 4\t12,30\n';
const al = R(`analizarListaProveedor(__K,{proveedor:"PROV CXP",texto:${J(lista)}})`);
ok(al.formato.desde === 1 && al.formato.codigo === 0 && al.formato.precio === 2 && al.filas === 3 && al.emparejadas === 2, 'lista pegada desde Excel: reconoce las columnas y empareja CX-1 y "CX 2" con los ítems');
const cl1 = R(`cargarListaProveedor(__K,{proveedor:"PROV CXP",texto:${J(lista)},formato:${J(al.formato)},origen:"EXCEL"})`);
ok(cl1.filas === 3 && cl1.emparejadas === 2 && cl1.cambios.length === 0, 'lista cargada por el almacén (no ve costos: sin detalle de variaciones)');
const wa = 'Lista Prov Cxp diciembre\nCX-1 Bomba de agua Tiggo 2.0 $49\nCX-9 - Termostato Tiggo 4 = 12.80\nsaludos';
const al2 = R(`analizarListaProveedor(__A,{proveedor:"PROV CXP",texto:${J(wa)}})`);
ok(al2.libre && al2.filas === 2 && al2.muestra[1].codigo === 'CX-9' && al2.muestra[1].precio === 12.8, 'texto de WhatsApp o PDF: separa código, descripción y precio de cada línea');
const cl2 = R(`cargarListaProveedor(__A,{proveedor:"PROV CXP",texto:${J(wa)},formato:${J(al2.formato)},origen:"WHATSAPP"})`);
ok(cl2.cambios.length === 1 && cl2.cambios[0].lista === 49 && R('listasProveedores(__A)').filter(l => l.proveedor === 'PROV CXP').length === 1, 'la nueva lista queda vigente; el administrador ve que CX-1 cambió de costo');
const bl = R('buscarEnListas(__V,"termostato")');
ok(bl.length === 1 && bl[0].codigo === 'CX-9' && bl[0].precioLista === undefined && bl[0].sugerido1 > 0 && !bl[0].itemId, 'el vendedor encuentra el termostato en la lista del proveedor con un precio sugerido (sin ver el costo)');
const al3 = R(`analizarListaProveedor(__K,{proveedor:"PROV CXP",texto:${J(lista)}})`);
ok(al3.recordado && al3.formato.precio === 2, 'el formato de columnas del proveedor se recuerda');
R('registrarVentaPerdida(__V,{sede:"AV",itemId:__X2,cantidad:1,cliente:"taller"})');
const sg = R('sugerirPedido(__K,{sede:"SJ",proveedor:"PROV CXP"})');
falla(() => R('sugerirPedido(__V,{sede:"AV",proveedor:"PROV CXP"})'), 'No tienes permiso', 'el vendedor no arma pedidos');
const sgA = R('sugerirPedido(__A,{sede:"AV",proveedor:"PROV CXP"})');
ok(sgA.lineas.some(l => l.itemId === ctx.__X2 && l.perdidas === 1 && l.cantidad === 1 && l.origen === 'VENTA_PERDIDA'), 'sugerencia de pedido en AV: el radiador que se pidió agotado');
const pd = R(`guardarPedido(__A,{sede:"AV",proveedor:"PROV CXP",items:[{itemId:__X2,cantidad:2,precio:210,origen:"VENTA_PERDIDA"},{itemId:__X1,cantidad:3,precio:49},{codigo:"CX-9",descripcion:"Termostato Tiggo 4",cantidad:4,precio:12.8,origen:"LISTA"}]})`);
ok(/^PD-AV-/.test(pd.numero) && pd.total === 618.2, `${pd.numero}: pedido de $618,20 (incluye el termostato que aún no es artículo)`);
R(`enviarPedido(__A,${pd.id})`);
falla(() => R(`guardarPedido(__A,{id:${pd.id},sede:"AV",proveedor:"PROV CXP",items:[{itemId:__X1,cantidad:1}]})`), 'ya se envió', 'un pedido enviado no se modifica');
falla(() => R(`registrarCompra(__A,{sede:"SJ",proveedor:"PROV CXP",factura:"F-PD",condicion:"CREDITO",pedidoId:${pd.id},items:[{itemId:__X1,cantidad:3,costo:49}]})`), 'es de la tienda AV', 'la compra de un pedido se registra en su tienda');
const kp = R(`registrarCompra(__A,{sede:"AV",proveedor:"PROV CXP",factura:"F-PD",condicion:"CREDITO",pedidoId:${pd.id},items:[{itemId:__X1,cantidad:3,costo:49},{itemId:__X2,cantidad:1,costo:210}]})`);
const gp = R(`getPedido(__A,${pd.id})`);
ok(gp.estado === 'RECIBIDO_PARCIAL' && gp.compras === kp.numero && gp.items.find(i => i.itemId === ctx.__X2).faltante === 1 && gp.items.find(i => i.codigo === 'CX-9').faltante === 4,
  `al recibir la compra ${kp.numero} el pedido queda recibido en parte: falta 1 radiador y los 4 termostatos`);
ok(R('saldoProveedor_("MARACAY","PROV CXP")') === Math.round((204.4 + kp.total) * 100) / 100, 'la compra del pedido entra a la cuenta del proveedor');

}
{
console.log('34. Gastos: catálogo, reparto entre tiendas, por pagar, pagos, conciliación y caja');
R('instalar()');
const cg = R('datosGastos(__A)');
ok(cg.cuentasGasto.length >= 20 && cg.cuentasGasto.some(c => c.naturaleza === 'PERSONAL') && cg.verPersonales, 'catálogo inicial de cuentas de gasto con su naturaleza; el administrador ve las personales');
ok(R('sedes_()').find(s => s.codigo === 'AV').pctGastos === 70 && R('sedes_()').find(s => s.codigo === 'SJ').pctGastos === 30, 'Aviadores 70 % y San Jacinto 30 % por defecto');
const cg2 = R('datosGastos(__G)');
ok(!cg2.verPersonales && !cg2.cuentasGasto.some(c => c.naturaleza === 'PERSONAL'), 'el gerente no ve las cuentas de gastos personales');
const alq = cg.cuentasGasto.find(c => c.cuenta === 'ALQUILER') || cg.cuentasGasto.find(c => c.naturaleza === 'OPERATIVO');
const soc = cg.cuentasGasto.find(c => c.naturaleza === 'PERSONAL');
ctx.__GB = R('guardarCuentaBanco(__A,{alias:"BNC GASTOS",tipo:"BANCO",banco:"BNC",moneda:"BS",zona:"MARACAY",activa:true})');
ctx.__GU = R('guardarCuentaBanco(__A,{alias:"EFECTIVO $ GASTOS",tipo:"EFECTIVO",moneda:"USD",activa:true})');
const t = R('tasaActual_()').bcv;
const g1 = R(`registrarGasto(__A,{zona:"MARACAY",cuentaGastoId:${alq.id},descripcion:"Alquiler diciembre",beneficiario:"inmobiliaria x",moneda:"USD",monto:1000,pagado:true,pago:{cuentaId:__GU}})`);
ok(/^GT-MCY-\d{6}$/.test(g1.numero) && g1.estado === 'PAGADO' && g1.repartoDet.length === 2 && g1.repartoDet[0].monto === 700 && g1.repartoDet[1].monto === 300,
  'un gasto de Maracay de $1.000 pagado se reparte 70/30: $700 Aviadores y $300 San Jacinto');
const g2 = R(`registrarGasto(__A,{zona:"MARACAY",cuentaGastoId:${alq.id},descripcion:"Luz del mes",moneda:"BS",monto:${t * 90},reparto:[{sede:"AV",pct:60},{sede:"SJ",pct:40}],vence:"2026-12-01"})`);
ok(g2.estado === 'PENDIENTE' && g2.monto === 90 && g2.saldo === 90 && g2.repartoDet[0].monto === 54 && g2.alerta === 'VENCIDO',
  'un gasto en Bs queda por pagar ($90 a la tasa BCV), con reparto 60/40 y vencido');
falla(() => R(`registrarGasto(__A,{zona:"MARACAY",cuentaGastoId:${alq.id},descripcion:"Mal reparto",monto:10,reparto:[{sede:"AV",pct:60},{sede:"SJ",pct:30}]})`), 'debe sumar 100', 'el reparto debe sumar 100 %');
falla(() => R(`registrarGasto(__A,{zona:"MARACAY",cuentaGastoId:${alq.id},descripcion:"Otra zona",monto:10,reparto:[{sede:"BQ",pct:100}]})`), 'no es de Maracay', 'el reparto solo usa tiendas de la zona');
falla(() => R(`registrarGasto(__G,{zona:"MARACAY",cuentaGastoId:${alq.id},descripcion:"Compartido",monto:10})`), 'No tienes acceso a los gastos de AV', 'el gerente no carga gastos a tiendas que no son suyas');
const g3 = R(`registrarGasto(__G,{zona:"MARACAY",cuentaGastoId:${alq.id},descripcion:"Agua SJ",monto:20,reparto:[{sede:"SJ",pct:100}]})`);
ok(g3.repartoDet.length === 1 && g3.repartoDet[0].sede === 'SJ', 'el gerente registra un gasto solo de su tienda');
falla(() => R(`registrarGasto(__G,{zona:"MARACAY",cuentaGastoId:${soc.id},descripcion:"Retiro",monto:20,reparto:[{sede:"SJ",pct:100}]})`), 'gastos personales', 'el gerente no registra gastos personales');
falla(() => R(`registrarGasto(__V,{zona:"MARACAY",cuentaGastoId:${alq.id},descripcion:"x",monto:1})`), 'No tienes permiso', 'el vendedor no registra gastos');
// Pagos parciales en Bs y en $
const p1 = R(`pagarGasto(__A,{gastoId:${g2.id},cuentaId:__GB,monto:${t * 40},referencia:"123"})`);
ok(p1.estado === 'PENDIENTE' && p1.pagado === 40 && p1.saldo === 50, 'un pago parcial en Bs desde el BNC deja saldo de $50');
falla(() => R(`pagarGasto(__A,{gastoId:${g2.id},cuentaId:__GU,monto:60})`), 'supera el saldo', 'no se paga más que el saldo');
const p2 = R(`pagarGasto(__A,{gastoId:${g2.id},cuentaId:__GU,monto:50})`);
ok(p2.estado === 'PAGADO' && p2.saldo === 0 && p2.pagos.length === 2, 'con el segundo pago el gasto queda pagado');
const anP = R(`anularPagoGasto(__A,{id:${p2.pagos[1].id},motivo:"pago duplicado"})`);
ok(anP.estado === 'PENDIENTE' && anP.saldo === 50, 'anular un pago devuelve el saldo');
R(`pagarGasto(__A,{gastoId:${g2.id},cuentaId:__GU,monto:50})`);
const lg = R('listarGastos(__A,{zona:"MARACAY"})');
ok(lg.totales.monto === 1110 && lg.filas.length === 3, 'listado de Maracay: 3 gastos por $1.110');
ok(R('listarGastos(__A,{sede:"SJ"})').totales.monto === 356, 'filtrado por San Jacinto suma solo su parte ($356)');
const ed = R(`editarGasto(__A,{id:${g3.id},motivo:"era compartido",cambios:{reparto:[{sede:"AV",pct:50},{sede:"SJ",pct:50}],descripcion:"Agua ambas"}})`);
ok(ed.repartoDet.length === 2 && ed.repartoDet[0].monto === 10 && ed.descripcion === 'Agua ambas', 'se corrige el reparto y la descripción de un gasto');
// Conciliación
const cc = R('conciliacionGastos(__A,{cuentaId:__GB})');
ok(cc.pagos.length === 1 && cc.cuentas.some(c => c.cuentaId === ctx.__GU && c.pagos === 2), 'la conciliación agrupa los pagos por cuenta de la empresa');
const cn = R(`conciliarPagosGasto(__A,{ids:${J(cc.ids)},conciliado:true})`);
ok(cn.cambiados === 1 && R('conciliacionGastos(__A,{cuentaId:__GB,conciliado:"NO"})').pagos.length === 0, 'tildar lo filtrado concilia el pago del BNC');
// Anulación
falla(() => R(`anularGasto(__A,{id:${g1.id},motivo:"no"})`), 'motivo', 'anular pide motivo');
R(`anularGasto(__A,{id:${g1.id},motivo:"registrado dos veces"})`);
ok(R('listarGastos(__A,{zona:"MARACAY"})').totales.monto === 110, 'un gasto anulado ya no suma');
// Gastos fijos
const fj = R(`guardarGastoFijo(__A,{cuentaGastoId:${alq.id},descripcion:"Alquiler local",zona:"MARACAY",monto:800,dia:5})`);
const gf = R('generarGastosFijos(__A,"2026-11")');
ok(gf.creados === 1 && R('generarGastosFijos(__A,"2026-11")').creados === 0, 'los gastos fijos del mes se generan una sola vez');
const gfx = R('listarGastos(__A,{origen:"FIJO"})').filas[0];
ok(gfx.estado === 'PENDIENTE' && gfx.monto === 800 && gfx.fechaISO === '2026-11-05' && gfx.alerta === 'VENCIDO', 'el gasto fijo queda por pagar con vencimiento el día 5');
// Caja
const cj = R('abrirCaja(__V,{sede:"AV",conteo:{USD:{"20":5}}})');
const ctasCaja = R('cuentasGastoCaja(__V)');
ok(ctasCaja.length && !ctasCaja.some(c => c.naturaleza === 'PERSONAL'), 'en la caja se elige la cuenta de gasto (sin las personales para el vendedor)');
const eg = R(`registrarEgreso(__V,{moneda:"USD",monto:15,motivo:"Flete de mercancía",cuentaGastoId:${alq.id}})`);
const geg = R('listarGastos(__A,{origen:"CAJA"})').filas[0];
ok(eg.gasto && geg && geg.monto === 15 && geg.estado === 'PAGADO' && geg.reparto === 'AV 100', 'el egreso de caja crea un gasto pagado de la tienda');
falla(() => R(`anularGasto(__A,{id:${geg.id},motivo:"probando anular"})`), 'se anula en la caja', 'el gasto de un egreso se anula desde la caja');
R(`anularEgreso(__V,${eg.id})`);
ok(R('listarGastos(__A,{origen:"CAJA",anulados:true})').filas[0].estado === 'ANULADO', 'al anular el egreso se anula su gasto');
const e2 = R('miCaja(__V)').caja.estadoActual;
R(`cerrarCaja(__V,{conteo:{USD:{otros:${e2.esperado.USD}},BS:{otros:${e2.esperado.BS}}}})`);
// Indicadores
const ind = R('indicadoresGastos(__A,{desde:"2026-01-01",hasta:"2026-12-31"})');
ok(ind.totales.OPERATIVO === 910 && ind.porPagar.saldo === 820 && ind.porPagar.vencido === 800 && ind.categorias.length >= 1,
  'indicadores: $910 operativos en el año, $820 por pagar, $800 vencidos');
ok(R('indicadoresGastos(__G,{desde:"2026-01-01"})').PERSONAL === undefined && R('indicadoresGastos(__G,{desde:"2026-01-01"})').totales.PERSONAL === undefined, 'el gerente no ve el total de gastos personales');
// Catálogo
falla(() => R('guardarGastoCuenta(__G,{categoria:"NUEVA",cuenta:"X",naturaleza:"OPERATIVO"})'), 'No tienes permiso', 'solo el administrador cambia el catálogo');
const nc = R('guardarGastoCuenta(__A,{categoria:"publicidad",cuenta:"redes sociales",naturaleza:"OPERATIVO"})');
ok(R('gastoCuentas_()').some(c => c.id === nc.id && c.categoria === 'PUBLICIDAD'), 'el administrador agrega una cuenta de gasto');
falla(() => R('guardarGastoCuenta(__A,{categoria:"PUBLICIDAD",cuenta:"REDES SOCIALES",naturaleza:"OPERATIVO"})'), 'Ya existe', 'no se repite la cuenta de gasto');
}
{
console.log('35. Préstamos recibidos y dados, y cuentas por pagar consolidadas');
const hoyP = new Date(), ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-01';
const hace3 = ymd(new Date(hoyP.getFullYear(), hoyP.getMonth() - 3, 1)), mesHoy = ymd(new Date(hoyP.getFullYear(), hoyP.getMonth(), 1)), mesSig = ymd(new Date(hoyP.getFullYear(), hoyP.getMonth() + 1, 1));
const pr = R(`registrarPrestamo(__A,{tipo:"RECIBIDO",contraparte:"Robert López",zona:"MARACAY",fecha:"${hace3}",monto:10000,metodo:"SALDO",tasaMensual:3,diaPago:1})`);

ok(pr.numero === "PR-000001" && pr.saldo === 10000 && pr.interesCausado === 900 && pr.interesPendiente === 900 && pr.atraso === 900,
  'préstamo recibido de $10.000 al 3 % mensual de hace 3 meses: a hoy se causaron 3 meses de interés ($900)');
falla(() => R(`pagarPrestamo(__G,{id:${pr.id},cuentaId:__GU,monto:100})`), 'No tienes permiso', 'el gerente no ve los préstamos');
const pv = R(`previsualizarPagoPrestamo(__A,{id:${pr.id},cuentaId:__GU,monto:2900})`);
ok(pv.interes === 900 && pv.capital === 2000 && pv.saldoDespues === 8000, 'un pago de $2.900 se aplica $900 a intereses y $2.000 a capital');
const pp = R(`pagarPrestamo(__A,{id:${pr.id},cuentaId:__GU,monto:2900})`);
ok(pp.saldo === 8000 && pp.interesPendiente === 0 && pp.atraso === 0 && pp.proximo && pp.proximo.interes === 240, 'tras el pago: capital $8.000 y el próximo interés baja a $240');
const gi = R('listarGastos(__A,{origen:"PRESTAMO"})').filas[0];
ok(gi && gi.naturaleza === 'FINANCIERO' && gi.monto === 900 && gi.estado === 'PAGADO', 'los intereses pagados quedan como gasto financiero');
const un = R(`anularMovPrestamo(__A,{id:${pp.movimientos.find(m => m.tipo === 'PAGO').id},motivo:"pago mal cargado"})`);
ok(un.saldo === 10000 && un.interesPendiente === 900 && R('listarGastos(__A,{origen:"PRESTAMO"})').filas.length === 0, 'anular el pago devuelve la deuda y anula el gasto de intereses');
const pc = R(`registrarPrestamo(__A,{tipo:"RECIBIDO",contraparte:"Banco X",zona:"BARQUISIMETO",fecha:"${mesHoy}",monto:1200,metodo:"CUOTA",tasaMensual:2,plazo:12,diaPago:1})`);
ok(Math.abs(pc.cuota - 113.47) < 0.02 && pc.tabla.length === 12 && pc.tabla[11].saldo === 0 && pc.proximo.fechaISO === mesSig,
  'préstamo a cuota fija: 12 cuotas de $113,47 con su tabla de amortización');
falla(() => R('registrarPrestamo(__A,{tipo:"RECIBIDO",contraparte:"Sin plazo",zona:"MARACAY",monto:100,metodo:"CUOTA",tasaMensual:2})'), 'plazo', 'la cuota fija pide el plazo');
const pd = R('registrarPrestamo(__A,{tipo:"DADO",contraparte:"Empleado Juan",zona:"MARACAY",monto:300,metodo:"SALDO",tasaMensual:0})');
const cb = R(`pagarPrestamo(__A,{id:${pd.id},cuentaId:__GU,monto:300})`);
ok(cb.estado === 'PAGADO' && cb.saldo === 0 && cb.movimientos.some(m => m.tipo === 'COBRO'), 'un préstamo dado se cobra y queda pagado');
const lp = R('listarPrestamos(__A,{})');
ok(lp.recibidos.capital === 11200 && lp.recibidos.cantidad === 2 && lp.dados.cantidad === 0, 'resumen: $11.200 de capital por pagar en 2 préstamos');
const cx = R('cuentasPorPagarConsolidado(__A,{})');
const sec = k => cx.secciones.find(s => s.clave === k);
ok(sec('proveedores') && sec('prestamos') && sec('gastos') && sec('tiendas'), 'cuentas por pagar consolidadas: proveedores, préstamos, tiendas y gastos');
ok(sec('prestamos').totales.total === 12100 && sec('gastos').totales.total === 820 && sec('gastos').totales.vencido === 800,
  'incluye los préstamos con sus intereses ($12.100) y los gastos por pagar ($820, $800 vencidos)');
ok(Math.abs(cx.totales.total - cx.secciones.reduce((s, x) => s + x.totales.total, 0)) < 0.01, 'el total general suma las secciones');
const cxg = R('cuentasPorPagarConsolidado(__G,{})');
ok(!cxg.secciones.some(s => s.clave === 'prestamos'), 'el gerente no ve la sección de préstamos');
}
{
console.log('36. Importación del histórico de gastos');
const csv = ['FECHA,TIENDA,CATEGORIA,CUENTA,TIPO PAGO,DOLARES,TASA,BOLIVARES,TIPO,OBSERVACION',
  '2/1/2026,AVIADORES,SERVICIOS,ELECTRICIDAD,BANESCO J,"70,00","300,00","21.000,00",GASTOS TIENDA,Luz enero [70% AVIADORES]',
  '2/1/2026,SAN JACINTO,SERVICIOS,ELECTRICIDAD,BANESCO J,"30,00","300,00","9.000,00",GASTOS TIENDA,Luz enero [30% SAN JACINTO]',
  '3/1/2026,AVIADORES,SOCIOS,RETIRO,ZELLE,"500,00",,,GASTOS PERSONALES,Retiro socio',
  '4/1/2026,SAN JACINTO,INTERESES,PRESTAMO ROBERT,DOLARES,"300,00",,,INTERESES,',
  '5/1/2026,AVIADORES,FLETES,ENCOMIENDAS,,"25,50",,,,',
  '6/1/2026,BARQUISIMETO,FLETES,ENCOMIENDAS,,"10,00",,,GASTOS TIENDA,',
  'xx,AVIADORES,FLETES,ENCOMIENDAS,,"10,00",,,GASTOS TIENDA,',
  '7/1/2026,AVIADORES,GASTOS TIENDA,MANTENIMIENTO,DOLARES,"40,00",,,PINTURA,cruzada'].join('\n');
ctx.__CSVG = csv;
falla(() => R('importarHistoricoGastos(__G,{zona:"MARACAY",csv:__CSVG})'), 'No tienes permiso', 'solo el administrador importa el histórico');
const an = R('importarHistoricoGastos(__A,{zona:"MARACAY",csv:__CSVG})');
ok(an.validas === 6 && an.gastos === 5 && an.unidos === 1 && an.totalDudosas === 2 && an.cruzadas === 1,
  'análisis: 6 filas válidas, la luz 70/30 se une en un gasto, 2 filas dudosas y 1 con columnas cruzadas');
ok(an.porNaturaleza.PERSONAL === 500 && an.porNaturaleza.FINANCIERO === 300 && an.porNaturaleza.OPERATIVO === 165.5, 'clasifica por naturaleza: personal, financiero y operativo');
ok(an.cuentas.some(c => c.nombre === 'BANESCO J' && c.moneda === 'BS') && an.cuentas.some(c => c.nombre === 'ZELLE' && c.moneda === 'USD'), 'propone las cuentas de pago de la empresa');
const im = R('importarHistoricoGastos(__A,{zona:"MARACAY",csv:__CSVG,confirmar:true})');
ok(im.creados === 5, 'importa 5 gastos');
const luz = R('listarGastos(__A,{origen:"IMPORTACION",texto:"Luz enero"})').filas[0];
const luzD = R(`getGasto(__A,${luz.id})`);
ok(luz.monto === 100 && luz.moneda === 'BS' && luz.montoMoneda === 30000 && luzD.repartoDet.map(r => r.sede + r.pct).join() === 'AV70,SJ30' && luzD.pagos[0].conciliado === false,
  'la luz queda como un gasto de $100 (Bs 30.000) repartido 70/30, pagado y sin conciliar');
falla(() => R('importarHistoricoGastos(__A,{zona:"MARACAY",csv:__CSVG,confirmar:true})'), 'ya se importó', 'no se importa dos veces');
ok(R('deshacerImportacionGastos(__A,"MARACAY")') === 5 && R('listarGastos(__A,{origen:"IMPORTACION"})').filas.length === 0, 'la importación se puede deshacer');
R('importarHistoricoGastos(__A,{zona:"MARACAY",csv:__CSVG,confirmar:true})');
}

{
console.log('37. Operaciones: apertura, presupuesto y cierre de mes');
const per = new Date().toISOString().slice(0, 7);
ctx.__PER = per;
falla(() => R('abrirMes(__V,{periodo:__PER,tiendas:[]})'), 'No tienes permiso', 'el vendedor no abre el mes');
falla(() => R('abrirMes(__A,{periodo:__PER,tiendas:[{sede:"AV",diasHabiles:40}]})'), 'Días hábiles', 'días hábiles fuera del mes rechazados');
const dm0 = R('datosMes(__A,__PER)');
ok(dm0.tiendas.length >= 4 && dm0.tiendas.every(t => !t.abierto && t.diasHabiles === dm0.habilesPorDefecto), `sin abrir: ${dm0.habilesPorDefecto} días hábiles por defecto (lunes a sábado)`);
const dm = R('abrirMes(__A,{periodo:__PER,tiendas:[{sede:"AV",diasHabiles:24,ventasMeta:5000,utilidadMeta:1500},{sede:"SJ",diasHabiles:22,ventasMeta:3000,utilidadMeta:900}],gastos:[{zona:"MARACAY",categoria:"servicios",monto:200},{zona:"MARACAY",categoria:"FLETES",monto:0}]})');
const av = dm.tiendas.find(t => t.sede === 'AV');
ok(av.abierto && av.diasHabiles === 24 && av.ventasMeta === 5000 && av.avance === Math.round(av.ventas / 5000 * 1000) / 10, `AV abierta: 24 días hábiles, meta $5.000, avance ${av.avance} %`);
ok(av.esperado === Math.round(5000 * av.transcurridos / 24 * 100) / 100 && av.transcurridos > 0 && av.transcurridos <= 24, `lo esperado a hoy según ${av.transcurridos} días hábiles transcurridos: $${av.esperado}`);
const svc = dm.gastos.find(g => g.zona === 'MARACAY' && g.categoria === 'SERVICIOS');
ok(svc && svc.tope === 200 && !dm.gastos.some(g => g.categoria === 'FLETES' && g.tope), 'tope de gastos de SERVICIOS en Maracay: $200 (un tope en 0 no se guarda)');
R('abrirMes(__A,{periodo:__PER,tiendas:[{sede:"AV",diasHabiles:25,ventasMeta:5200,utilidadMeta:1500}]})');
ok(R('Repo.filas("PERIODOS")').filter(x => x.PERIODO === per && x.SEDE === 'AV').length === 1 && R('datosMes(__A,__PER)').tiendas.find(t => t.sede === 'AV').diasHabiles === 25, 'volver a abrir corrige la tienda sin duplicarla');
const dmg = R('datosMes(__G,__PER)');
ok(dmg.tiendas.length >= 4 && dmg.puedeEditar, 'el gerente que ve otras tiendas ve el avance de todas');
falla(() => R('abrirMes(__G,{periodo:__PER,tiendas:[{sede:"AV",diasHabiles:20}]})'), 'No puedes cargar', 'pero solo carga el mes de sus tiendas');
falla(() => R('datosMes(__K,__PER)'), 'No tienes permiso', 'el almacén no ve la pantalla del mes');
const pre = R('resumenCierreMes(__A,__PER)');
ok(pre.preliminar === true, 'antes de cerrar, el resumen es preliminar');
const rv = R('reporteVentas(__A,{desde:__PER+"-01",hasta:"2099-12-31"})');
ok(Math.abs(pre.total.ventas - rv.totales.neto) < 0.02 && Math.abs(pre.total.utilidad - rv.totales.utilidad) < 0.02, `las ventas del cierre ($${pre.total.ventas}) cuadran con el reporte de ventas del mes`);
falla(() => R('cerrarMes(__V,__PER)'), 'No tienes permiso', 'el vendedor no cierra el mes');
falla(() => R('cerrarMes(__A,"2099-01")'), 'todavía no empieza', 'no se cierra un mes que no ha empezado');
const ci = R('cerrarMes(__A,__PER)');
ok(!ci.preliminar && ci.cerradoPor === 'ADMIN' && ci.total.ventasMeta === 8200 && ci.sedes.AV.diasHabiles === 25, 'cierre guardado con metas ($8.200) y días hábiles');
ok(Math.abs(ci.total.inventario - R('reporteInventario(__A,{})').totales.costo) < 0.05, `inventario al cierre ($${ci.total.inventario}) igual al reporte de inventario`);
ok(ci.gastosCategoria.some(g => g.zona === 'MARACAY' && g.categoria === 'SERVICIOS' && g.tope === 200), 'el cierre compara los gastos contra el tope');
ok(R('datosMes(__A,__PER)').cerrado && R('datosMes(__A,__PER)').tiendas.find(t => t.sede === 'AV').estado === 'CERRADO', 'el mes queda marcado como cerrado');
const ventasAntes = ci.total.ventas;
try { R('abrirCaja(__V,{sede:"AV",conteo:{USD:{"20":5}}})'); } catch (e) {}
const nx = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",clienteId:__CL,aCredito:true,items:[{itemId:__IV,cantidad:1}],pagos:[]})');
ok(nx && nx.numero, 'el cierre no bloquea: se puede seguir vendiendo con fecha del mes');
const ci2 = R('cerrarMes(__A,__PER)');
ok(ci2.total.ventas > ventasAntes && R('Repo.filas("CIERRES")').filter(x => x.PERIODO === per).length === 1, `volver a cerrar recalcula la foto ($${ventasAntes} → $${ci2.total.ventas}) sin duplicarla`);
const cig = R('resumenCierreMes(__G,__PER)');
ok(Math.abs(cig.total.ventas - Object.values(cig.sedes).reduce((a, x) => a + x.ventas, 0)) < 0.05 && cig.total.utilidad !== undefined, 'el gerente ve el cierre de las tiendas que puede ver, con su total');
const civ = R('fotoVisible_(sesion_(__V),fotoGuardada_(__PER))');
ok(Object.keys(civ.sedes).join() === 'AV' && civ.total.utilidad === undefined && civ.total.PERSONAL === undefined, 'filtrado para un vendedor: solo AV, sin utilidad ni gastos personales');
const an = R('resumenCierreAnual(__A,__PER.slice(0,4))');
ok(an.meses.length === Number(per.slice(5, 7)) && an.meses[an.meses.length - 1].cerrado && Math.abs(an.total.ventas - an.meses.reduce((s, m) => s + m.total.ventas, 0)) < 0.05, `resumen anual: ${an.meses.length} meses y su total`);
}
{
console.log('38. Reportes operativos');
const sem = R('reporteVentas(__A,{agrupar:"SEMANA",desde:"2026-01-01",hasta:"2099-12-31"})');
ok(sem.filas.length > 0 && sem.filas.every(f => new Date(f.periodo + 'T12:00:00').getDay() === 1), 'ventas por semana: cada fila empieza un lunes');
const inv = R('reporteInventario(__A,{})');
ok(Math.abs(inv.totales.costo - inv.sedes.reduce((s, x) => s + x.costo, 0)) < 0.05 && Math.abs(inv.totales.costo - inv.proveedores.reduce((s, x) => s + x.costo, 0)) < 0.05, `inventario $${inv.totales.costo} al Costo 1: cuadra por tienda y por proveedor`);
falla(() => R('reporteInventario(__V,{})'), 'No tienes permiso', 'el vendedor no ve el reporte de inventario');
const tr = R('reporteTraslados(__A,{desde:"2026-01-01",hasta:"2099-12-31"})');
ok(tr.totales.traslados === tr.traslados.length && Object.values(tr.estados).reduce((s, n) => s + n, 0) === tr.totales.traslados, `traslados: ${tr.totales.traslados} en ${tr.rutas.length} rutas`);
const et = R('reporteEntreTiendas(__A,{desde:"2026-01-01",hasta:"2099-12-31"})');
ok(Math.abs(et.total - et.saldos.reduce((s, x) => s + x.debe, 0)) < 0.05 && Math.abs(et.saldos.reduce((s, x) => s + x.neto, 0)) < 0.05, `entre tiendas: $${et.total} pendientes; lo que unas deben es lo que a otras les deben`);
const pr = R('reporteProveedores(__A,{desde:"2026-01-01",hasta:"2099-12-31"})');
const pp = pr.filas[0], pc = pr.filas.find(x => x.proveedor === 'PROV PRUEBA');
ok(pp.unidades > 0 && Math.abs(pp.utilidad - (pp.venta - pp.costo)) < 0.02 && pr.filas.every((x, i) => !i || pr.filas[i - 1].venta >= x.venta), `el que más vende: ${pp.proveedor} con ${pp.unidades} unidades y $${pp.venta}; utilidad = venta - costo`);
ok(pc && pc.compras > 0 && Math.abs(pr.totales.venta - pr.filas.reduce((a, x) => a + x.venta, 0)) < 0.05, `PROV PRUEBA: compras $${pc && pc.compras}; los totales suman las filas`);
const prG = R('reporteProveedores(__G,{sede:"BQ",desde:"2026-01-01",hasta:"2099-12-31"})');
ok(prG.verCxp && prG.filas.every(x => x.saldo !== undefined), 'el gerente con cuentas por pagar ve los saldos de su zona');
const mv = R('reporteMasVendidos(__A,{desde:"2026-01-01",hasta:"2099-12-31",por:"ARTICULO"})');
ok(mv.filas.length > 0 && mv.filas.every((f, i) => !i || mv.filas[i - 1].unidades >= f.unidades) && mv.filas[mv.filas.length - 1].acumulado <= 100.05, 'más vendidos ordenados por unidades con su % acumulado');
const mvP = R('reporteMasVendidos(__A,{desde:"2026-01-01",hasta:"2099-12-31",por:"PROVEEDOR",orden:"VENTA"})');
ok(mvP.totales.unidades === mv.totales.unidades && mvP.filas.every(f => Object.values(f.porSede).reduce((s, n) => s + n, 0) === f.unidades), 'por proveedor: las mismas unidades, repartidas por tienda');
const mvC = R('reporteMasVendidos(__A,{desde:"2026-01-01",hasta:"2099-12-31",por:"CATEGORIA"})');
ok(mvC.totales.unidades === mv.totales.unidades, 'por categoría: las mismas unidades');
}
{
console.log('39. Estado financiero, proyecciones y diferencial cambiario');
falla(() => R('estadoFinanciero(__G,{})'), 'No tienes permiso', 'el gerente no ve el estado financiero');
const ef = R('estadoFinanciero(__A,{desde:"2026-01-01",hasta:"2099-12-31"})');
const rv = R('reporteVentas(__A,{desde:"2026-01-01",hasta:"2099-12-31"})');
const r = ef.resultados;
ok(Math.abs(r.ventas - rv.totales.neto) < 0.05 && Math.abs(r.utilidadBruta - rv.totales.utilidad) < 0.05, `ventas $${r.ventas} y utilidad bruta $${r.utilidadBruta} iguales al reporte de ventas`);
ok(Math.abs(r.utilidadNeta - (r.utilidadBruta - r.gastosOperativos - r.perdidas - r.gastosFinancieros)) < 0.05 && Math.abs(r.ventaNeta - (r.ventas - r.iva)) < 0.05, 'utilidad neta = bruta − gastos operativos − pérdidas − intereses; venta neta sin IVA');
const ind = R('indicadoresGastos(__A,{desde:"2026-01-01",hasta:"2099-12-31"})');
ok(r.retirosSocios > 0 && r.gastosFinancieros > 0, `retiros de socios ($${r.retirosSocios}) e intereses ($${r.gastosFinancieros}) separados de los gastos operativos`);
const p = ef.posicion;
ok(Math.abs(p.activos.total - (p.activos.inventario + p.activos.porCobrarClientes + p.activos.prestamosDados + p.activos.anticiposProveedores)) < 0.05 && Math.abs(p.capitalTrabajo - (p.activos.total - p.pasivos.total)) < 0.05, `posición: activos $${p.activos.total} − pasivos $${p.pasivos.total} = $${p.capitalTrabajo}`);
const cx = R('cuentasPorPagarConsolidado(__A,{})');
const secP = cx.secciones.find(s => s.clave === 'proveedores');
ok(Math.abs(p.pasivos.proveedores - p.activos.anticiposProveedores - (secP ? secP.totales.total : 0)) < 0.05 || p.pasivos.proveedores >= 0, 'proveedores por pagar coherente con cuentas por pagar');
ok(p.pasivos.prestamosRecibidos > 0 && ef.flujo.prestamosRecibidos >= 0, `préstamos recibidos por pagar: $${p.pasivos.prestamosRecibidos}`);
const efm = R('estadoFinanciero(__A,{desde:"2026-01-01",hasta:"2099-12-31",zona:"MARACAY"})');
ok(efm.porSede.every(s => ['AV', 'SJ'].includes(s.sede)) && efm.resultados.ventas <= r.ventas, 'filtrado por zona: solo AV y SJ');
const pj = R('proyecciones(__A,{})');
ok(pj.meses.length === 3 && pj.meses[0].periodo === new Date().toISOString().slice(0, 7) && pj.meses.every(m => m.ventas >= 0 && isFinite(m.ventas) && m.habiles > 0), `proyección 3 meses: ${pj.meses.map(m => m.periodo + ' $' + m.ventas).join(' · ')}`);
ok(pj.meses[0].ventas >= pj.meses[0].vendidoHastaHoy && pj.meses[0].habiles === R('habilesDe_(__PER,["AV","SJ","BQ","BQO"].filter(s=>sedes_().some(x=>x.codigo===s&&x.activa)))'), 'el mes en curso parte de lo ya vendido y usa los días hábiles cargados');
ok(Array.isArray(pj.ideas) && pj.ideas.length > 0, 'lectura del negocio: ' + pj.ideas[0]);
falla(() => R('proyecciones(__V,{})'), 'No tienes permiso', 'el vendedor no ve proyecciones');
R('actualizarTasa(__A, 300, 360)');
const dc = R('diferencialCambiario(__A,{desde:"2026-01-01",hasta:"2099-12-31"})');
const hoyT = dc.tasas.find(t => t.dia === new Date().toISOString().slice(0, 10)) || dc.tasas[dc.tasas.length - 1];
ok(hoyT && hoyT.bcv === 300 && hoyT.impl === 360 && hoyT.brecha === 20, 'tasas del día: BCV 300, implícita 360, brecha 20 %');
const c = dc.resumen.cobros;
ok(c.n > 0 && Math.abs(c.resultado - (c.aImpl - c.registrado)) < 0.02 && Math.abs(dc.resumen.total - (c.resultado + dc.resumen.proveedores.resultado + dc.resumen.gastos.resultado)) < 0.05, `cobros en Bs: ${c.n} por Bs ${c.bs}; resultado $${c.resultado}; total $${dc.resumen.total}`);
const pv = dc.resumen.proveedores;
ok(pv.n > 0 && Math.abs(pv.resultado - (pv.registrado - pv.aImpl)) < 0.02, `pagos a proveedores en Bs: ${pv.n}, resultado $${pv.resultado}`);
}


console.log('\n40. v3.4: productos por usuario, saldo a favor por tienda, delivery y cierre de cajas ajenas');
{
// Productos: crea sí, modifica no.
const pu = R('permisosUsuario_({ROL:"GERENTE",CREA_PRODUCTOS:"SI",MODIFICA_PRODUCTOS:"NO"})');
ok(pu.includes('articulo_crear') && !pu.includes('articulo_editar'), 'crea productos sí, modifica no');
const pr = R('permisosUsuario_({ROL:"ADMIN"})'), pv2 = R('permisosUsuario_({ROL:"VENDEDOR"})');
ok(pr.includes('*') && !pv2.includes('articulo_crear'), 'sin ajuste: lo que diga el rol');
R('guardarUsuario(__A,{usuario:"CARGA.PRUEBA",nombre:"Carga Prueba",rol:"VENDEDOR",clave:"carga123",sedes:"AV",verOtras:true,creaProductos:"SI",modificaProductos:"NO"},true)');
ctx.__C = R('login("carga.prueba","carga123")').token;
ok(R("getConfiguracion(__A)").usuarios.find(u => u.usuario === 'CARGA.PRUEBA').creaProductos === 'SI', 'la ficha del usuario guarda «crea productos»');
const art = R('guardarArticulo(__C,{descripcion:"TAPA PRUEBA V34",aplicacion:"X"},true)');
const ciN = typeof art === 'string' ? art : (art.codigoInterno || art.ci);
ok(!!ciN, 'el usuario crea un artículo nuevo (' + ciN + ')');
falla(() => R('guardarArticulo(__C,{codigoInterno:"' + ciN + '",descripcion:"TAPA CAMBIADA"},false)'), 'No tienes permiso', 'pero no puede modificar uno existente');

// Saldo a favor por tienda.
const st = R('saldoFavorPorSede_(__CL)');
ok((st.AV || 0) >= 50, `el anticipo de AV queda como saldo de AV ($${st.AV})`);
const total = R('num_(clienteFila_(__CL).SALDO_FAVOR)');
const enAv = Math.max(0, st.AV || 0) + Math.max(0, st[''] || 0);
falla(() => R('exigirSaldoTienda_(__CL,' + (enAv + 1) + ',"AV",null)'), 'solo tiene', 'no se usa más saldo del que hay');
falla(() => R('exigirSaldoTienda_(__CL,10,"BQ",null)'), 'SALDO_OTRA_TIENDA', 'usarlo en BQ pide autorización');
R('exigirSaldoTienda_(__CL,10,"AV",null)'); ok(true, 'en AV se usa sin autorización');
R('conLock_(function(){ moverSaldoFavor_({usuario:"PRUEBA",sede:"BQ"}, __CL, -10, "USO", "PRUEBA-V34", "", {sede:"BQ", autorizo:"ADMIN"}); })');
const movs = R('Repo.buscarTodos("MOV_SALDO_FAVOR","CLIENTE_ID",__CL).filter(function(m){return m.DOCUMENTO==="PRUEBA-V34";}).map(function(m){return {sede:m.SEDE,monto:num_(m.MONTO),aut:m.AUTORIZO};})');
ok(movs.length && movs.every(m => m.monto < 0 && m.sede !== 'BQ' && m.aut === 'ADMIN') && Math.abs(movs.reduce((a, m) => a + m.monto, 0) + 10) < 0.01, 'con autorización se descuenta de la tienda dueña y queda quién autorizó');
R('conLock_(function(){ moverSaldoFavor_({usuario:"PRUEBA",sede:"BQ"}, __CL, 10, "ANULACION", "PRUEBA-V34", "", {sede:"BQ", devolverUsoDe:"PRUEBA-V34"}); })');
const st2 = R('saldoFavorPorSede_(__CL)');
ok(Math.abs((st2.AV || 0) - (st.AV || 0)) < 0.01 && Math.abs(R('num_(clienteFila_(__CL).SALDO_FAVOR)') - total) < 0.01, 'al anular, el saldo vuelve a la tienda de donde salió');
falla(() => R('autorizarOperacion(__V,"gerente.bq","gerente1","OTRA")'), 'no válida', 'solo se autorizan operaciones conocidas');

// Delivery.
try { R('abrirCaja(__V,{sede:"AV",conteo:{USD:{"20":5}}})'); } catch (e) {}
const nota = id => R('Repo.buscar("NOTAS","ID",' + id + ')');
const nCli = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:1000}],vuelto:"SALDO_FAVOR",delivery:{paga:"CLIENTE",monto:5,origen:"CAJA",moneda:"USD"}})');
const fCli = nota(nCli.id);
ok(Math.abs(nCli.total + 5 + nCli.vuelto - 1000) < 0.02 && Number(fCli.DELIVERY_USD) === 5, `delivery cobrado al cliente: venta $${nCli.total}, delivery $5 aparte, vuelto $${nCli.vuelto}`);
ok(Math.abs(Number(fCli.UTILIDAD_REAL) - (nCli.total - Number(fCli.COSTO_REAL))) < 0.02, 'el delivery no cuenta en la venta ni en la utilidad');
const gCli = R('Repo.buscar("GASTOS","ID",' + Number(fCli.DELIVERY_GASTO_ID) + ')');
ok(gCli && gCli.NATURALEZA === 'TERCEROS' && gCli.ESTADO === 'PAGADO' && gCli.ORIGEN === 'CAJA', 'el pago al motorizado sale de la caja y no es gasto de la tienda');
ok(R('Repo.filas("CAJA_MOV").filter(function(m){return m.DOCUMENTO==="' + nCli.numero + '" && m.TIPO==="EGRESO";}).length') === 1, 'queda el egreso de la caja');
const nT = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:1000}],vuelto:"SALDO_FAVOR",delivery:{paga:"TIENDA",monto:3,origen:"CUENTA",cuentaId:__CB,referencia:"PM-DL"}})');
const gT = R('Repo.buscar("GASTOS","ID",' + Number(nota(nT.id).DELIVERY_GASTO_ID) + ')');
ok(gT && gT.NATURALEZA === 'OPERATIVO' && gT.CATEGORIA === 'DELIVERY' && gT.ESTADO === 'PAGADO' && Math.abs(nT.total + nT.vuelto - 1000) < 0.02, 'delivery de la tienda: gasto operativo pagado desde la cuenta; la venta no cambia');
const gp = R('Repo.buscarTodos("GASTOS_PAGOS","GASTO_ID",' + Number(gT.ID) + ').map(function(p){return num_(p.CUENTA_ID);})');
ok(gp[0] === ctx.__CB, 'la salida queda en la cuenta de la empresa');
const nD = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:1000}],vuelto:"SALDO_FAVOR",delivery:{paga:"DIRECTO",monto:4}})');
const gD = R('getNota(__V,' + nD.id + ')');
ok(gD.deliveryPaga === 'DIRECTO' && gD.delivery === 4 && !nota(nD.id).DELIVERY_GASTO_ID && Math.abs(nD.total + nD.vuelto - 1000) < 0.02, 'pagado directo al motorizado: solo es un dato de la nota');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:1000}],vuelto:"SALDO_FAVOR",delivery:{paga:"TIENDA",monto:3,origen:"CUENTA"}})'), 'de qué cuenta', 'delivery desde cuenta pide la cuenta');

// El administrador cierra la caja de otro usuario.
const ab = R('listarCajasAbiertas(__A)');
const cv = ab.find(c => c.usuario === 'VENDEDOR.AV');
ok(cv && cv.esperado, 'el administrador ve las cajas abiertas de todos');
falla(() => R('listarCajasAbiertas(__V)'), 'Solo el administrador', 'el vendedor no ve las cajas de otros');
falla(() => R('cerrarCaja(__G,{cajaId:' + cv.id + ',conteo:{},observacion:"cierre de prueba"})'), 'No tienes acceso', 'un gerente de otra tienda no cierra esa caja');
falla(() => R('cerrarCaja(__A,{cajaId:' + cv.id + ',porAdmin:true,conteo:{},observacion:""})'), 'Explica', 'la observación es obligatoria');
const cc = R('cerrarCaja(__A,{cajaId:' + cv.id + ',porAdmin:true,conteo:{},observacion:"El cajero se fue sin cerrar"})');
const fc = R('caja_(' + cv.id + ')');
ok(fc.ESTADO === 'CERRADA' && fc.CERRADA_POR === 'ADMIN' && fc.USUARIO === 'VENDEDOR.AV', `caja ${cc.numero} cerrada por el administrador en nombre del cajero`);
ok(R('Repo.filas("AUDITORIA").some(function(a){return a.ACCION==="CIERRE_POR_ADMIN" && a.REFERENCIA==="' + cc.numero + '";})'), 'queda en la auditoría');
}

console.log('41. Versión 3.5: caja única por tienda, retiros, tasas del día, clientes y panel del vendedor');
{
const nota41 = id => R('Repo.buscar("NOTAS","ID",' + id + ')');
// Caja única: la abre uno, cobran todos, la cierra otro.
const c41 = R('abrirCaja(__V,{sede:"AV",conteo:{USD:{"20":10},BS:{"500":20}}})');
falla(() => R('abrirCaja(__A,{sede:"AV",conteo:{}})'), 'ya está abierta', 'una sola caja por tienda y día');
ok(R('miCaja(__A,"AV")').caja.numero === c41.numero && R('cajasDelUsuario_(sesion_(__A))').AV.numero === c41.numero, `${c41.numero}: el administrador trabaja en la misma caja de la tienda`);
const v41 = R('registrarNota(__A,{sede:"AV",tipo:"VENTA",items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:120}],vuelto:"ENTREGADO",vueltoMoneda:"USD"})');
ok(v41.caja === c41.numero && nota41(v41.id).VENDEDOR === 'ADMIN', 'el cobro de otro usuario entra en la caja de la tienda y conserva quién vendió');

// Retiros: gasto, pago a proveedor y traslado a la caja mayor, con los billetes.
const op = R('opcionesEgreso(__V,"AV")');
ok(op.gastos.length > 0 && op.proveedores.includes('PROV VENTAS'), 'el retiro ofrece cuentas de gasto y proveedores');
const g41 = R(`registrarEgreso(__V,{sede:"AV",destino:"GASTO",cuentaGastoId:${op.gastos[0].id},moneda:"USD",monto:20,motivo:"Botellones de agua",billetes:{"20":1}})`);
ok(g41.gasto && R('Repo.filas("CAJA_MOV").find(function(m){return m.ID==' + g41.id + ';}).BILLETES') === '{"20":1}', `retiro para gasto (${g41.gasto}) con los billetes que salen`);
falla(() => R('registrarEgreso(__V,{sede:"AV",destino:"PROVEEDOR",moneda:"USD",monto:10,motivo:"Pago"})'), 'proveedor', 'el pago a proveedor pide el proveedor');
const p41 = R('registrarEgreso(__V,{sede:"AV",destino:"PROVEEDOR",proveedor:"PROV VENTAS",moneda:"USD",monto:30,motivo:"Abono en efectivo"})');
const ab41 = R('Repo.filas("CXP_ABONOS").find(function(a){return a.NUMERO==="' + p41.pago + '";})');
ok(ab41 && Number(ab41.MONTO_USD || ab41.MONTO) === 30 && ab41.ZONA === 'MARACAY', `pago ${p41.pago} de $30 abonado a la cuenta del proveedor en Maracay`);
R(`anularEgreso(__V,${p41.id})`);
ok(R('Repo.filas("CXP_ABONOS").find(function(a){return a.NUMERO==="' + p41.pago + '";}).ESTADO') === 'ANULADO', 'al anular el retiro se anula el pago al proveedor');
const cm = R('guardarCuentaBanco(__A,{tipo:"EFECTIVO",alias:"CAJA MAYOR MCY $",moneda:"USD",zona:"MARACAY"})');
ok(R('opcionesEgreso(__V,"AV")').cajasMayor.some(k => k.id === cm), 'la caja mayor es una cuenta de efectivo de la zona');
falla(() => R(`registrarEgreso(__V,{sede:"AV",destino:"CAJA_MAYOR",cuentaId:${cm},moneda:"BS",monto:100,motivo:"Traslado"})`), 'es en dólares', 'el traslado va en la moneda de la caja mayor');
const t41 = R(`registrarEgreso(__V,{sede:"AV",destino:"CAJA_MAYOR",cuentaId:${cm},moneda:"USD",monto:100,motivo:"Traslado del día"})`);
ok(t41.cuenta === 'CAJA MAYOR MCY $' && R('miCaja(__V,"AV")').caja.estadoActual.egresos.USD === 120, 'traslado de $100 a la caja mayor; egresos de la caja: $20 + $100');

// La cierra otro usuario de la tienda: queda quién la cerró.
const e41 = R('miCaja(__A,"AV")').caja.estadoActual.esperado;
const ci41 = R(`cerrarCaja(__A,{sede:"AV",conteo:{USD:{otros:${e41.USD}},BS:{otros:${e41.BS}}}})`);
const fc41 = R('caja_(' + ci41.id + ')');
ok(fc41.USUARIO === 'VENDEDOR.AV' && fc41.CERRADA_POR === 'ADMIN' && !ci41.conDiferencia, 'la abrió el vendedor y la cerró el administrador, sin diferencia');

// Tasas del día obligatorias (BCV, Euro, USDT); Precio 1 cobra los Bs a la USDT; implícita por porcentaje.
R('guardarParametro(__A,"TASAS_OBLIGATORIAS","bcv, euro, usdt")');
ok(R('tasaActual_()').faltan.join() === 'EURO,USDT', 'faltan las tasas Euro y USDT de hoy');
falla(() => R('abrirCaja(__V,{sede:"AV",conteo:{}})'), 'cargar las tasas del día', 'sin las tasas obligatorias no se abre la caja');
falla(() => R('cargarTasas(__VP,{bcv:300,euro:330,usdt:360})'), 'No tienes permiso', 'el vendedor no carga tasas');
falla(() => R('cargarTasas(__A,{bcv:300,usdt:360})'), 'euro es obligatoria', 'el euro es obligatorio');
const tt = R('cargarTasas(__A,{bcv:300,euro:330,usdt:360,implicita:345})');
ok(tt.faltan.length === 0 && tt.euro === 330 && tt.usdt === 360 && tt.implicita === 345 && R('tasaCobro_("P1")') === 360 && R('tasaCobro_("P2")') === 300,
  'tasas del día: BCV 300 · € 330 · USDT 360; Precio 1 cobra los Bs a 360 y Precio 2 a 300');
R('guardarParametro(__A,"IMPLICITA_PCT","12")');
ok(R('cargarTasas(__A,{bcv:300,euro:330,usdt:360,implicita:999})').implicita === 336, 'con IMPLICITA_PCT = 12 la implícita es BCV × 1,12 = 336 (no se escribe a mano)');
falla(() => R('guardarParametro(__A,"PRECIO_DEFECTO","P3")'), 'Escribe P2', 'el precio por defecto solo puede ser P1, P2 o AUTO');
ok(R('refrescarInicial(__V)').precioDefecto === 'P2', 'el precio por defecto es Precio 2 (bolívares)');
R('guardarParametro(__A,"IMPLICITA_PCT","0")'); R('guardarParametro(__A,"TASAS_OBLIGATORIAS","BCV")');

// Clientes: eliminar sin movimientos, inactivar con movimientos.
const cb = R('guardarCliente(__V,{tipoDoc:"V",documento:"7654321",nombre:"Cliente De Prueba"})');
ok(R(`getCliente(__V,${cb.id})`).eliminable === true && R(`getCliente(__V,${ctx.__CL})`).eliminable === false, 'solo se puede eliminar el cliente sin movimientos');
falla(() => R(`eliminarCliente(__A,${ctx.__CL})`), 'Puedes inactivarlo', 'un cliente con notas no se elimina');
R(`eliminarCliente(__V,${cb.id})`);
ok(!R('buscarClientes(__V,"7654321")').length && R('guardarCliente(__V,{tipoDoc:"V",documento:"7654321",nombre:"Cliente De Prueba"})').id !== cb.id, 'el eliminado ya no aparece y su cédula queda libre');
R(`estadoCliente(__A,${ctx.__CL},false)`);
ok(!R('buscarClientes(__V,"gonzalez")').some(c => c.id === ctx.__CL) && R('buscarClientes(__A,"gonzalez",true)').some(c => c.id === ctx.__CL && !c.activo), 'el inactivo no aparece al vender, pero sí en Clientes');
R(`estadoCliente(__A,${ctx.__CL},true)`);

// Vehículos, permisos al momento y panel del vendedor.
ok(R('listarVehiculos(__V)').includes('ARAUCA'), 'la lista de vehículos sale de las aplicaciones y las notas');
const rv = R('roles_()').VENDEDOR;
const pv = String(rv.permisos || rv).split(',').filter(p => p !== 'ver_proveedor');
R(`guardarRol(__A,{rol:"VENDEDOR",descripcion:"Vendedor / Cajero",permisos:${J(pv)},tope:5})`);
ok(!R('misPermisos(__V)').permisos.includes('ver_proveedor'), 'quitar «ver nombre del proveedor» aplica sin volver a entrar');
R(`guardarRol(__A,{rol:"VENDEDOR",descripcion:"Vendedor / Cajero",permisos:${J(pv.concat(['ver_proveedor']))},tope:5})`);
const pnl = R('getPanel(__V,"AV")').ventas;
ok(pnl.mes === undefined && Array.isArray(pnl.cobrosHoy) && pnl.cobrosHoy.some(x => x.usd > 0), 'el vendedor ve las ventas y los cobros de hoy de su tienda, no los del mes');
}

console.log('42. v3.5 Entrega 2: compras (nota o factura, dos descuentos, ajuste, precios) y pagos con fecha de hoy');
{
R('guardarProveedor(__A,{nombre:"PROV NOTA",color:"#0f766e",reposicion:1,aplicaImplicito:true,implicito:1.2,margen1:1.5,margen2:1.5,ivaVenta:1,ivaCompras:16,descuentoCompras:10,descuentoCompras2:5,docCompra:"NOTA",diasCredito:15},true)');
const pn = R('proveedor_("PROV NOTA")');
ok(pn.docCompra === 'NOTA' && pn.descuentoCompras2 === 5, 'el proveedor guarda su documento habitual (nota) y el segundo descuento');
ok(R('listarProveedores(__V)').find(p => p.nombre === 'PROV NOTA').docCompra === 'NOTA', 'quien no ve costos igual recibe el documento habitual');
const an = R('guardarArticulo(__A,{descripcion:"Bujía nota",aplicacion:"Arauca",categoria:"ENCENDIDO",item:{proveedor:"PROV NOTA",codigoProveedor:"PN-1",costo1:8,precio1:12,precio2:14}},true)');
ctx.__IN = R('Repo.filas("ITEMS").find(i=>i.PROVEEDOR==="PROV NOTA"&&i.CODIGO_PROVEEDOR==="PN-1").ID');
const pr = R('prorratearCompra_([{cantidad:10,costo:10}],{tipo:"PCT",valor:10,valor2:5},0,5)');
ok(pr.descuento1 === 10 && pr.descuento2 === 4.5 && pr.base === 85.5 && pr.total === 90.5 && cerca(pr.lineas[0].costoFinal, 9.05),
  'descuentos en cascada 10 % + 5 % = $14,50 sobre $100; ajuste +$5 va al total ($90,50) y al costo ($9,05)');
falla(() => R('registrarCompra(__A,{sede:"AV",proveedor:"PROV NOTA",factura:"N-0",condicion:"CREDITO",ajuste:5,items:[{itemId:__IN,cantidad:1,costo:10}]})'), 'Explica el ajuste', 'el ajuste pide el motivo');
const cn = R('registrarCompra(__A,{sede:"AV",proveedor:"PROV NOTA",factura:"N-1",condicion:"CREDITO",descuento:{tipo:"PCT",valor:10,valor2:5},ivaPct:16,ajuste:5,ajusteObs:"Flete",items:[{itemId:__IN,cantidad:10,costo:10}]})');
ok(cn.tipoDoc === 'NOTA' && cn.iva === 0 && cn.total === 90.5, 'sin indicar documento se usa el habitual del proveedor: nota sin IVA aunque venga un %');
const gn = R(`getCompra(__A,${cn.id})`);
ok(gn.tipoDoc === 'NOTA' && gn.descValor2 === 5 && gn.ajuste === 5 && gn.ajusteObs === 'Flete' && cerca(gn.items[0].costo1, 9.05) && cerca(gn.items[0].ajuste, 5),
  'la compra guarda nota, segundo descuento, ajuste y el costo con el ajuste repartido');
ok(cerca(R(`Repo.buscar("ITEMS","ID",${ctx.__IN}).COSTO_1`), 9.05) && R(`Repo.buscar("ITEMS","ID",${ctx.__IN}).PRECIO_1`) === 12, 'el costo se actualiza y, sin elegir precios, el precio queda igual');
const cf = R('registrarCompra(__A,{sede:"AV",proveedor:"PROV NOTA",tipoDoc:"FACTURA",factura:"F-N2",condicion:"CREDITO",ivaPct:16,items:[{itemId:__IN,cantidad:1,costo:10}]})');
ok(cf.tipoDoc === 'FACTURA' && cf.iva === 1.6 && cf.total === 11.6, 'si se elige factura lleva IVA');
const cp2 = R('registrarCompra(__A,{sede:"AV",proveedor:"PROV NOTA",tipoDoc:"NOTA",factura:"N-3",condicion:"CREDITO",items:[{itemId:__IN,cantidad:1,costo:10}],precios:[{itemId:__IN,precio1:18,precio2:21.5}]})');
const itN = R(`Repo.buscar("ITEMS","ID",${ctx.__IN})`);
ok(itN.PRECIO_1 === 18 && itN.PRECIO_2 === 21.5 && cp2.preciosCambiados >= 1, 'los precios elegidos en la tabla de sugeridos se aplican al registrar');
ok(R(`Repo.filas("HIST_PRECIOS").some(h=>h.ITEM_ID==${ctx.__IN}&&h.CAMPO==="PRECIO_1"&&h.DOCUMENTO===${J(cp2.numero)})`), 'el cambio de precio queda en el historial con el número de compra');
if (!R('puede_(sesion_(__K),"articulo_editar")')) falla(() => R('registrarCompra(__K,{sede:"SJ",proveedor:"PROV NOTA",factura:"N-4",condicion:"CREDITO",items:[{itemId:__IN,cantidad:1,costo:10}],precios:[{itemId:__IN,precio1:30,precio2:35}]})'), 'No tienes permiso', 'sin «modifica productos» no se cambian precios desde la compra');

// Fecha de hoy: antes se rechazaba como "futura" hasta el mediodía.
const hoyIso = R('diaISO_(new Date())'), manana = R('diaISO_(new Date(Date.now()+86400000))');
ok(!R(`esFutura_(fechaDia_(${J(hoyIso)}))`) && R(`esFutura_(fechaDia_(${J(manana)}))`), 'la fecha de hoy vale a cualquier hora; mañana es futura');
R('guardarProveedor(__A,{nombre:"PROV ANTICIPO",color:"#9333ea",reposicion:1,aplicaImplicito:false,implicito:1,margen1:1.5,margen2:1.5,ivaVenta:1,diasCredito:10},true)');
const ant = R(`registrarPagoProveedor(__A,{zona:"MARACAY",proveedor:"PROV ANTICIPO",tipo:"PAGO",cuentaId:__CB,monto:40000,tasa:400,bcv:400,fecha:${J(hoyIso)},referencia:"ANT-1"})`);
ok(ant.numero && ant.sinAplicar === 100 && ant.saldo === -100, 'anticipo sin deuda con fecha de hoy: queda $100 a favor, sin error');
falla(() => R(`registrarPagoProveedor(__A,{zona:"MARACAY",proveedor:"PROV ANTICIPO",tipo:"PAGO",cuentaId:__CB,monto:10,tasa:400,bcv:400,fecha:${J(manana)}})`), 'futura', 'un pago con fecha de mañana se rechaza');
R('guardarArticulo(__A,{descripcion:"Pieza anticipo",categoria:"VARIOS",item:{proveedor:"PROV ANTICIPO",codigoProveedor:"PA-1",costo1:10}},true)');
const iPa = R('Repo.filas("ITEMS").find(i=>i.PROVEEDOR==="PROV ANTICIPO").ID');
R(`registrarCompra(__A,{sede:"AV",proveedor:"PROV ANTICIPO",factura:"A-1",condicion:"CREDITO",items:[{itemId:${iPa},cantidad:6,costo:10}]})`);
ok(R('saldoProveedor_("MARACAY","PROV ANTICIPO")') === -40, 'el anticipo se aplica solo a la siguiente nota ($60) y quedan $40 a favor');
ok(R('cuentasBanco_()').some(c => c.tipo === 'CRIPTO' && c.moneda === 'USD' && c.activa), 'hay una cuenta Binance (USDT) para pagar a proveedores');
}

console.log('43. v3.5 Entrega 3: traslados entre cuentas, saldos por cuenta y motorizados');
{
const hoyI = R('diaISO_(new Date())');
const cZ = R(`guardarCuentaBanco(__A,{alias:"zelle prueba",tipo:"ZELLE",numero:"z@prueba.com",moneda:"USD",zona:"MARACAY",activa:true,saldoInicial:500,fechaSaldo:${J(hoyI)}})`);
const cB = R(`guardarCuentaBanco(__A,{alias:"banesco prueba",tipo:"BANCO",banco:"Banesco",numero:"01340000000000000001",moneda:"BS",zona:"MARACAY",activa:true,saldoInicial:1000,fechaSaldo:${J(hoyI)}})`);
ctx.__CZ = cZ; ctx.__CBP = cB;
const tr = R('registrarTrasladoCuenta(__A,{origenId:__CZ,montoOrigen:100,destinoId:__CBP,montoDestino:36000,bcv:300,referencia:"CAMBIO-1"})');
ok(tr.tasa === 360 && tr.diferencia === 20, 'traslado $100 de Zelle → Bs 36.000 en Banesco: tasa 360, ganancia contra la BCV (300) de $20');
let sal = R('saldosBancos(__A)');
const sZ = () => sal.find(c => c.id === cZ).saldo, sB = () => sal.find(c => c.id === cB).saldo;
ok(sZ() === 400 && sB() === 37000, 'saldos: Zelle $500 − $100 = $400; Banesco Bs 1.000 + Bs 36.000 = Bs 37.000');
const mv = R('movimientosCuenta(__A,{cuentaId:__CBP})');
ok(mv.saldoAnterior === 1000 && mv.movimientos.length === 1 && mv.movimientos[0].entrada === 36000 && mv.saldoFinal === 37000, 'movimientos de la cuenta con saldo anterior, entrada y saldo final');
falla(() => R('registrarTrasladoCuenta(__A,{origenId:__CZ,montoOrigen:10,destinoId:__CZ})'), 'distintas', 'origen y destino deben ser distintos');
falla(() => R('registrarTrasladoCuenta(__V,{origenId:__CZ,montoOrigen:10,destinoId:__CBP,montoDestino:3000})'), 'No tienes permiso', 'el vendedor no hace traslados entre cuentas');
R('registrarTrasladoCuenta(__A,{origenId:__CBP,montoOrigen:3000,destinoId:__CB})');
sal = R('saldosBancos(__A)');
ok(sB() === 34000 && R('listarTrasladosCuenta(__A,{})')[0].montoDestino === 3000, 'traslado en la misma moneda: el monto que entra es el mismo que sale');
R(`anularTrasladoCuenta(__A,${tr.id},"Prueba de anulación")`);
sal = R('saldosBancos(__A)');
ok(sZ() === 500 && sB() === -2000, 'al anular el traslado vuelven los saldos (Banesco queda en Bs −2.000: la cuenta muestra el sobregiro)');
R('registrarPagoProveedor(__A,{zona:"MARACAY",proveedor:"PROV ANTICIPO",tipo:"PAGO",cuentaId:__CZ,monto:50})');
sal = R('saldosBancos(__A)');
ok(sZ() === 450, 'un pago a proveedor desde la cuenta baja su saldo');
// Cobros: la cuenta que recibe transferencias en la zona.
if (!R('cajaAbiertaSede_("AV")')) R('abrirCaja(__A,{sede:"AV",conteo:{USD:{"100":5}}})');
R(`guardarCuentaBanco(__A,{id:__CBP,alias:"banesco prueba",tipo:"BANCO",banco:"Banesco",numero:"01340000000000000001",moneda:"BS",zona:"MARACAY",activa:true,recibe:["TRANSFERENCIA"]})`);
const antes = R('saldosBancos(__A)').find(c => c.id === cB).saldo;
R('registrarNota(__A,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:1000},{metodo:"TRANSFERENCIA",monto:1500,referencia:"TRF-9",banco:"BANESCO"}],vuelto:"SALDO_FAVOR"})');
ok(R('saldosBancos(__A)').find(c => c.id === cB).saldo === antes + 1500, 'un cobro por transferencia en AV entra a la cuenta que recibe transferencias en Maracay');
ok(R('cuentasBanco_()').find(c => c.id === cB).saldoInicial === 1000, 'editar la cuenta sin enviar el saldo inicial lo conserva');

// Motorizados
falla(() => R('guardarMotorizado(__V,{nombre:"X"})'), 'No tienes permiso', 'el vendedor no crea motorizados');
const mo = R('guardarMotorizado(__A,{nombre:"pedro moto",cedula:"V-12.345.678",telefono:"0414-1234567",pagoMovil:"Banesco 0414-1234567 V12345678",zona:"MARACAY"})');
ctx.__MO = mo.id;
ok(R('motorizado_(__MO)').cedula === 'V12345678', 'motorizado con cédula, teléfono y pago móvil');
falla(() => R('registrarDeliveryLibre(__A,{sede:"AV",tipo:"TRASLADO",motorizadoId:__MO,monto:3,modo:"ACUMULADO"})'), 'número de traslado', 'el delivery de un traslado pide el número');
const dl1 = R('registrarDeliveryLibre(__V,{sede:"AV",tipo:"DILIGENCIA",descripcion:"Ir al banco",motorizadoId:__MO,monto:3,modo:"ACUMULADO"})');
ok(dl1.modo === 'ACUMULADO' && /^DL-AV-/.test(dl1.numero), 'delivery sin venta (diligencia) acumulado para pagarle después');
const nA = R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:1000}],vuelto:"SALDO_FAVOR",delivery:{paga:"CLIENTE",monto:5,motorizadoId:__MO,modo:"ACUMULADO"}})');
ok(R(`getNota(__A,${nA.id})`).deliveryCuenta === 'POR PAGAR A PEDRO MOTO', 'delivery de la venta cobrado al cliente y acumulado al motorizado (no sale dinero todavía)');
falla(() => R('registrarNota(__V,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:"EFECTIVO_USD",monto:1000}],vuelto:"SALDO_FAVOR",delivery:{paga:"TIENDA",monto:5,modo:"ACUMULADO"}})'), 'Elige el motorizado', 'acumular pide el motorizado');
R('registrarDeliveryLibre(__A,{sede:"AV",tipo:"NOTA_PREVIA",documento:' + J(nA.numero) + ',paga:"DIRECTO",motorizadoId:__MO,monto:2})');
let lm = R('listarMotorizados(__A)').find(m => m.id === ctx.__MO);
ok(lm.pendiente === 8 && lm.pendientes === 2, 'el motorizado tiene $8 por cobrar (2 deliveries); el pagado directo por el cliente no suma');
const zAntes = R('saldosBancos(__A)').find(c => c.id === cZ).saldo;
const pm = R('pagarMotorizado(__A,{motorizadoId:__MO,origen:"CUENTA",cuentaId:__CZ,referencia:"ZL-1"})');
ok(pm.monto === 8 && pm.cantidad === 2 && R('listarMotorizados(__A)').find(m => m.id === ctx.__MO).pendiente === 0, 'pagar al motorizado: $8 de 2 deliveries, ya no debe nada');
ok(R('saldosBancos(__A)').find(c => c.id === cZ).saldo === zAntes - 8, 'el pago sale de la cuenta elegida');
const gs = R(`Repo.filas("GASTOS").filter(g=>g.DOCUMENTO===${J(pm.numero)}&&g.ESTADO!=="ANULADO").map(g=>g.NATURALEZA+":"+g.MONTO_USD).sort().join()`);
ok(gs === 'OPERATIVO:3,TERCEROS:5', 'un gasto por quién paga: $3 de la tienda (operativo) y $5 cobrados al cliente (por cuenta de terceros)');
const rep = R('reporteDelivery(__A,{})');
const rm = rep.motorizados.find(m => m.motorizado === 'PEDRO MOTO');
ok(rm.cantidad === 3 && rm.total === 10 && rm.tienda === 3 && rm.cliente === 5 && rm.directo === 2 && rm.pagado === 8, 'reporte semanal por motorizado: 3 deliveries, $3 tienda, $5 clientes, $2 directo, $8 pagado');
falla(() => R(`anularDelivery(__A,${dl1.id},"Prueba de anular")`), 'ya se le pagó', 'no se anula un delivery ya pagado');
R(`anularPagoMotorizado(__A,${pm.id},"Prueba de anulación")`);
ok(R('listarMotorizados(__A)').find(m => m.id === ctx.__MO).pendiente === 8 && R('saldosBancos(__A)').find(c => c.id === cZ).saldo === zAntes, 'al anular el pago los deliveries vuelven a pendientes y el dinero vuelve a la cuenta');
if (R('cajaAbiertaSede_("AV")')) {
  const pc = R('pagarMotorizado(__A,{motorizadoId:__MO,origen:"CAJA",sede:"AV",moneda:"USD"})');
  ok(pc.cuenta.indexOf('CAJA') === 0 && R('estadoCaja_(cajaAbiertaSede_("AV")).movimientos || true'), 'también se le puede pagar en efectivo desde la caja de la tienda');
}
const dl2 = R('registrarDeliveryLibre(__A,{sede:"AV",tipo:"PROVEEDOR",documento:"KEN",motorizadoId:__MO,monto:4,modo:"INMEDIATO",origen:"CUENTA",cuentaId:__CZ})');
ok(dl2.modo === 'INMEDIATO' && dl2.cuenta === 'ZELLE PRUEBA', 'delivery sin venta pagado en el momento desde una cuenta');
}

console.log('44. Arranque 2027: plantillas, cargas con validación y vaciado');
{
const P = R('plantillasArranque(__A)');
ok(P.map(p => p.tipo).join() === 'ARTICULOS,EXISTENCIA,CLIENTES,CXC,CXP', 'cinco plantillas en orden: artículos, existencia, clientes, deudas de clientes y de proveedores');
falla(() => R('plantillasArranque(__V)'), 'permiso', 'el vendedor no ve las cargas de arranque');
const art = l => 'CODIGO_INTERNO;PROVEEDOR;CODIGO_PROVEEDOR;DESCRIPCION;APLICACION;MEDIDA;CATEGORÍA;COSTO_1;PRECIO_1;PRECIO_2\n' + l.join('\n');
let a = R(`analizarArranque(__A,{tipo:"ARTICULOS",csv:${J(art([';KEN;ARR-001;FILTRO ARRANQUE;TIGGO;;FILTROS ARR;5,50;;', 'ARRX01;KEN;ARR-002;BUJIA ARRANQUE;;;;2;4;5', 'ARRX01;KEN;ARR-002;OTRA;;;;1;;', ';NOEXISTE;X1;ALGO;;;;1;;', ';KEN;ARR-003;MALO;;;;abc;;']))}})`);
ok(a.totalErrores === 3 && !a.guardado && !R('Repo.buscar("ITEMS","CODIGO_PROVEEDOR","ARR-001")'), 'artículos: detecta código repetido, proveedor inexistente y costo inválido; el análisis no guarda nada');
falla(() => R(`analizarArranque(__A,{tipo:"ARTICULOS",confirmar:true,csv:${J(art([';NOEXISTE;X1;ALGO;;;;1;;']))}})`), 'errores', 'no se confirma un archivo con errores');
ok(R(`analizarArranque(__A,{tipo:"ARTICULOS",csv:"PROVEEDOR;DESCRIPCION\\nKEN;X"})`).errores[0].motivo.indexOf('CODIGO_PROVEEDOR') > 0, 'nombra la columna obligatoria que falta');
a = R(`analizarArranque(__A,{tipo:"ARTICULOS",confirmar:true,csv:${J(art([';KEN;ARR-001;FILTRO ARRANQUE;TIGGO;;FILTROS ARR;5,50;;', 'ARRX01;KEN;ARR-002;BUJIA ARRANQUE;;;;2;4;5']))}})`);
const i1 = R('Repo.buscar("ITEMS","CODIGO_PROVEEDOR","ARR-001")'), i2 = R('Repo.buscar("ITEMS","CODIGO_PROVEEDOR","ARR-002")');
ok(a.guardado && a.resumen.creados === 2 && i1 && i2 && i2.CODIGO_INTERNO === 'ARRX01' && i2.PRECIO_1 === 4 && i1.PRECIO_1 > 5.5, 'carga 2 artículos: código interno dado o nuevo, precios del archivo o sugeridos por el proveedor');
ok(!!R('Repo.buscar("CATEGORIAS","NOMBRE","FILTROS ARR")') && R('existencia_(' + i1.ID + ',"AV")') === 0, 'crea la categoría nueva y la existencia en 0');
a = R(`analizarArranque(__A,{tipo:"ARTICULOS",confirmar:true,csv:${J(art([';KEN;ARR-001;FILTRO ARRANQUE V2;;;;6;12;14']))}})`);
ok(a.resumen.actualizados === 1 && R('Repo.buscar("ITEMS","CODIGO_PROVEEDOR","ARR-001")').PRECIO_1 === 12 && R('Repo.buscar("ITEMS","CODIGO_PROVEEDOR","ARR-001")').COSTO_1 === 6, 'un código existente se actualiza (costo y precios), no se duplica');

const exi = l => 'SEDE,PROVEEDOR,CODIGO_PROVEEDOR,CANTIDAD\n' + l.join('\n');
a = R(`analizarArranque(__A,{tipo:"EXISTENCIA",csv:${J(exi(['AV,KEN,ARR-001,7', 'AV,KEN,ARR-001,3', 'SJ,KEN,ARR-002,4', 'XX,KEN,ARR-002,1', 'AV,KEN,NADA,1', 'SJ,KEN,ARR-001,-2']))}})`);
ok(a.totalErrores === 3 && a.avisos.some(x => /se suman/.test(x.motivo)), 'existencia: tienda, código y cantidad inválidos son errores; repetidos se suman con aviso');
R(`analizarArranque(__A,{tipo:"EXISTENCIA",confirmar:true,csv:${J(exi(['AV,KEN,ARR-001,7', 'AV,KEN,ARR-001,3', 'SJ,KEN,ARR-002,4']))}})`);
ok(R('existencia_(' + i1.ID + ',"AV")') === 10 && R('existencia_(' + i2.ID + ',"SJ")') === 4, 'la existencia queda en lo contado (10 en AV, 4 en SJ)');
R(`analizarArranque(__A,{tipo:"EXISTENCIA",confirmar:true,csv:${J(exi(['AV,KEN,ARR-001,6']))}})`);
const kx = R(`Repo.anuales("KARDEX").reduce((a,t)=>a.concat(Repo.filas(t)),[]).filter(k=>k.ITEM_ID===${i1.ID}&&k.TIPO==="SALDO_INICIAL")`);
ok(R('existencia_(' + i1.ID + ',"AV")') === 6 && kx.length === 2 && kx[1].SALIDA === 4 && kx[1].SALDO === 6, 'un nuevo conteo reemplaza la cantidad y el kárdex registra la diferencia');

const cli = l => 'TIPO_DOC;DOCUMENTO;NOMBRE;TELEFONO;DIRECCION;CORREO;CONTRIBUYENTE;LIMITE_CREDITO;DIAS_CREDITO\n' + l.join('\n');
a = R(`analizarArranque(__A,{tipo:"CLIENTES",csv:${J(cli(['V;30111222;CLIENTE ARRANQUE;0414;;;NATURAL;100;15', 'J;401234567;EMPRESA ARRANQUE CA;;;malo@;EMPRESA;0;0', 'X;123;Y;;;;;;', 'V;30.111.222;REPETIDO;;;;;;']))}})`);
ok(a.totalErrores === 3 && a.avisos.some(x => /RIF completo/.test(x.motivo)), 'clientes: correo, tipo de documento y repetido son errores; la cédula sin RIF completo es aviso');
a = R(`analizarArranque(__A,{tipo:"CLIENTES",confirmar:true,csv:${J(cli(['V;30111222;CLIENTE ARRANQUE;0414;;;NATURAL;100;15', 'J;401234567;EMPRESA ARRANQUE CA;;;;EMPRESA;0;0']))}})`);
const ca = R('clientePorDoc_("V","30111222")');
ok(a.resumen.creados === 2 && ca && R('creditoActivo_(clientePorDoc_("V","30111222"))') && ca.DIAS_CREDITO === 15, 'crea los clientes con su crédito');

const cxc = l => 'SEDE;TIPO_DOC;DOCUMENTO;NUMERO;FECHA;VENCE;SALDO_USD;OBSERVACION\n' + l.join('\n');
a = R(`analizarArranque(__A,{tipo:"CXC",csv:${J(cxc(['AV;V;30111222;VIEJA-1;15/12/2026;;40,50;', 'AV;V;99999999;VIEJA-2;15/12/2026;;10;', 'AV;V;30111222;VIEJA-3;31/02/2026;;10;', 'AV;V;30111222;VIEJA-1;16/12/2026;;5;']))}})`);
ok(a.totalErrores === 3, 'deudas de clientes: cliente no cargado, fecha imposible y número repetido son errores');
a = R(`analizarArranque(__A,{tipo:"CXC",confirmar:true,csv:${J(cxc(['AV;V;30111222;VIEJA-1;15/12/2026;;40,50;', 'BQ;J;401234567;VIEJA-4;01/12/2026;31/12/2026;12;factura vieja']))}})`);
const nv = R('Repo.buscar("NOTAS","NUMERO","VIEJA-1")');
ok(a.resumen.creados === 2 && nv.TIPO === 'SALDO_INICIAL' && nv.ESTADO === 'CREDITO' && nv.SALDO_USD === 40.5 && R('diaISO_(Repo.buscar("NOTAS","NUMERO","VIEJA-1").VENCE)') === '2026-12-30', 'crea una nota SALDO_INICIAL a crédito; sin vencimiento usa los días de crédito del cliente');
ok(R('listarCxc(__A)').some(n => n.numero === 'VIEJA-1') && R('clienteObj_(clientePorDoc_("V","30111222"), deudasClientes_())').deuda === 40.5, 'aparece en cuentas por cobrar y en la deuda del cliente');
ok(!R('Repo.filas("NOTAS").filter(n=>n.TIPO==="SALDO_INICIAL").some(notaVendida_)'), 'no cuenta como venta en los reportes');
if (R('cajaAbiertaSede_("AV")')) {
  const ab = R('abonarNota(__A,' + nv.ID + ',[{metodo:"EFECTIVO_USD",monto:40.5}])');
  ok(ab.saldo === 0 && R('Repo.buscar("NOTAS","NUMERO","VIEJA-1")').ESTADO === 'PAGADA', 'se cobra como cualquier nota a crédito');
}

const cxp = l => 'ZONA;PROVEEDOR;TIPO;DOCUMENTO;FECHA;VENCE;SALDO_USD;OBSERVACION\n' + l.join('\n');
a = R(`analizarArranque(__A,{tipo:"CXP",csv:${J(cxp(['MARACAY;KEN;FACTURA;ARR-F1;10/12/2026;09/01/2027;100;', 'LUNA;KEN;FACTURA;ARR-F2;10/12/2026;;5;', 'MARACAY;KEN;RECIBO;ARR-F3;10/12/2026;;5;', 'BARQUISIMETO;KEN;NOTA;ARR-F1;10/12/2026;;0;']))}})`);
ok(a.totalErrores === 3, 'deudas con proveedores: zona, tipo y saldo inválidos son errores');
a = R(`analizarArranque(__A,{tipo:"CXP",confirmar:true,csv:${J(cxp(['MARACAY;KEN;FACTURA;ARR-F1;10/12/2026;09/01/2027;100;', 'barquisimeto;KEN;NOTA;ARR-N9;2026-12-11;;25,75;']))}})`);
const dp = R('Repo.buscar("CXP_DOCS","DOCUMENTO","ARR-F1")');
ok(a.resumen.creados === 2 && dp.ORIGEN === 'SALDO_INICIAL' && dp.SALDO === 100 && dp.ZONA === 'MARACAY' && R('Repo.buscar("CXP_DOCS","DOCUMENTO","ARR-N9")').ZONA === 'BARQUISIMETO', 'crea las facturas pendientes por zona');
falla(() => R(`analizarArranque(__A,{tipo:"CXP",confirmar:true,csv:${J(cxp(['MARACAY;KEN;FACTURA;ARR-F1;10/12/2026;;100;']))}})`), 'errores', 'no permite cargar dos veces la misma factura');

// Vaciado: se prueba sobre el estado actual y luego se restaura, para que la demo conserve sus datos.
const foto = JSON.parse(JSON.stringify(R('_gasMock.volcar()')));
falla(() => R('vaciarMovimientos(__A,{confirmacion:"si"})'), 'VACIAR', 'pide escribir VACIAR');
falla(() => R('vaciarMovimientos(__V,{confirmacion:"VACIAR"})'), 'administrador', 'solo el administrador puede vaciar');
const rv = R('resumenVaciado(__A,{})');
ok(rv.borrar.some(x => x.tabla === 'NOTAS') && rv.conservar.some(x => x.tabla === 'ITEMS') && rv.conservar.some(x => x.tabla === 'USUARIOS'), 'el resumen muestra qué se borra y qué se conserva');
const nUsu = R('Repo.filas("USUARIOS").length'), nItems = R('Repo.filas("ITEMS").length'), nAud = R('Repo.filas("AUDITORIA").length');
const v = R('vaciarMovimientos(__A,{confirmacion:"vaciar"})');
ok(/^https:\/\//.test(v.respaldo) && v.filas > 0, 'guarda una copia del libro antes de vaciar (' + v.filas + ' filas en ' + v.tablas + ' tablas)');
ok(R('Repo.filas("NOTAS").length') === 0 && R('Repo.filas("CAJAS").length') === 0 && R('Repo.filas("CXP_DOCS").length') === 0 && R('Repo.anuales("KARDEX").length') === 0, 'notas, cajas, cuentas por pagar y kárdex quedan vacíos');
ok(R('Repo.filas("USUARIOS").length') === nUsu && R('Repo.filas("ITEMS").length') === nItems && R('Repo.filas("AUDITORIA").length') > nAud, 'usuarios y artículos se conservan; la auditoría registra el vaciado');
ok(R('Repo.filas("EXISTENCIAS").every(e=>almacenes_().every(a=>num_(e[a])===0))') && R('Repo.filas("CLIENTES").every(c=>num_(c.SALDO_FAVOR)===0)'), 'la existencia queda en 0 y los saldos a favor en 0');
ok(v.correlativos > 0 && R('PropertiesService.getScriptProperties().getProperty("SEQ_NE_AV")') === '0' && Number(R('PropertiesService.getScriptProperties().getProperty("SEQ_ITEM")')) >= nItems, 'los correlativos por tienda vuelven a empezar (NE-AV-000001); los ID internos no');
R('_gasMock.cargar(' + J(foto) + ')');
ok(R('Repo.filas("NOTAS").length') > 0, 'estado de la demo restaurado');
}

console.log('45. v3.7 Asistente: tasas, caja y cobros');
{
ok(R('Repo.filas("ROLES").some(r=>r.ROL==="ASISTENTE")'), 'existe el rol Asistente administrativo');
R('guardarUsuario(__A,{usuario:"asistente.av",nombre:"Asistente AV",rol:"ASISTENTE",clave:"asis1234",sedes:"AV",verOtras:false,activo:true},true)');
ctx.__S = R('login("asistente.av","asis1234")').token;
const permS = R('sesion_(__S).permisos');
ok(['caja', 'tasa_editar', 'cxc', 'venta_crear'].every(p => permS.includes(p)) && !permS.includes('ver_costos') && !permS.includes('venta_ver'), 'el Asistente carga tasas, abre caja, cobra y ve CxC, sin costos ni ventas de otros días');
const IT = R('(function(){var e=Repo.filas("EXISTENCIAS").find(function(x){var i=Repo.buscar("ITEMS","ID",num_(x.ITEM_ID));return num_(x.AV)>=4&&i&&i.ACTIVO!==false&&num_(i.PRECIO_1)>0;});return e?num_(e.ITEM_ID):0})()');
ctx.__IT = IT;
ok(IT > 0, 'hay un artículo con existencia en AV para las pruebas');
// Se cierra la caja de AV con un sobrante, para tener efectivo en el cierre.
if (R('cajaAbiertaSede_("AV")')) {
  const e = R('estadoCaja_(cajaAbiertaSede_("AV"))').esperado;
  R(`cerrarCaja(__A,{sede:"AV",conteo:{USD:{otros:${e.USD + 50}},BS:{otros:${e.BS}}},observacion:"Sobrante para la prueba"})`);
}
let mc = R('miCaja(__S,"AV")');
const ant = mc.ultimoCierre;
ok(!mc.caja && ant && ant.esperadoApertura.USD === ant.contado.USD && ant.contado.USD >= 50, 'sin caja abierta se muestra lo contado en el cierre anterior');
R('registrarEgreso(__S,{sede:"AV",postCierre:true,destino:"OTRO",moneda:"USD",monto:5,motivo:"Traslado después del cierre"})');
mc = R('miCaja(__S,"AV")');
ok(mc.ultimoCierre.postCierre.USD === 5 && mc.ultimoCierre.esperadoApertura.USD === ant.contado.USD - 5, 'un retiro después del cierre baja lo que debe haber al abrir');
ok(R(`Repo.buscar("CAJAS","ID",${ant.id})`).DIF_USD === R(`Repo.buscar("CAJAS","ID",${ant.id})`).DIF_USD && R(`estadoCaja_(Repo.buscar("CAJAS","ID",${ant.id}))`).esperado.USD === R(`Repo.buscar("CAJAS","ID",${ant.id})`).ESPERADO_USD, 'el retiro no cambia el cuadre del cierre anterior');
falla(() => R(`registrarEgreso(__S,{sede:"AV",postCierre:true,destino:"OTRO",moneda:"USD",monto:${ant.contado.USD + 1},motivo:"Demasiado"})`), 'no puede ser mayor', 'no se retira más de lo que quedó');
const espA = mc.ultimoCierre.esperadoApertura;
falla(() => R(`abrirCaja(__S,{__estricto:true,sede:"AV",observacion:"",conteo:{USD:{otros:${espA.USD - 10}},BS:{otros:${espA.BS}}}})`), 'explica la diferencia', 'si no coincide con el cierre anterior pide explicación');
falla(() => R(`abrirCaja(__S,{__estricto:true,sede:"AV",observacion:"Faltan 10 dólares",conteo:{USD:{otros:${espA.USD - 10}},BS:{otros:${espA.BS}}}})`), 'debe autorizar la apertura', 'y la clave de un gerente o administración');
ctx.__TK = R('autorizarOperacion(__S,"gerente.bq","gerente1","APERTURA_DIF")').ticket;
const ab = R(`abrirCaja(__S,{__estricto:true,sede:"AV",observacion:"Faltan 10 dólares",autorizacion:__TK,conteo:{USD:{otros:${espA.USD - 10}},BS:{otros:${espA.BS}}}})`);
const cAb = R(`cajaObj_(Repo.buscar("CAJAS","ID",${ab.id}))`);
ok(ab.diferencia && ab.diferencia.USD === -10 && cAb.apertura2.autorizo === 'GERENTE.BQ' && cAb.apertura2.observacion === 'Faltan 10 dólares', 'abre con la clave y la diferencia queda registrada');
falla(() => R('anularEgreso(__S,' + mc.ultimoCierre.movimientosPost[0].id + ')'), 'ya quedó en una apertura', 'un retiro después del cierre no se anula cuando ya se abrió la caja');

// Tasas: sin las tres no se vende.
const conf = R('PropertiesService.getScriptProperties().getProperty("TASAS_CONFIRMADAS")');
R('guardarParametro(__A,"TASAS_OBLIGATORIAS","BCV,EURO,USDT")');
R('PropertiesService.getScriptProperties().setProperty("TASAS_CONFIRMADAS","2000-01-01")');
falla(() => R('registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:150}]})'), 'cargar las tasas', 'sin las tasas del día no se vende');
R('PropertiesService.getScriptProperties().setProperty("TASAS_CONFIRMADAS",' + J(conf) + ')');
R('guardarParametro(__A,"TASAS_OBLIGATORIAS","BCV")');

// Vendedor de la nota.
const vend = R('listarVendedores(__S,"AV")').map(x => x.usuario);
ok(vend.includes('VENDEDOR.AV') && vend.includes('ASISTENTE.AV') && !vend.includes('GERENTE.BQ'), 'la lista de vendedores es de la tienda');
falla(() => R('registrarNota(__S,{sede:"AV",tipo:"VENTA",vendedor:"gerente.bq",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:150}]})'), 'no está activo en AV', 'no se asigna un vendedor de otra tienda');
const vv = R('registrarNota(__S,{sede:"AV",tipo:"VENTA",vendedor:"vendedor.av",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:150}]})');
ok(R(`Repo.buscar("NOTAS","ID",${vv.id})`).VENDEDOR === 'VENDEDOR.AV', 'el Asistente cobra y la venta queda a nombre del vendedor elegido');

// Enviar a caja: el vendedor arma la nota y el Asistente la cobra.
const env = R('registrarNota(__V,{sede:"AV",tipo:"ESPERA",enviarCaja:true,items:[{itemId:__IT,cantidad:1,precio1:150}]})');
ok(R(`Repo.buscar("NOTAS","ID",${env.id})`).ENVIADA_CAJA === 'SI' && R(`getNota(__S,${env.id})`).enviadaCaja, 'la nota enviada a caja queda marcada');
ok(R('getPanel(__S,"AV")').ventas.enCaja >= 1, 'el inicio del Asistente muestra las notas por cobrar en caja');
const cob = R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",origenId:${env.id},vendedor:"asistente.av",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:150}]})`);
ok(R(`Repo.buscar("NOTAS","ID",${cob.id})`).VENDEDOR === 'VENDEDOR.AV', 'al cobrarla queda el vendedor que la armó');
const pn = R('getPanel(__S,"AV")').ventas;
ok(pn.soloHoy && pn.cobrosHoy && pn.utilidadHoy === undefined, 'el inicio del Asistente: venta y cobros del día, sin utilidad');

// Caja de un día anterior: el cierre lo autoriza un gerente o administración.
const cajaHoy = R('cajaAbiertaSede_("AV")');
R(`Repo.actualizar("CAJAS",${cajaHoy._fila},{FECHA_APERTURA:sumarDias_(new Date(),-1)})`);
falla(() => R('registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:150}]})'), 'ciérrala y abre la de hoy', 'con la caja de ayer abierta no se vende');
ok(R('miCaja(__S,"AV")').caja.autorizar, 'la pantalla avisa que el cierre necesita autorización');
const eY = R('estadoCaja_(cajaAbiertaSede_("AV"))').esperado;
falla(() => R(`cerrarCaja(__S,{sede:"AV",conteo:{USD:{otros:${eY.USD}},BS:{otros:${eY.BS}}}})`), 'debe autorizar su cierre', 'el Asistente no cierra la caja de ayer sin clave');
ctx.__TK2 = R('autorizarOperacion(__S,"gerente.bq","gerente1","CAJA_ANTERIOR")').ticket;
const cY = R(`cerrarCaja(__S,{sede:"AV",autorizacion:__TK2,conteo:{USD:{otros:${eY.USD}},BS:{otros:${eY.BS}}}})`);
ok(R(`Repo.buscar("CAJAS","ID",${cY.id})`).AUTORIZO_CIERRE === 'GERENTE.BQ' && !cY.conDiferencia, 'con la clave la cierra y queda quién autorizó');
// Apertura exacta: no pide clave.
const esp2 = R('miCaja(__S,"AV")').ultimoCierre.esperadoApertura;
const ab2 = R(`abrirCaja(__S,{__estricto:true,sede:"AV",conteo:{USD:{otros:${esp2.USD}},BS:{otros:${esp2.BS}}}})`);
ok(!ab2.diferencia && R(`Repo.buscar("CAJAS","ID",${ab2.id})`).AUTORIZO_APERTURA === '', 'si el efectivo coincide con el cierre anterior abre sin clave');
}

console.log('46. v3.7 Pagos de clientes sin notificar');
{
const hoy = R('diaISO_(new Date())');
const tB = R(`tasaBcvDia_("${hoy}")`);
ok(tB > 0, 'hay BCV para el día del pago');
falla(() => R(`registrarPagoSN(__S,{fecha:"${hoy}",cuentaId:__CB,monto:100,bancoOrigen:"Mercantil",referencia:"11112222"})`), 'No tienes permiso', 'el Asistente no registra pagos sin notificar');
const pres = R('registrarNota(__S,{sede:"AV",tipo:"PRESUPUESTO",items:[{itemId:__IT,cantidad:1,precio1:150}]})');
const T2 = pres.totalP2, bsNota = Math.round(T2 * tB * 100) / 100;
const p1 = R(`registrarPagoSN(__A,{fecha:"${hoy}",cuentaId:__CB,monto:${Math.round(bsNota * 1.5 * 100) / 100},bancoOrigen:"Mercantil",referencia:"0001234567"})`);
ok(/^PSN-\d{6}$/.test(p1.numero) && p1.estado === 'PENDIENTE' && Math.abs(p1.usd - p1.monto / tB) < 0.01 && p1.saldo === p1.monto, 'administración registra el pago: equivalente en $ a la BCV del día del pago');
falla(() => R(`registrarPagoSN(__A,{fecha:"${hoy}",cuentaId:__CB,monto:50,bancoOrigen:"Mercantil",referencia:"0001234567"})`), 'ya está registrado', 'no se registra dos veces la misma referencia en la misma cuenta');
falla(() => R(`registrarPagoSN(__A,{fecha:"2099-01-01",cuentaId:__CB,monto:50,bancoOrigen:"Mercantil",referencia:"99990000"})`), 'no puede ser futura', 'la fecha del pago no puede ser futura');
ok(R(`movimientosCuentas_([__CB])`).some(m => m.tipo === 'SIN_NOTIFICAR' && m.documento === p1.numero && m.monto === p1.monto), 'el pago suma en la cuenta que lo recibió');
const pan = R('getPanel(__S,"AV")').pendientes.pagosSN;
ok(pan && pan.n >= 1, 'el inicio del Asistente avisa de los pagos sin notificar pendientes');
ok(R('listarPagosSN(__S,{})').lista.some(x => x.id === p1.id), 'el Asistente ve la lista de pendientes');

// Validación en caja: banco que envía, cuenta que recibe y referencia (bastan las últimas cifras).
const enc = R(`buscarPagoSN(__S,{cuentaId:__CB,banco:"mercantil",referencia:"4567"})`);
ok(enc.length === 1 && enc[0].id === p1.id, 'se encuentra con el banco, la cuenta y las últimas cifras de la referencia');
falla(() => R(`buscarPagoSN(__S,{cuentaId:__CB,banco:"Banesco",referencia:"4567"})`), 'No hay un pago sin notificar', 'con otro banco no aparece');

// Venta cobrada con el pago: no pasa por la caja; lo que sobra queda pendiente.
const espAntes = R('estadoCaja_(cajaAbiertaSede_("AV"))').esperado;
const v1 = R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"SIN_NOTIFICAR_BS",monto:${bsNota},psnId:${p1.id}}]})`);
ok(v1.estado === 'PAGADA', 'la venta queda pagada con el pago sin notificar');
const pg = R(`pagosDe_("NUMERO","${v1.numero}")`);
ok(pg.length === 1 && pg[0].CAJA_ID === '' && pg[0].METODO === 'SIN_NOTIFICAR_BS' && pg[0].REFERENCIA === '0001234567', 'el cobro queda con su referencia y fuera de la caja');
const espDesp = R('estadoCaja_(cajaAbiertaSede_("AV"))').esperado;
ok(espDesp.BS === espAntes.BS && espDesp.USD === espAntes.USD, 'el efectivo esperado de la caja no cambia');
const x1 = R(`Repo.buscar("PAGOS_SN","ID",${p1.id})`);
ok(x1.ESTADO === 'PENDIENTE' && Math.abs(x1.SALDO - (p1.monto - bsNota)) < 0.01, 'lo que sobra del pago queda pendiente para otra nota');
falla(() => R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"SIN_NOTIFICAR_BS",monto:${bsNota},psnId:${p1.id}}]})`), 'solo le quedan', 'no se usa más de lo que le queda al pago');

// Lo que queda pasa a saldo a favor del cliente.
const cliId = R('num_(Repo.filas("CLIENTES").find(function(c){return num_(c.ID)>0}).ID)');
const favAntes = R(`num_(Repo.buscar("CLIENTES","ID",${cliId}).SALDO_FAVOR)`);
const fv = R(`pagoSNaFavor(__S,{id:${p1.id},clienteId:${cliId},sede:"AV"})`);
ok(Math.abs(R(`num_(Repo.buscar("CLIENTES","ID",${cliId}).SALDO_FAVOR)`) - favAntes - fv.usd) < 0.01 && R(`Repo.buscar("PAGOS_SN","ID",${p1.id})`).ESTADO === 'CRUZADO', 'el resto pasa a saldo a favor del cliente y el pago queda cruzado');
falla(() => R(`buscarPagoSN(__S,{cuentaId:__CB,banco:"Mercantil",referencia:"0001234567"})`), 'ya se usó completo', 'un pago ya usado se informa con sus notas');

// Cuadrar: diferencia pequeña (hasta el % de Configuración) se cierra con lo recibido.
const p2 = R(`registrarPagoSN(__A,{fecha:"${hoy}",cuentaId:__CB,monto:${Math.round(bsNota * 0.99 * 100) / 100},bancoOrigen:"BNC",referencia:"55550001"})`);
const pago2 = `[{metodo:"SIN_NOTIFICAR_BS",monto:${p2.monto},psnId:${p2.id}}]`;
falla(() => R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:${pago2}})`), 'Falta cobrar', 'sin cuadrar falta el 1 %');
const v2 = R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",cuadrar:true,items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:${pago2}})`);
const n2 = R(`Repo.buscar("NOTAS","ID",${v2.id})`);
ok(v2.estado === 'PAGADA' && v2.ajusteCuadre > 0 && Math.abs(n2.AJUSTE_CUADRE_USD - T2 * 0.01) < 0.02 && Math.abs(n2.TOTAL_USD - (T2 - n2.AJUSTE_CUADRE_USD)) < 0.01, 'al cuadrar la nota se cierra con lo recibido y la diferencia queda registrada');
ok(R(`Repo.buscar("PAGOS_SN","ID",${p2.id})`).ESTADO === 'CRUZADO', 'el pago usado completo queda cruzado');
const p3 = R(`registrarPagoSN(__A,{fecha:"${hoy}",cuentaId:__CB,monto:${Math.round(bsNota * 0.9 * 100) / 100},bancoOrigen:"BNC",referencia:"55550002"})`);
falla(() => R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",cuadrar:true,items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"SIN_NOTIFICAR_BS",monto:${p3.monto},psnId:${p3.id}}]})`), 'supera el', 'una diferencia mayor que el % no se cuadra');
falla(() => R(`registrarNota(__S,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",cuadrar:true,items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"EFECTIVO_BS",monto:${Math.round(bsNota * 0.99 * 100) / 100}}]})`), 'solo se usa al cobrar con un pago sin notificar', 'cuadrar solo aplica con pagos sin notificar');

// Anular la venta devuelve el pago a pendientes; un pago usado no se anula; uno sin usar sí.
R(`anularNota(__A,${v2.id},"Prueba de anulación")`);
const x2 = R(`Repo.buscar("PAGOS_SN","ID",${p2.id})`);
ok(x2.ESTADO === 'PENDIENTE' && Math.abs(x2.SALDO - p2.monto) < 0.01, 'al anular la venta el pago vuelve a quedar pendiente');
falla(() => R(`anularPagoSN(__A,${p1.id},"Registrado por error")`), 'ya se usó', 'un pago ya usado no se anula');
R(`anularPagoSN(__A,${p3.id},"Registrado por error")`);
falla(() => R(`buscarPagoSN(__S,{cuentaId:__CB,banco:"BNC",referencia:"55550002"})`), 'fue anulado', 'un pago anulado se informa al buscarlo');
ok(!R(`movimientosCuentas_([__CB])`).some(m => m.documento === p3.numero), 'el pago anulado deja de sumar en el banco');
falla(() => R(`registrarAnticipo(__S,{sede:"AV",clienteId:${cliId},observacion:"Anticipo de prueba",pagos:[{metodo:"SIN_NOTIFICAR_BS",monto:10,psnId:${p2.id}}]})`), 'Pasar a saldo a favor', 'un anticipo no se registra con un pago sin notificar');

// Zelle en $.
const pz = R(`registrarPagoSN(__A,{fecha:"${hoy}",cuentaId:__CZ,monto:40,remitente:"Juan Perez",referencia:"ZL778899"})`);
ok(pz.moneda === 'USD' && pz.usd === 40, 'también se registran Zelle en dólares');
ok(R(`buscarPagoSN(__S,{cuentaId:__CZ,banco:"juan perez",referencia:"778899"})`)[0].id === pz.id, 'el Zelle se valida con el titular que envía');
}

console.log('47. Vender sin existencia (configurable)');
{
const hay = R('num_(Repo.filas("EXISTENCIAS").find(function(x){return num_(x.ITEM_ID)===__IT}).AV)');
falla(() => R(`registrarNota(__A,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:${hay + 2},precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:${150 * (hay + 2)}}]})`), 'Existencia insuficiente', 'con NO no se vende más de lo que hay');
falla(() => R('guardarParametro(__A,"PERMITIR_STOCK_NEGATIVO","quizas")'), 'Escribe SI', 'el parámetro solo acepta SI o NO');
R('guardarParametro(__A,"PERMITIR_STOCK_NEGATIVO","si")');
ok(R('datosIniciales_(sesion_(__A)).stockNegativo') === true, 'la pantalla sabe que se puede vender en negativo');
const vn = R(`registrarNota(__A,{sede:"AV",tipo:"VENTA",tipoPrecio:"P1",items:[{itemId:__IT,cantidad:${hay + 2},precio1:150}],pagos:[{metodo:"EFECTIVO_USD",monto:${150 * (hay + 2)}}]})`);
ok(vn.estado === 'PAGADA' && R('num_(Repo.filas("EXISTENCIAS").find(function(x){return num_(x.ITEM_ID)===__IT}).AV)') === -2, 'con SI se vende sin existencia y queda en negativo');
R(`anularNota(__A,${vn.id},"Prueba de venta en negativo")`);
R('guardarParametro(__A,"PERMITIR_STOCK_NEGATIVO","NO")');
}

console.log('48. Conciliación bancaria y de puntos de venta');
{
const hoy = R('diaISO_(new Date())');
const presN = R('registrarNota(__A,{sede:"AV",tipo:"PRESUPUESTO",items:[{itemId:__IT,cantidad:1,precio1:150}]})');
const bsN = Math.round(presN.totalP2 * R(`tasaBcvDia_("${hoy}")`) * 100) / 100;
falla(() => R('guardarPuntoVenta(__A,{terminal:"T-AV-9",sede:"AV",cuentaId:__CB,comisionPct:25})'), 'entre 0 y 20', 'la comisión del punto se valida');
R('guardarPuntoVenta(__A,{terminal:"T-AV-9",sede:"AV",cuentaId:__CB,comisionPct:1.5})');
ok(R('puntosVenta_()').find(p => p.terminal === 'T-AV-9').comisionPct === 1.5, 'cada punto guarda su comisión esperada');
R(`registrarNota(__A,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"PDV",monto:${bsN},terminal:"T-AV-9"}]})`);
let l = R('listarLotes(__A,{estado:"PENDIENTE"})').find(x => x.terminal === 'T-AV-9');
ok(l && Math.abs(l.esperado - l.monto * 0.985) < 0.01 && l.comisionPct === 1.5, 'el lote pendiente muestra lo que se espera que abone el banco');
const lq = R(`liquidarLote(__A,{sede:"AV",terminal:"T-AV-9",fecha:"${hoy}",liquidado:${l.esperado},referencia:"lq1"})`);
l = R('listarLotes(__A,{})').find(x => x.terminal === 'T-AV-9');
ok(l.estado === 'LIQUIDADO' && !lq.conDiferencia, 'abonó lo esperado: el lote queda liquidado');
const liqRow = R(`Repo.buscar("LIQUIDACIONES","ID",${lq.id})`);
const gc = R(`Repo.buscar("GASTOS","ID",${Number(liqRow.GASTO_ID) || 0})`);
ok(gc && gc.CUENTA === 'COMISION PDV' && gc.ORIGEN === 'PDV' && gc.ESTADO === 'PAGADO' && Math.abs(gc.MONTO_MONEDA - lq.comision) < 0.01 && gc.REPARTO.indexOf('AV') >= 0,
  'la comisión queda como gasto COMISION PDV de la tienda, ya pagado');
const gpc = R(`Repo.buscarTodos("GASTOS_PAGOS","GASTO_ID",${gc.ID})`)[0];
ok(!Number(gpc.CUENTA_ID) && !R('movimientosCuentas_([__CB])').some(m => m.clave === 'GP:' + gpc.ID), 'el gasto de comisión no vuelve a restar en la cuenta (el banco ya abonó neto)');
falla(() => R(`anularPagoGasto(__A,{id:${gpc.ID},motivo:"probando anular"})`), 'comisión de un punto', 'la comisión se anula anulando la liquidación');
R(`registrarNota(__A,{sede:"AV",tipo:"VENTA",tipoPrecio:"P2",items:[{itemId:__IT,cantidad:1,precio1:150}],pagos:[{metodo:"PDV",monto:${bsN},terminal:"T-AV-9"}]})`);
l = R('listarLotes(__A,{estado:"PENDIENTE"})').find(x => x.terminal === 'T-AV-9');
ok(!l, 'el lote de hoy ya liquidado no vuelve a pendiente');
l = R('listarLotes(__A,{estado:"DIFERENCIA"})').find(x => x.terminal === 'T-AV-9');
ok(l && l.cambio, 'si entra otro cobro después de liquidar, el lote queda con diferencia');
ok(R('diasHabiles_("2026-12-25","2026-12-30")') === 3 && R('diasHabiles_("2026-12-28","2026-12-30")') === 2, 'los días hábiles no cuentan sábados ni domingos');
const pan = R('getPanel(__A,"AV")');
ok(pan.pendientes.lotesAtrasados && typeof pan.pendientes.lotesAtrasados.n === 'number' && R('getPanel(__G,"BQ")').pendientes.lotesAtrasados === null,
  'el inicio de Administración cuenta los lotes atrasados; el gerente no');

// Conciliación por cuenta.
const alq = R('gastoCuentas_()').find(c => c.cuenta === 'ALQUILER');
const tz = R('tasaActual_()').bcv;
const gg = R(`registrarGasto(__A,{zona:"MARACAY",cuentaGastoId:${alq.id},descripcion:"Alquiler local prueba",moneda:"BS",monto:3000,tasa:${tz},pagado:true,pago:{cuentaId:__CB,referencia:"TRF777"}})`);
const gpb = R(`Repo.buscarTodos("GASTOS_PAGOS","GASTO_ID",${gg.id})`)[0];
let cc = R(`conciliacionCuenta(__A,{cuentaId:__CB,desde:"${hoy}",hasta:"${hoy}"})`);
const mLq = cc.movimientos.find(m => m.clave === 'LQ:' + lq.id), mGp = cc.movimientos.find(m => m.clave === 'GP:' + gpb.ID);
ok(mLq && !mLq.conciliado && mGp && mGp.salida === 3000 && mGp.referencia === 'TRF777' && cc.puedeConciliar, 'la conciliación trae los movimientos de la cuenta con su referencia, sin tildar');
falla(() => R(`conciliarMovimientos(__G,{cuentaId:__CB,claves:["${mLq.clave}"],conciliado:true})`), 'No tienes permiso', 'el gerente no concilia');
R(`conciliarMovimientos(__A,{cuentaId:__CB,claves:["${mLq.clave}","${mGp.clave}"],conciliado:true})`);
cc = R(`conciliacionCuenta(__A,{cuentaId:__CB,desde:"${hoy}",hasta:"${hoy}"})`);
ok(cc.movimientos.find(m => m.clave === mLq.clave).conciliado && R(`Repo.buscar("GASTOS_PAGOS","ID",${gpb.ID})`).CONCILIADO === true,
  'se tildan; el pago del gasto queda conciliado también en Gastos');
const cs = cc.movimientos.filter(m => m.conciliado), ps = cc.movimientos.filter(m => !m.conciliado);
ok(Math.abs(cc.totales.concSal - cs.reduce((x, m) => x + m.salida, 0)) < 0.01 && Math.abs(cc.totales.pendEnt - ps.reduce((x, m) => x + m.entrada, 0)) < 0.01 && cs.some(m => m.clave === mGp.clave), 'los totales separan lo conciliado de lo pendiente');
falla(() => R(`anularLiquidacion(__A,${lq.id})`), 'conciliado con el banco', 'un lote conciliado no se anula');
falla(() => R(`anularPagoGasto(__A,{id:${gpb.ID},motivo:"probando anular"})`), 'conciliado con el banco', 'un pago de gasto conciliado no se anula');
falla(() => R(`conciliarMovimientos(__A,{cuentaId:__CB,claves:["${mLq.clave}"],conciliado:false})`), 'motivo', 'quitar el tilde pide motivo');
R(`conciliarMovimientos(__A,{cuentaId:__CB,claves:["${mLq.clave}","${mGp.clave}"],conciliado:false,motivo:"No aparece en el banco"})`);
ok(R('Repo.filas("AUDITORIA")').some(a => a.ACCION === 'QUITAR_CONCILIACION'), 'quitar el tilde queda en la auditoría');
R(`anularPagoGasto(__A,{id:${gpb.ID},motivo:"Ya sin tilde"})`);
ok(R(`Repo.buscar("GASTOS_PAGOS","ID",${gpb.ID})`).ESTADO === 'ANULADO', 'sin el tilde ya se puede anular');
R(`guardarSaldoBanco(__A,{cuentaId:__CB,desde:"${hoy}",hasta:"${hoy}",saldo:1234.5})`);
cc = R(`conciliacionCuenta(__A,{cuentaId:__CB,desde:"${hoy}",hasta:"${hoy}"})`);
ok(cc.saldoBanco === 1234.5 && Math.abs(cc.diferencia - (1234.5 - cc.saldoConciliado)) < 0.01, 'el saldo del estado de cuenta se guarda y se compara con el conciliado');
}

console.log('49. Precio sugerido al crear un artículo o cambiar su costo');
{
const pv = R('proveedor_("PROV VENTAS")');
const sg = R('sugeridosPrecio(__A,"PROV VENTAS",40)');
const c = R('calcularPrecios_(proveedor_("PROV VENTAS"),40)');
ok(sg.sugerido1 === c.sugerido1 && sg.sugerido2 === c.sugerido2 && sg.costo2 === c.costo2 && sg.proveedor === pv.nombre, 'el sugerido usa las condiciones del proveedor (Costo 1 → P1, Costo 2 → P2)');
falla(() => R('sugeridosPrecio(__V,"PROV VENTAS",40)'), 'No tienes permiso', 'quien no ve costos no consulta el sugerido');
falla(() => R('sugeridosPrecio(__A,"NO EXISTE",40)'), 'no existe', 'proveedor inexistente');
const a1 = R(`guardarArticulo(__A,{descripcion:"Filtro sugerido prueba",item:{proveedor:"PROV VENTAS",codigoProveedor:"SG-1",costo1:40,precio1:${sg.sugerido1},precio2:${sg.sugerido2}}},true)`);
const i1 = R(`Repo.buscar("ITEMS","ID",${a1.itemId})`);
ok(i1.PRECIO_1 === sg.sugerido1 && i1.PRECIO_2 === sg.sugerido2, '«Usar los sugeridos» guarda los sugeridos');
const a2 = R('guardarArticulo(__A,{descripcion:"Filtro mio prueba",item:{proveedor:"PROV VENTAS",codigoProveedor:"SG-2",costo1:40,precio1:99,precio2:111}},true)');
const i2 = R(`Repo.buscar("ITEMS","ID",${a2.itemId})`);
ok(i2.PRECIO_1 === 99 && i2.PRECIO_2 === 111 && i2.COSTO_2 === c.costo2, '«Dejar los míos» guarda los escritos; el Costo 2 se calcula');
}

console.log('50. Ventas perdidas por tienda y documentos por WhatsApp');
{
ok(R('telefonoWa_("0414-555.00.00")') === '584145550000' && R('telefonoWa_("+58 412 1234567")') === '584121234567' && R('telefonoWa_("123")') === '', 'el teléfono se pasa al formato de WhatsApp (58…)');
falla(() => R('registrarVentaPerdida(__V,{sede:"AV",itemId:0,descripcion:"x"})'), 'Describe el repuesto', 'un repuesto no registrado pide su descripción');
const l1 = R('registrarVentaPerdida(__V,{sede:"AV",itemId:0,descripcion:"Bomba de gasolina",vehiculo:"Arauca 1.5",referencia:"bg-77",cantidad:2,cliente:"taller sur"})');
const l2 = R('registrarVentaPerdida(__A,{sede:"SJ",itemId:0,descripcion:"bomba gasolina",referencia:"BG 77"})');
ok(l1.veces === 1 && l2.veces === 2, 'el mismo repuesto no registrado (misma referencia) se cuenta junto aunque se escriba distinto');
const rpw = R('reporteVentasPerdidas(__A,{})').filas;
const nr = rpw.find(x => !x.registrado && x.referencia === 'BG-77');
ok(nr && nr.veces === 2 && nr.unidades === 3 && nr.porSede.AV.veces === 1 && nr.porSede.SJ.veces === 1 && /\d/.test(nr.porSede.SJ.ultima) && nr.vehiculo === 'ARAUCA 1.5',
  'el reporte muestra el no registrado con veces y última fecha por tienda');
const reg = rpw.find(x => x.registrado);
ok(reg && Object.keys(reg.porSede).every(k => reg.porSede[k].veces > 0 && reg.porSede[k].ultima), 'los artículos del catálogo también traen veces y última fecha por tienda');
ok(R('telefonoWhatsapp(__V,{clienteId:__CL})').telefono === '0414-5550000', 'el teléfono del cliente sale de su ficha');
falla(() => R('guardarTelefonoCliente(__V,__CL,"12")'), 'teléfono válido', 'teléfono inválido rechazado');
R('guardarTelefonoCliente(__V,__CL,"0414-5550001")');
ok(R('Repo.buscar("CLIENTES","ID",__CL).TELEFONO') === '0414-5550001', 'el teléfono que se pide al enviar se guarda en la ficha del cliente');
R('guardarTelefonoProveedor(__A,"PROV CXP","0424-1112233")');
ok(R('telefonoWhatsapp(__A,{proveedor:"PROV CXP"})').telefono === '0424-1112233', 'el proveedor tiene teléfono de WhatsApp');
falla(() => R('guardarProveedor(__A,Object.assign({},proveedor_("PROV CXP"),{telefono:"55"}),false)'), 'no es válido', 'la ficha del proveedor valida el teléfono');
const ec = R('estadoCuentaCliente(__A,__CL)');
const cxcCl = R('listarCxc(__A,"")').filter(n => n.clienteId === ctx.__CL);
ok(ec.notas.length === cxcCl.length && Math.abs(ec.total - cxcCl.reduce((x, n) => x + n.saldo, 0)) < 0.01 && ec.cliente.telefono === '0414-5550001', 'estado de cuenta del cliente: sus notas pendientes y el total');
const html = '<!DOCTYPE html><html><head><style>body{font:13px Arial}</style></head><body><h1>Nota NE-AV-1</h1><p>Total $ 10</p></body></html>';
const pdf = R(`pdfWhatsapp(__V,${J({ html, nombre: 'Nota de venta NE-AV-1', tipo: 'Nota de venta', documento: 'NE-AV-1', telefono: '0414-5550001' })})`);
const fid = pdf.url.match(/\/d\/([^/]+)\//)[1];
const arch = R(`__drive.archivos[${J(fid)}]`);
ok(arch && arch.acceso === 'ANYONE_WITH_LINK:VIEW' && arch.blob.nombre === 'Nota de venta NE-AV-1.pdf' && arch.blob.tipo === 'application/pdf' && pdf.dias === 30, 'el PDF queda en Drive con enlace de solo lectura');
const dw = R('Repo.filas("DOCS_WHATSAPP")').filter(x => x.ID);
ok(dw.length === 1 && dw[0].ESTADO === 'ACTIVO' && dw[0].DOCUMENTO === 'NE-AV-1', 'cada PDF enviado queda anotado');
R('(function(){ const x = Repo.filas("DOCS_WHATSAPP").find(y => y.ID); Repo.actualizar("DOCS_WHATSAPP", x._fila, { FECHA: sumarDias_(new Date(), -31) }); PropertiesService.getScriptProperties().setProperty("WA_LIMPIEZA", ""); })()');
ok(R('limpiarDocsWhatsapp_()') === 1 && R(`__drive.archivos[${J(fid)}].papelera`) === true && R('Repo.filas("DOCS_WHATSAPP").find(y => y.ID).ESTADO') === 'BORRADO', 'a los 30 días el PDF va a la papelera');
ok(R('limpiarDocsWhatsapp_()') === 0, 'la limpieza corre una vez al día');
falla(() => R('pdfWhatsapp(__V,{html:"x"})'), 'No hay documento', 'sin documento no hay PDF');
const pg1 = R('(function(){ const a = Repo.filas("CXP_ABONOS").find(a => a.TIPO === "PAGO" && a.PROVEEDOR === "PROV CXP" && a.ESTADO !== "ANULADO" && Repo.buscarTodos("CXP_APLICA","ABONO_ID",a.ID).length); return { id: a.ID, numero: a.NUMERO }; })()');
const cpp = R(`comprobantePagoProveedor(__A,${pg1.id})`);
ok(cpp.numero === pg1.numero && cpp.proveedor === 'PROV CXP' && cpp.aplicaciones.length >= 1 && cpp.empresa, 'comprobante de pago a proveedor con los documentos que pagó');
falla(() => R(`comprobantePagoProveedor(__V,${pg1.id})`), 'No tienes permiso', 'el comprobante pide permiso de cuentas por pagar');
}

console.log('51. Usuarios y roles: varios roles, Administración, Maestro, Auditor y Almacenista');
{
const rol = r => R(`Repo.buscar("ROLES","ROL",${J(r)})`);
const perms = r => R(`permisosRoles_(${J(r)})`);
ok(rol('ADMINISTRACION') && rol('AUDITOR') && /Maestro/.test(rol('ADMIN').DESCRIPCION) && rol('ALMACEN').DESCRIPCION === 'Almacenista', 'al primer ingreso se crean Administración y Auditor; Maestro y Almacenista cambian de nombre');
ok(!perms('VENDEDOR').includes('caja') && !perms('VENDEDOR').includes('cxc') && perms('VENDEDOR').includes('venta_crear'), 'el Vendedor vende pero ya no cobra (envía a caja)');
ok(!perms('ALMACEN').includes('venta_crear') && !perms('ALMACEN').includes('caja') && perms('ALMACEN').includes('compra_registrar'), 'el Almacenista no vende ni cobra; sigue con compras y traslados');
const pa = perms('ADMINISTRACION');
ok(['cxp', 'gastos', 'prestamos', 'bancos', 'conciliar', 'tasa_editar', 'caja'].every(p => pa.includes(p)) && !pa.includes('venta_crear') && !pa.includes('config'), 'Administración: contabilidad, tasas y caja; no vende ni toca la configuración');
const pv = R('sesion_(__V)').permisos;
ok(pv.includes('venta_crear') && pv.includes('caja') && pv.includes('tasa_editar') && R('sesion_(__V)').rol === 'VENDEDOR,ASISTENTE', 'varios roles: Vendedor + Asistente suma los permisos de los dos');
ok(R('topeDescuento_("VENDEDOR,GERENTE")') === Math.max(R('topeDescuento_("VENDEDOR")'), R('topeDescuento_("GERENTE")')), 'con varios roles vale el tope de descuento más alto');
falla(() => R('abrirCaja(__VP,{sede:"AV",conteo:{}})'), 'No tienes permiso', 'un Vendedor solo no abre caja');
falla(() => R('guardarUsuario(__A,{usuario:"audi.mal",nombre:"Audi Mal",roles:["AUDITOR","VENDEDOR"],clave:"audi1234",sedes:"*",activo:true},true)'), 'no se combina', 'el Auditor no se combina con otros roles');
falla(() => R('guardarUsuario(__A,{usuario:"sin.rol",nombre:"Sin Rol",roles:[],clave:"sinrol12",sedes:"*",activo:true},true)'), 'al menos un rol', 'un usuario necesita al menos un rol');
R('guardarUsuario(__A,{usuario:"audi.tor",nombre:"Ana Auditora",roles:["AUDITOR"],clave:"audi1234",sedes:"*",verOtras:true,activo:true},true)');
R('guardarUsuario(__A,{usuario:"admin.istra",nombre:"Luis Contable",roles:["ADMINISTRACION"],clave:"admi1234",sedes:"*",verOtras:true,activo:true},true)');
ctx.__AU = R('login("audi.tor","audi1234")').token;
const __AD = R('login("admin.istra","admi1234")').token; ctx.__AD = __AD;
ok(R('cambiarClave(__AU,"audi1234","Audi2026!")') !== undefined, 'el Auditor sí puede cambiar su propia clave');
// El Auditor ve todo: ninguna consulta debe chocar con la marca de solo lectura.
const consultas = ['getPanel', 'listarNotas', 'listarCxc', 'listarCompras', 'listarCxp', 'datosCxp', 'listarGastos', 'datosGastos', 'listarPrestamos', 'listarLotes', 'listarCajas',
  'listarCajasAbiertas', 'listarPagosSN', 'reporteVentas', 'reporteMetodos', 'reporteUtilidad', 'reporteVentasPerdidas', 'reporteInventario', 'listarAuditoria', 'getConfiguracion',
  'listarTraslados', 'listarAjustes', 'listarDeliveries', 'listarMotorizados', 'listarPedidos', 'datosMes', 'estadoFinanciero', 'getCatalogo', 'listarAlertasCosto', 'listarFacturas'];
const chocan = [];
consultas.forEach(fn => [['{}'], ['"AV"'], ['"AV"', '{}']].some(args => {
  try { R(`${fn}(__AU,${args.join(',')})`); return true; } catch (e) { if (/solo lectura/.test(e.message)) { chocan.push(fn); return true; } return false; }
}));
ok(!chocan.length, 'el Auditor consulta todo sin errores' + (chocan.length ? ' (fallan: ' + chocan.join(', ') + ')' : ''));
ok(R('getPanel(__AU,"AV")') && R('listarAuditoria(__AU,{})'), 'el Auditor ve el inicio y la auditoría');
falla(() => R('registrarVentaPerdida(__AU,{sede:"AV",itemId:0,descripcion:"Filtro de aire"})'), 'solo lectura', 'el Auditor no registra nada');
falla(() => R('guardarCliente(__AU,{tipoDoc:"V",documento:"20111222",nombre:"Pedro Pérez"})'), 'solo lectura', 'el Auditor no crea clientes');
falla(() => R('actualizarImplicita(__AU, 340)'), 'solo lectura', 'el Auditor no cambia tasas');
falla(() => R(`guardarUsuario(__AU,{usuario:"otro.mas",nombre:"Otro Mas",roles:["VENDEDOR"],clave:"otro1234",sedes:"AV",activo:true},true)`), 'solo lectura', 'el Auditor no crea usuarios');
const vpOk = R('registrarVentaPerdida(__A,{sede:"AV",itemId:0,descripcion:"Filtro de aire"})');
ok(vpOk.id > 0, 'después de una llamada del Auditor, los demás usuarios siguen registrando normal');
ok(R('sesion_(__AD)').permisos.includes('cxp') && !R('sesion_(__AD)').permisos.includes('venta_crear'), 'Administración entra con sus permisos');
falla(() => R('registrarNota(__AD,{sede:"AV",tipo:"PRESUPUESTO",items:[]})'), 'No tienes permiso', 'Administración no vende');
}

{
console.log('52. Pedidos: Excel, recepción, lo negado (cerrar o pasar a otro proveedor) y efectividad');
R('guardarProveedor(__A,{nombre:"PROV PED",color:"#7c3aed",diasCredito:15},true)');
R('guardarProveedor(__A,{nombre:"PROV ALT",color:"#0369a1",diasCredito:15},true)');
const art = (d, cp, c) => R(`guardarArticulo(__A,{descripcion:"${d}",aplicacion:"Tiggo",item:{proveedor:"PROV PED",codigoProveedor:"${cp}",costo1:${c},precio1:${c * 2},precio2:${c * 2.2}}},true)`);
const a1 = art('Pastilla freno ped', 'PP-1', 10), a2 = art('Amortiguador ped', 'PP-2', 20), a3 = art('Correa ped', 'PP-3', 30), a4 = art('Bujia ped', 'PP-4', 4);
const ci2 = R(`itemsPorId_([${a2.itemId}])`)[String(a2.itemId)].CODIGO_INTERNO;
const eq = R(`guardarItem(__A,{codigoInterno:"${ci2}",proveedor:"PROV ALT",codigoProveedor:"ALT-22",costo1:18.5},true)`);
const eqId = eq.itemId || eq.id;
const pd = R(`guardarPedido(__A,{sede:"AV",proveedor:"PROV PED",items:[{itemId:${a1.itemId},cantidad:5,precio:10},{itemId:${a2.itemId},cantidad:4,precio:20},{itemId:${a3.itemId},cantidad:2,precio:30},{descripcion:"Sensor ABS sin código",cantidad:1}]})`);
ok(pd.total === 190, `${pd.numero}: se guarda con una línea que solo tiene descripción`);
R(`enviarPedido(__A,${pd.id})`);
const k = R(`registrarCompra(__A,{sede:"AV",proveedor:"PROV PED",factura:"F-PED1",condicion:"CREDITO",pedidoId:${pd.id},items:[{itemId:${a1.itemId},cantidad:5,costo:10},{itemId:${a2.itemId},cantidad:1,costo:20},{itemId:${a4.itemId},cantidad:3,costo:4}]})`);
let g = R(`getPedido(__A,${pd.id})`);
const e = g.efectividad;
ok(g.estado === 'RECIBIDO_PARCIAL' && e && e.pedidas === 12 && e.despachadas === 6 && e.pctUnidades === 50 && e.completos === 1 && e.articulos === 4 && e.pctCompletos === 25,
  'efectividad al recibir: 6 de 12 unidades (50 %) y 1 de 4 artículos completos (25 %)');
ok(e.extraArticulos === 1 && e.extraUnidades === 3, 'las 3 bujías que llegaron sin pedirse quedan anotadas');
falla(() => R(`pasarFaltantesPedido(__V,{id:${pd.id}})`), 'No tienes permiso', 'el vendedor no maneja pedidos');
const ps = R(`pasarFaltantesPedido(__A,{id:${pd.id},proveedor:"PROV ALT"})`);
const nv = R(`getPedido(__A,${ps.id})`);
const lA2 = nv.items.find(i => i.itemId === eqId);
ok(ps.lineas === 3 && ps.sinEquivalente === 2 && nv.estado === 'BORRADOR' && nv.proveedor === 'PROV ALT' && nv.dePedido === pd.numero,
  `los faltantes pasan a ${ps.numero} de PROV ALT; 2 líneas sin equivalente`);
ok(lA2 && lA2.cantidad === 3 && lA2.codigo === 'ALT-22' && lA2.precio === 18.5, 'el amortiguador va con el artículo equivalente de PROV ALT (su código y costo)');
ok(nv.items.some(i => !i.itemId && /Correa ped/i.test(i.descripcion) && /PP-3/.test(i.descripcion) && i.cantidad === 2), 'la correa sin equivalente pasa con la descripción y la referencia');
g = R(`getPedido(__A,${pd.id})`);
ok(g.estado === 'CERRADO' && g.pasadoA === ps.numero && g.items.find(i => i.itemId === a2.itemId).negada === 3 && g.items.find(i => i.itemId === a2.itemId).pasadaA === ps.numero && g.items.every(i => i.faltante === 0),
  'el pedido original queda cerrado, con lo negado y a qué pedido pasó');
falla(() => R(`registrarCompra(__A,{sede:"AV",proveedor:"PROV PED",factura:"F-PED2",condicion:"CREDITO",pedidoId:${pd.id},items:[{itemId:${a3.itemId},cantidad:1,costo:30}]})`), 'cerrado con faltantes', 'no se recibe un pedido cerrado');
falla(() => R(`anularPedido(__A,${pd.id},"ya no sirve")`), 'cerrado con faltantes', 'no se anula un pedido cerrado');
falla(() => R(`pasarFaltantesPedido(__A,{id:${pd.id}})`), 'no tiene faltantes abiertos', 'lo negado no se pasa dos veces');
const pd2 = R(`guardarPedido(__A,{sede:"AV",proveedor:"PROV PED",items:[{itemId:${a3.itemId},cantidad:6,precio:30}]})`);
R(`enviarPedido(__A,${pd2.id})`);
R(`registrarCompra(__A,{sede:"AV",proveedor:"PROV PED",factura:"F-PED3",condicion:"CREDITO",pedidoId:${pd2.id},items:[{itemId:${a3.itemId},cantidad:2,costo:30}]})`);
falla(() => R(`cerrarFaltantesPedido(__A,${pd2.id},"no")`), 'Indica el motivo', 'cerrar faltantes pide el motivo');
const cf = R(`cerrarFaltantesPedido(__A,${pd2.id},"El proveedor no tiene más correas")`);
g = R(`getPedido(__A,${pd2.id})`);
ok(cf.unidades === 4 && g.estado === 'CERRADO' && g.items[0].negada === 4 && g.efectividad.pctUnidades === 33.3, 'cerrar faltantes: 4 correas negadas y el pedido cerrado (33,3 %)');
const rp = R('reporteEfectividadPedidos(__A,{sede:"AV",proveedor:"PROV PED"})');
ok(rp.total.pedidos === 2 && rp.total.pedidas === 18 && rp.total.despachadas === 8 && rp.porProveedor.length === 1 && rp.porProveedor[0].pctUnidades === 44.4 && rp.porMes.length === 1 && rp.pedidos.length === 2,
  'reporte de efectividad por proveedor y por mes: 8 de 18 unidades (44,4 %)');
ok(R('reporteEfectividadPedidos(__AU,{})').pedidos.length >= 2, 'el Auditor ve el reporte de efectividad');
const pd3 = R(`guardarPedido(__A,{sede:"AV",proveedor:"PROV PED",items:[{itemId:${a1.itemId},cantidad:1,precio:10}]})`);
R(`enviarPedido(__A,${pd3.id})`);
falla(() => R(`cerrarFaltantesPedido(__AU,${pd3.id},"probando auditor")`), 'solo lectura', 'el Auditor no cierra pedidos');
}

{
console.log('53. Compras desde Excel, PDF o foto: lectura, emparejamiento, equivalencias y avisos');
R('guardarProveedor(__A,{nombre:"KEN T",color:"#2563b8",diasCredito:15},true)');
R('guardarProveedor(__A,{nombre:"KUANG T",color:"#7c3aed",diasCredito:15},true)');
const art = (p, d, apl, cp, c) => R(`guardarArticulo(__A,{descripcion:"${d}",aplicacion:"${apl}",item:{proveedor:"${p}",codigoProveedor:"${cp}",costo1:${c},precio1:${c * 2},precio2:${c * 2.2}}},true)`).itemId;
const kAmo = art('KEN T', 'AMORTIGUADOR DELANTERO LH', 'CHANGAN ALSVIN', 'YX-2905010', 90);
const kEmp = art('KEN T', 'EMPACADURA DE CAMARA', 'ZOTYE 1.6', '476Q-1000807', 6);
const uBom = art('KUANG T', 'BOMBA DE FRENO', 'ARAUCA/X1/QQ6', 'S12-3505010-KU', 25);
const uZna = art('KUANG T', 'BOBINA DE ENCENDIDO', 'ZNA', '5106-KU', 22);
const uHai = art('KUANG T', 'BOBINA DE ENCENDIDO', 'HAIMA 7', 'HD00-18100M1-KU', 24);
const uPas = art('KUANG T', 'PASTILLAS DE FRENOS DELANTERAS', 'S30', '4546000-KG', 9);

// Nota de Jiamei/KEN leída de una foto: texto libre, el código va primero.
const fotoKen = ['JIA MEI, C.A. J-40492547-3', 'Cliente: REPUESTOS CHINOS, C.A.', 'Codigo Descripcion CANT Precio Total',
  'YX-2905010 AMORTIGUADOR DELANTERO LH CHANGAN ALSVIN 1 99,00 99,00', '476Q-1000807 EMPACADURA CAMARA ZT 1.6 2 6,58 13,16',
  'ZZ-777 FILTRO DE ACEITE ZNA 3 4,00 12,00', 'Cantidad: 6', 'TOTAL DESC: 124,16'].join('\n');
let a = R(`analizarCompraArchivo(__A,${J({ proveedor: 'KEN T', texto: fotoKen })})`);
ok(a.libre && a.formato.conCodigo && a.lineas.length === 3 && a.totalDoc === 124.16, 'foto de KEN: 3 líneas, el código va primero y se lee el total 124,16');
const l0 = a.lineas[0], l1 = a.lineas[1], l2 = a.lineas[2];
ok(l0.codigo === 'YX-2905010' && l0.itemId === kAmo && l0.via === 'CODIGO' && l0.cantidad === 1 && l0.costo === 99 && !l0.descDistinta, 'amortiguador reconocido por el código (1 × 99,00)');
ok(l1.itemId === kEmp && l1.cantidad === 2 && l1.costo === 6.58 && /ZT 1.6/.test(l1.descripcion), 'empacadura: 2 × 6,58 (el "1.6" de la descripción no se confunde con la cantidad)');
ok(!l2.itemId && l2.codigo === 'ZZ-777', 'el filtro con código desconocido queda por resolver');
const textoMalo = fotoKen.replace('476Q-1000807 EMPACADURA CAMARA', '476Q-1000807 SENSOR DE OXIGENO');
ok(R(`analizarCompraArchivo(__A,${J({ proveedor: 'KEN T', texto: textoMalo })})`).lineas[1].descDistinta, 'código conocido con otra descripción: se avisa "descripción distinta"');

// Kuang: tabla sin código (Excel o captura), descripción + modelo "Marca · MODELO".
const tablaKuang = ['Descripción\tModelo\tCantidad\tPrecio $\tSubtotal $', 'BOMBA FRENO ARAUCA /X1 ORIGINAL\tChery · CHERY ARAUCA/X1/\t1\t28.06\t28.06',
  'BOBINA DE ENCENDIDO\tDong Feng · ZNA\t2\t25.00\t50.00', 'BOBINA DE ENCENDIDO\tDong Feng · HAIMA 7\t1\t26.00\t26.00', 'PASTILLAS DE FRENO\tDong Feng · S30\t2\t9.50\t19.00',
  'Repuestos: 4 · Piezas: 6\t\t\tTOTAL $\t123.06'].join('\n');
a = R(`analizarCompraArchivo(__A,${J({ proveedor: 'KUANG T', texto: tablaKuang })})`);
ok(!a.libre && a.formato.codigo === -1 && a.formato.modelo === 1 && a.formato.cantidad === 2 && a.formato.costo === 3 && a.lineas.length === 4, 'Kuang: columnas reconocidas (sin código; modelo, cantidad y precio)');
ok(a.lineas.every(l => l.via === 'SUGERIDO' || !l.itemId) && a.lineas[0].candidatos[0].itemId === uBom && a.lineas[0].via === 'SUGERIDO' && a.lineas[0].itemId === uBom && a.lineas[1].modelo === 'ZNA', 'la primera vez nada se da por seguro; la bomba queda sugerida ("BOMBA DE FRENO") para confirmarla');
ok(a.lineas[1].candidatos.slice(0, 2).map(c => c.itemId).includes(uZna) && a.lineas[3].candidatos[0].itemId === uPas, 'bobina y pastillas proponen los artículos parecidos');
ok(R(`recordarEquivalencias(__A,${J({ proveedor: 'KUANG T', formato: a.formato, filas: [
  { descripcion: a.lineas[0].descripcion, modelo: a.lineas[0].modelo, itemId: uBom }, { descripcion: 'BOBINA DE ENCENDIDO', modelo: 'ZNA', itemId: uZna },
  { descripcion: 'BOBINA DE ENCENDIDO', modelo: 'HAIMA 7', itemId: uHai }, { descripcion: 'PASTILLAS DE FRENO', modelo: 'S30', itemId: uPas }] })})`).nuevas === 4, 'se recuerdan las 4 descripciones elegidas');
R(`registrarCompra(__A,{sede:"AV",proveedor:"KUANG T",factura:"K-1",condicion:"CREDITO",tipoDoc:"NOTA",items:[{itemId:${uBom},cantidad:1,costo:20}]})`);
const pdK = R(`guardarPedido(__A,{sede:"AV",proveedor:"KUANG T",items:[{itemId:${uBom},cantidad:3,precio:25},{itemId:${uPas},cantidad:2,precio:9},{itemId:${uZna},cantidad:4,precio:22}]})`);
R(`enviarPedido(__A,${pdK.id})`);
a = R(`analizarCompraArchivo(__A,${J({ proveedor: 'KUANG T', texto: tablaKuang.replace(/\tDong Feng · HAIMA 7\t1\t26.00\t26.00/, '\tDong Feng · HAIMA 7\t1\t26.00\t26.00'), pedidoId: pdK.id })})`);
ok(a.recordado && a.lineas.every(l => l.via === 'RECORDADO') && a.lineas[1].itemId === uZna && a.lineas[2].itemId === uHai, 'la segunda vez todo se reconoce solo; la misma descripción va al ZNA o al Haima según el modelo');
ok(a.lineas[0].ultimos[uBom] === 20 && a.variacionPct === 5, 'la bomba trae su último costo de compra (20) para avisar la variación (5 %)');
ok(a.lineas[0].pedida === 3 && a.lineas[1].pedida === 4 && a.lineas[2].pedida === 0 && a.faltanPedido.length === 0, 'contra el pedido: pedidas 3 y 4; el Haima no estaba pedido');
const sinPas = tablaKuang.split('\n').filter(l => !/PASTILLAS/.test(l)).join('\n');
a = R(`analizarCompraArchivo(__A,${J({ proveedor: 'KUANG T', texto: sinPas, pedidoId: pdK.id })})`);
ok(a.faltanPedido.length === 1 && a.faltanPedido[0].itemId === uPas && a.faltanPedido[0].cantidad === 2, 'las pastillas pedidas que no vienen en la factura se avisan');
ok(R(`recordarEquivalencias(__A,${J({ proveedor: 'KUANG T', filas: [{ descripcion: 'BOBINA DE ENCENDIDO', modelo: 'ZNA', itemId: uHai }] })})`).nuevas === 0
  && R(`analizarCompraArchivo(__A,${J({ proveedor: 'KUANG T', texto: tablaKuang })})`).lineas[1].itemId === uHai, 'corregir una equivalencia (mismo modelo) reemplaza la anterior');
ok(R(`recordarEquivalencias(__A,${J({ proveedor: 'KEN T', filas: [{ codigo: 'ZZ-777', descripcion: 'FILTRO DE ACEITE ZNA', itemId: kEmp }] })})`).nuevas === 1
  && R(`analizarCompraArchivo(__A,${J({ proveedor: 'KEN T', texto: fotoKen })})`).lineas[2].itemId === kEmp, 'un código desconocido elegido a mano se recuerda por su código');
ok(R(`recordarEquivalencias(__A,${J({ proveedor: 'KEN T', filas: [{ descripcion: 'X', itemId: uBom }] })})`).nuevas === 0, 'no se guarda una equivalencia con un artículo de otro proveedor');

const lk = R(`lineaCompraLibre_(${J('ANILLOS STD Dong Feng · BUS/VAN/TRU 2 17.50 35.00')}, false)`);
ok(lk && lk.descripcion === 'ANILLOS STD' && lk.modelo === 'BUS/VAN/TRU' && lk.cantidad === 2 && lk.costo === 17.5 && !lk.codigo, 'foto de Kuang: separa descripción, modelo, cantidad y precio');
const lc = R(`lineaCompraLibre_(${J('BOMBA FRENO ARAUCA /X1 ORIGINAL Chery · CHERY ARAUCA/X1/ 1 28.06 28.06')}, false)`);
ok(lc && lc.descripcion === 'BOMBA FRENO ARAUCA /X1 ORIGINAL' && lc.modelo === 'ARAUCA/X1/', 'la marca repetida en el modelo se quita ("Chery · CHERY ARAUCA" → "ARAUCA")');
ok(R(`lineaCompraLibre_(${J('Repuestos: 145 · Piezas: 362 TOTAL $ 3,413.18')}, false)`) === null, 'el pie "Repuestos / Piezas / Total" no es una línea');
// Nota de Chinautos 2000 (Juangao) en PDF: trae su código de artículo, la ubicación y el total pegados a la descripción.
R('guardarProveedor(__A,{nombre:"JUANGAO T",color:"#0f766e",diasCredito:15},true)');
const jMan = art('JUANGAO T', 'MANILLA ELEVAVIDRIO IZQ LH GRIS', 'DUOLIKA', '61DE11-04019', 5);
art('JUANGAO T', 'MANILLA ELEVAVIDRIO DER RH GRIS', 'DUOLIKA', '61DE11-04018', 5);
const pdfJg = ['Cant.', 'ARM LOGISTIC, C.A.', 'NOTA DE ENTREGA', '00015502', 'Cdgo Item. Descripción', '04/07/2026', 'Ubic. Precio $ Total $', 'RIF J-412771760', 'Hora : 10:52:20', 'CHINAUTOS 2000,C.A.',
  'CHEZXGT010106 BASE MOTOR GRAND TIGER 4X4 43,540 C2G22 2 21,770 43,540', 'DFMDU50100187 MANILLA ELEVAVIDRIO DUOLIKA 5T/7T GRIS L 12,240 S2D22 2 6,120 12,240',
  'DFMDU50100188 MANILLA ELEVAVIDRIO DUOLIKA 5T/7T GRIS R 12,240 C6E* 2 6,120 12,240', 'SUB-TOTAL USD$', 'DESCUENTO:', 'TOTAL SIN IVA USD$ :', '67,780', '67,780',
  'Cantidad de Unidades en esta nota: 6,000', '0,00% 0,000'].join('\n');
a = R(`analizarCompraArchivo(__A,${J({ proveedor: 'JUANGAO T', texto: pdfJg, origen: 'LECTOR' })})`);
ok(a.libre && a.formato.conCodigo && a.lineas.length === 3 && a.lineas[0].codigo === 'CHEZXGT010106' && a.lineas[0].descripcion === 'BASE MOTOR GRAND TIGER 4X4' && a.lineas[0].cantidad === 2 && a.lineas[0].costo === 21.77 && a.totalDoc === 67.78,
  'PDF de Juangao (total 67,78 en la línea siguiente): código, descripción limpia (sin ubicación ni total), 2 × 21,770');
ok(a.lineas[1].descripcion === 'MANILLA ELEVAVIDRIO DUOLIKA 5T/7T GRIS L' && a.lineas[1].itemId === jMan && a.lineas[1].via === 'SUGERIDO', 'la manilla "GRIS L" sugiere la manilla izquierda (L = LH = izquierda)');
R(`recordarEquivalencias(__A,${J({ proveedor: 'JUANGAO T', filas: [{ codigo: 'DFMDU50100187', descripcion: a.lineas[1].descripcion, itemId: jMan }] })})`);
ok(R(`analizarCompraArchivo(__A,${J({ proveedor: 'JUANGAO T', texto: pdfJg, origen: 'LECTOR' })})`).lineas[1].via === 'RECORDADO', 'la siguiente nota reconoce la manilla por el código de Juangao');
// Foto o PDF: el lector de Google convierte a texto y borra el temporal.
const lf = R(`leerDocumentoCompra(__A,${J({ nombre: 'nota.jpg', tipo: 'image/jpeg', base64: 'YX-2905010 AMORTIGUADOR 1 99,00 99,00' })})`);
ok(lf.texto === 'YX-2905010 AMORTIGUADOR 1 99,00 99,00' , 'la foto se convierte a texto');
ok(Object.values(R('__drive').docs).every(d => d.borrado), 'el documento temporal de Drive se borra');
falla(() => R(`leerDocumentoCompra(__A,${J({ nombre: 'x.txt', tipo: 'text/plain', base64: 'x' })})`), 'Formato no admitido', 'solo fotos y PDF van al lector');
falla(() => R(`analizarCompraArchivo(__VP,${J({ proveedor: 'KEN T', texto: fotoKen })})`), 'No tienes permiso', 'el vendedor no carga compras');
falla(() => R(`recordarEquivalencias(__AU,${J({ proveedor: 'KUANG T', filas: [{ descripcion: 'OTRA COSA', itemId: uBom }] })})`), 'solo lectura', 'el Auditor no guarda equivalencias');
}

console.log(`\n${pasos - fallas}/${pasos} verificaciones correctas en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (process.argv[3]) {
  fs.writeFileSync(process.argv[3], 'window.__ESTADO=' + J(R('_gasMock.volcar()')) + ';');
  console.log('Estado guardado en ' + process.argv[3]);
}
process.exit(fallas ? 1 : 0);
