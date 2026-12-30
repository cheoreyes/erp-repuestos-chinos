/* Prueba local del módulo de Inventario con los datos reales migrados.
   Uso: node test/prueba.js <carpeta con CSV de BD RCH Automatizado> */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const dirCsv = process.argv[2];
if (!dirCsv) { console.error('Indica la carpeta con los CSV.'); process.exit(1); }

const ctx = vm.createContext({ console, Date, Math, JSON, Object, Array, String, Number, Boolean, Error, RegExp, isNaN, parseFloat, parseInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'gas-mock.js'), 'utf8'), ctx);
const src = path.join(__dirname, '..', 'src');
fs.readdirSync(src).filter(f => f.endsWith('.gs')).forEach(f => vm.runInContext(fs.readFileSync(path.join(src, f), 'utf8'), ctx, { filename: f }));
const R = code => vm.runInContext(code, ctx);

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
const t0 = Date.now();

console.log('1. Instalación');
console.log('  ' + R('instalar()'));
ok(R('ss_().getSheetByName("EXISTENCIAS").getRange(1,1,1,5).getValues()[0].join()') === 'CODIGO,AV,SJ,BQ,BQO', 'EXISTENCIAS tiene una columna por tienda');

console.log('2. Migración con datos reales');
ctx.__tabla = tablaCsv;
const inf = R('ejecutarMigracion_(__tabla)');
console.log('  ' + JSON.stringify(Object.assign({}, inf, { duplicados: inf.duplicados.slice(0, 5) })));
ok(inf.articulos > 12000, `artículos migrados: ${inf.articulos}`);
ok(inf.proveedores === 72 && inf.configPrecio === 75, 'proveedores y configuración de precios completos');
const totOrigen = tablaCsv('CHINOSBD').reduce((a, r) => a + ['CANTIDADAV', 'CANTIDADSJ', 'CANTIDADBQ', 'CANTIDADBQO'].reduce((b, k) => b + (Number(String(r[k]).replace(',', '.')) || 0), 0), 0);
const totDestino = R('(function(){const v=hoja_("EXISTENCIAS").getDataRange().getValues();v.shift();return v.reduce((a,r)=>a+r.slice(1).reduce((b,x)=>b+num_(x),0),0)})()');
ok(Math.abs(totOrigen - totDestino) < 1e-6 || inf.duplicadosTotal > 0, `unidades origen ${totOrigen} vs destino ${totDestino} (diferencia por duplicados: ${inf.duplicadosTotal})`);
ok(R('typeof hoja_("ARTICULOS").getRange(2,1).getValue()') === 'string', 'los códigos se guardan como texto');
const codNum = R('objetos_("ARTICULOS").find(a=>/^\\d+$/.test(a.CODIGO))');
ok(!codNum || typeof codNum.CODIGO === 'string', 'un código numérico (' + (codNum && codNum.CODIGO) + ') sigue siendo texto');

console.log('3. Sesión y usuarios');
falla(() => R('login("admin","mala")'), 'incorrectos', 'clave equivocada rechazada');
let s = R('login("admin","cambiar123")');
ok(s.sesion.debeCambiar === true, 'admin debe cambiar la clave en el primer ingreso');
ctx.__T = s.token;
R('cambiarClave(__T,"cambiar123","Admin2026!")');
s = R('login("admin","Admin2026!")'); ctx.__A = s.token;
ok(s.inicial.sedes.length === 4 && s.inicial.tasa.usada === 0, 'datos iniciales: 4 tiendas, sin tasa todavía');
R('guardarUsuario(__A,{usuario:"kelly.reyes",nombre:"Kelly Reyes",rol:"ALMACEN",clave:"kelly123",sedes:"SJ",verOtras:true,activo:true},true)');
R('guardarUsuario(__A,{usuario:"gerente.bq",nombre:"Gerente BQ",rol:"GERENTE",clave:"gerente1",sedes:"BQ,SJ",verOtras:true,activo:true},true)');
R('guardarUsuario(__A,{usuario:"vendedor.av",nombre:"Vendedor AV",rol:"VENDEDOR",clave:"vende123",sedes:"AV",verOtras:false,activo:true},true)');
falla(() => R('guardarUsuario(__A,{usuario:"Kelly Reyes",nombre:"x",rol:"ALMACEN",clave:"123456",sedes:"SJ"},true)'), 'Usuario inválido', 'usuario con espacios rechazado');
ctx.__K = R('login("kelly.reyes","kelly123")').token;
ctx.__G = R('login("gerente.bq","gerente1")').token;
ctx.__V = R('login("vendedor.av","vende123")').token;

console.log('4. Tasa');
const tasa = R('actualizarTasa(__A, null)');
ok(tasa.bcv === 285.43 && tasa.fuente === 'BCV AUTOMATICA', 'tasa BCV automática');
const tm = R('actualizarTasa(__A, 300)');
ok(tm.usada === 300 && tm.bcv === 285.43 && tm.fuente === 'AJUSTE MANUAL', 'ajuste manual conserva la BCV de referencia');
falla(() => R('actualizarTasa(__V, 1)'), 'No tienes permiso', 'vendedor no puede cambiar la tasa');

console.log('5. Catálogo y existencias');
const catA = R('getCatalogo(__A,"")'), catV = R('getCatalogo(__V,"")');
ok(catA.campos.includes('COSTO_ACT') && !catV.campos.includes('COSTO_ACT'), 'el vendedor no recibe costos');
ok(R(`getCatalogo(__A,${JSON.stringify(catA.version)})`).sinCambios === true, 'el catálogo no se reenvía si no cambió');
ok(JSON.stringify(catA).length < 6e6, 'tamaño del catálogo: ' + (JSON.stringify(catA).length / 1e6).toFixed(2) + ' MB');
const exV = R('getExistencias(__V)'), exA = R('getExistencias(__A)');
ok(exV.sedes.join() === 'AV' && exA.sedes.length === 4, 'vendedor sin "ver otras tiendas" solo ve AV');
// Elegir un artículo con stock en SJ para las pruebas
const iSJ = exA.sedes.indexOf('SJ');
const cod = Object.keys(exA.datos).find(c => exA.datos[c][iSJ] >= 5);
const st0 = exA.datos[cod].slice();
console.log(`  artículo de prueba: ${cod} stock ${exA.sedes.map((x, i) => x + '=' + st0[i]).join(' ')}`);
const art = R(`getArticulo(__A, ${JSON.stringify(cod)})`);
ok(art.SUGERIDOS && art.SUGERIDOS.NORMAL, 'precio sugerido NORMAL: ' + JSON.stringify(art.SUGERIDOS.NORMAL));

console.log('6. Ajustes con autorización');
falla(() => R(`crearAjuste(__K,{sede:"SJ",tipo:"NEGATIVO",motivo:"Pieza dañada",justificacion:"corto",items:[{codigo:${JSON.stringify(cod)},cantidad:1}]})`), 'justificación', 'justificación corta rechazada');
falla(() => R(`crearAjuste(__K,{sede:"AV",tipo:"NEGATIVO",motivo:"Pieza dañada",justificacion:"Se cayó del estante y se partió",items:[{codigo:${JSON.stringify(cod)},cantidad:1}]})`), 'No tienes acceso a la sede', 'Kelly no puede ajustar en AV');
const aj = R(`crearAjuste(__K,{sede:"SJ",tipo:"NEGATIVO",motivo:"Pieza dañada",justificacion:"Se cayó del estante y se partió",items:[{codigo:${JSON.stringify(cod)},cantidad:2}]})`);
ok(R('getExistencias(__A)').datos[cod][iSJ] === st0[iSJ], 'un ajuste pendiente no mueve stock');
falla(() => R(`resolverAjuste(__K,${aj.id},true,"")`), 'No tienes permiso', 'almacén no puede aprobar');
R(`resolverAjuste(__G,${aj.id},true,"Verificado en tienda")`);
ok(R('getExistencias(__A)').datos[cod][iSJ] === st0[iSJ] - 2, 'al aprobar, SJ baja 2 unidades');
falla(() => R(`resolverAjuste(__G,${aj.id},true,"")`), 'ya fue', 'no se puede aprobar dos veces');
const aj2 = R(`crearAjuste(__G,{sede:"SJ",tipo:"POSITIVO",motivo:"Conteo físico (sobrante)",justificacion:"Conteo del sábado encontró 1 más",items:[{codigo:${JSON.stringify(cod)},cantidad:1}]})`);
falla(() => R(`resolverAjuste(__G,${aj2.id},true,"")`), 'tú mismo', 'nadie aprueba su propio ajuste');
R(`resolverAjuste(__A,${aj2.id},false,"No coincide con el conteo")`);
ok(R('getExistencias(__A)').datos[cod][iSJ] === st0[iSJ] - 2, 'el rechazo no mueve stock');

const neg = Object.keys(exA.datos).find(c => exA.datos[c][iSJ] < 0);
if (neg) {
  const a3 = R(`crearAjuste(__K,{sede:"SJ",tipo:"POSITIVO",motivo:"Conteo físico (sobrante)",justificacion:"Corrige saldo negativo heredado",items:[{codigo:${JSON.stringify(neg)},cantidad:1}]})`);
  R(`resolverAjuste(__G,${a3.id},true,"")`);
  ok(R('getExistencias(__A)').datos[neg][iSJ] === exA.datos[neg][iSJ] + 1, `una entrada sobre un saldo negativo heredado se permite (${neg}: ${exA.datos[neg][iSJ]} → ${exA.datos[neg][iSJ] + 1})`);
}

console.log('7. Traslado SJ → BQ');
const disp = st0[iSJ] - 2;
falla(() => R(`emitirTraslado(__K,{origen:"SJ",destino:"BQ",items:[{codigo:${JSON.stringify(cod)},cantidad:${disp + 1}}]})`), 'Existencia insuficiente', 'no se puede enviar más de lo que hay');
const tr = R(`emitirTraslado(__K,{origen:"SJ",destino:"BQ",observacion:"Pedido de BQ",items:[{codigo:${JSON.stringify(cod)},cantidad:3}]})`);
ok(/^TR-SJ-0000\d\d$/.test(tr.numero), 'correlativo por tienda: ' + tr.numero);
let ex = R('getExistencias(__A)'); const iBQ = ex.sedes.indexOf('BQ');
ok(ex.datos[cod][iSJ] === disp - 3 && ex.datos[cod][iBQ] === st0[iBQ], 'al emitir: SJ baja 3, BQ todavía igual');
ok(ex.transito[cod] && ex.transito[cod].BQ === 3, 'BQ ve 3 unidades en tránsito');
falla(() => R(`recibirTraslado(__K,${tr.id},[{codigo:${JSON.stringify(cod)},cantidad:3}],"")`), 'No tienes acceso a la sede BQ', 'Kelly (SJ) no puede recibir en BQ');
falla(() => R(`recibirTraslado(__G,${tr.id},[{codigo:${JSON.stringify(cod)},cantidad:2}],"")`), 'diferencias', 'una diferencia exige explicación');
const rec = R(`recibirTraslado(__G,${tr.id},[{codigo:${JSON.stringify(cod)},cantidad:2}],"Llegó una pieza menos")`);
ex = R('getExistencias(__A)');
ok(rec.diferencia && ex.datos[cod][iBQ] === st0[iBQ] + 2, 'BQ recibe 2 de 3 (con diferencia)');
const ie = R('listarInterempresa(__A)');
ok(ie.length === 1 && ie[0].deudora === 'BQ' && ie[0].acreedora === 'SJ' && Math.abs(ie[0].monto - 2 * art.COSTO_ACT) < 0.01, `interempresa: BQ debe a SJ $${ie[0] && ie[0].monto} (2 × costo ${art.COSTO_ACT})`);
const tr2 = R(`emitirTraslado(__K,{origen:"SJ",destino:"AV",items:[{codigo:${JSON.stringify(cod)},cantidad:1}]})`);
falla(() => R(`anularTraslado(__K,${tr2.id},"Error de destino")`), 'No tienes permiso', 'almacén no puede anular');
R(`anularTraslado(__G,${tr2.id},"Error de destino")`);
ok(R('getExistencias(__A)').datos[cod][iSJ] === disp - 3, 'al anular, el stock vuelve a SJ');
const rep = R(`getTraslado(__K,${tr.id})`);
ok(rep.items[0].articulo && rep.items[0].recibida === 2, 'reporte de traslado con artículo y cantidades');

console.log('8. Kárdex y auditoría');
const k = R(`getKardex(__A, ${JSON.stringify(cod)}, "SJ")`);
ok(k.map(x => x.TIPO).join() === 'SALDO_INICIAL,AJUSTE_NEGATIVO,TRASLADO_SALIDA,TRASLADO_SALIDA,TRASLADO_ANULADO', 'kárdex SJ: ' + k.map(x => x.TIPO + '(' + x.SALDO + ')').join(' → '));
ok(k[k.length - 1].SALDO === disp - 3, 'el saldo del kárdex coincide con la existencia');
ok(k.every(x => x.USUARIO), 'cada movimiento registra el usuario');
const au = R('listarAuditoria(__A,{})');
ok(au.some(a => a.ACCION === 'APROBAR') && au.some(a => a.ACCION === 'LOGIN_FALLIDO'), `auditoría con ${au.length} registros (aprobaciones, logins fallidos…)`);

console.log('9. Artículos y configuración');
R('guardarArticulo(__G,{CODIGO:"PRUEBA-001",ARTICULO:"Filtro de prueba",APLICACION:"Tiggo",PROVEEDOR:"KEN",COSTO_ACT:10,PRECIO:25},true)');
ok(R('getCatalogo(__A,"")').filas.some(f => f[0] === 'PRUEBA-001'), 'artículo nuevo visible en el catálogo');
ok(R('getExistencias(__A)').datos['PRUEBA-001'].every(x => x === 0), 'artículo nuevo con existencia 0 en todas las tiendas');
falla(() => R('guardarArticulo(__K,{CODIGO:"X",ARTICULO:"x"},true)'), 'No tienes permiso', 'almacén no edita artículos');
R('guardarArticulo(__G,{CODIGO:"PRUEBA-001",PRECIO:27},false)');
const pa = R('getArticulo(__A,"PRUEBA-001")');
ok(pa.PRECIO === 27 && pa.PRECIO_ANT === 25, 'cambio de precio guarda el precio anterior');
ok(Math.abs(pa.SUGERIDOS.NORMAL.precio - 10 * 0.9 * 1.15 * 1.5 * 1.16) < 0.01, 'sugerido KEN = 10 × 0,9 × 1,15 × 1,5 × 1,16 = ' + pa.SUGERIDOS.NORMAL.precio);
R('guardarSede(__A,{codigo:"CCS",nombre:"Caracas",activa:true,orden:5})');
ok(R('hoja_("EXISTENCIAS").getRange(1,1,1,6).getValues()[0][5]') === 'CCS', 'una tienda nueva crea su columna de existencias');

console.log('10. Compras y cuentas por pagar');
const stAV = c => R(`getExistencias(__A)`).datos[c][R('getExistencias(__A)').sedes.indexOf('AV')];
const avIni = stAV('PRUEBA-001');
const cp = R(`registrarCompra(__G,{sede:"SJ",proveedor:"KEN",factura:"F-100",condicion:"CREDITO",dias:15,items:[{codigo:"PRUEBA-001",cantidad:10,costo:12}]})`);
ok(/^CP-SJ-000001$/.test(cp.numero) && cp.total === 120, `compra ${cp.numero} por $ ${cp.total}`);
falla(() => R(`registrarCompra(__V,{sede:"AV",proveedor:"KEN",factura:"F-1",condicion:"CONTADO",items:[{codigo:"PRUEBA-001",cantidad:1,costo:1}]})`), 'No tienes permiso', 'el vendedor no registra compras');
falla(() => R(`registrarCompra(__G,{sede:"SJ",proveedor:"KEN",factura:"F-100",condicion:"CONTADO",items:[{codigo:"PRUEBA-001",cantidad:1,costo:1}]})`), 'ya está registrada', 'factura duplicada del mismo proveedor rechazada');
falla(() => R(`registrarCompra(__K,{sede:"BQ",proveedor:"KEN",factura:"F-9",condicion:"CONTADO",items:[{codigo:"PRUEBA-001",cantidad:1,costo:1}]})`), 'acceso', 'almacén no compra para otra tienda');
const exSJ = R('getExistencias(__A)'); const iSJ2 = exSJ.sedes.indexOf('SJ');
ok(exSJ.datos['PRUEBA-001'][iSJ2] === 10, 'la mercancía entra a la tienda que compra (SJ = 10)');
const pa2 = R('getArticulo(__A,"PRUEBA-001")');
ok(pa2.COSTO_ACT === 12 && pa2.COSTO_ANT === 10, 'último costo: costo actual 12, anterior 10');
ok(cp.costos.length === 1 && cp.costos[0].costoNuevo === 12 && cp.costos[0].revisar === false, `aviso de costo: sugerido ${cp.costos[0].sugerido}, precio ${cp.costos[0].precio} (no hace falta subirlo)`);
let cxp = R('listarCxp(__G,"")');
ok(cxp.length === 1 && cxp[0].saldo === 120 && cxp[0].diasParaVencer === 15, 'CXP con saldo $120 y vence en 15 días');
falla(() => R(`pagarCompra(__G,${cp.id},{monto:200,metodo:"ZELLE"})`), 'supera el saldo', 'no se paga más que el saldo');
R(`pagarCompra(__G,${cp.id},{monto:50,metodo:"ZELLE",referencia:"Z-1"})`);
cxp = R('listarCxp(__G,"")');
ok(cxp[0].saldo === 70, 'abono a proveedor deja saldo $70');
R(`modificarCompra(__G,${cp.id},{factura:"F-100A",dias:30,motivo:"Factura corregida por el proveedor"})`);
const cpm = R(`getCompra(__G,${cp.id})`);
ok(cpm.traza === 'MODIFICADO' && cpm.factura === 'F-100A' && cpm.pagos.length === 1, 'compra modificada queda firmada MODIFICADO');
falla(() => R(`anularCompra(__G,${cp.id},"Error de carga")`), 'pagos registrados', 'no se anula una compra con pagos');
const cp2 = R(`registrarCompra(__A,{sede:"AV",proveedor:"KEN",factura:"F-200",condicion:"CONTADO",items:[{codigo:"PRUEBA-001",cantidad:4,costo:12}]})`);
ok(cp2.costos.length === 0 && stAV('PRUEBA-001') === avIni + 4, 'compra de contado en AV: entra stock, sin cambio de costo');
R(`anularCompra(__A,${cp2.id},"Se cargó en la tienda equivocada")`);
ok(stAV('PRUEBA-001') === avIni, 'anular la compra retira la mercancía');

console.log('11. Ventas, crédito y cobranza');
R('guardarArticulo(__G,{CODIGO:"PRUEBA-001",PRECIO:30},false)');
falla(() => R(`crearNota(__V,{sede:"SJ",items:[{codigo:"PRUEBA-001",cantidad:1}],pagos:[{metodo:"DOLAR",monto:30}]})`), 'acceso', 'el vendedor de AV no vende en SJ');
const n1 = R(`crearNota(__G,{sede:"SJ",vehiculo:"Tiggo 2",cliente:{tipoDoc:"V",documento:"18.135.919",nombre:"Omar Gil",telefono:"04243229795",contribuyente:"NATURAL"},
  items:[{codigo:"PRUEBA-001",cantidad:2,descuento:5}],descuento:0,pagos:[{metodo:"DOLAR",monto:20},{metodo:"PM",monto:11700,referencia:"1234"}]})`);
ok(n1.numero === 'NE-SJ-000001' && n1.total === 57 && n1.saldo === 0, `nota ${n1.numero}: 2 × $30 − 5% = $${n1.total}, pagada con $20 + Bs 11.700 (tasa 300)`);
ok(R('getExistencias(__A)').datos['PRUEBA-001'][iSJ2] === 8, 'la venta descuenta 2 unidades de SJ');
const kv = R('getKardex(__A,"PRUEBA-001","SJ")');
ok(kv[kv.length - 1].TIPO === 'VENTA' && kv[kv.length - 1].DOCUMENTO === 'NE-SJ-000001', 'kárdex registra la venta con el número de nota');
falla(() => R(`crearNota(__G,{sede:"SJ",items:[{codigo:"PRUEBA-001",cantidad:1}],pagos:[]})`), 'identifica al cliente', 'sin cliente no se vende a crédito');
falla(() => R(`crearNota(__G,{sede:"SJ",cliente:{tipoDoc:"V",documento:"18135919",nombre:"Omar Gil"},items:[{codigo:"PRUEBA-001",cantidad:1}],pagos:[]})`), 'no tiene crédito', 'cliente sin límite no compra a crédito');
falla(() => R(`crearNota(__K,{sede:"SJ",items:[{codigo:"PRUEBA-001",cantidad:1}],pagos:[{metodo:"DOLAR",monto:30}]})`), 'No tienes permiso', 'almacén no vende');
ctx.__V2 = (R('guardarUsuario(__A,{usuario:"vende.sj",nombre:"Vendedor SJ",rol:"VENDEDOR",clave:"vende123",sedes:"SJ",verOtras:true,activo:true},true)'), R('login("vende.sj","vende123")').token);
falla(() => R(`crearNota(__V2,{sede:"SJ",items:[{codigo:"PRUEBA-001",cantidad:1,descuento:20}],pagos:[{metodo:"DOLAR",monto:30}]})`), 'supera el máximo', 'el vendedor no da más del 10% de descuento');
const cli = R('buscarCliente(__V2,"V","18135919")');
ok(cli && cli.nombre === 'OMAR GIL' && cli.limite === 0, 'el cliente se creó en la venta y se encuentra por cédula');
R(`guardarCliente(__V2,{tipoDoc:"V",documento:"18135919",nombre:"Omar Gil",limite:500,dias:15})`);
ok(R('buscarCliente(__A,"V","18135919")').limite === 0, 'el vendedor no puede asignarse límite de crédito');
R(`guardarCliente(__G,{tipoDoc:"V",documento:"18135919",nombre:"Omar Gil",limite:100,dias:15})`);
const n2 = R(`crearNota(__V2,{sede:"SJ",cliente:{tipoDoc:"V",documento:"18135919",nombre:"Omar Gil"},items:[{codigo:"PRUEBA-001",cantidad:3}],pagos:[{metodo:"DOLAR",monto:10}]})`);
ok(n2.saldo === 80, 'venta a crédito: $90 − $10 = saldo $80');
falla(() => R(`crearNota(__V2,{sede:"SJ",cliente:{tipoDoc:"V",documento:"18135919",nombre:"Omar Gil"},items:[{codigo:"PRUEBA-001",cantidad:1}],pagos:[]})`), 'límite de crédito', 'no se supera el límite de $100 (debe $80)');
let cxc = R('listarCxc(__V2,"")');
ok(cxc.length === 1 && cxc[0].saldo === 80 && cxc[0].notas.length === 1, 'CXC agrupada por cliente con $80');
falla(() => R(`abonarNota(__V2,${n2.id},[{metodo:"DOLAR",monto:100}])`), 'supera el saldo', 'abono mayor al saldo rechazado');
R(`abonarNota(__V2,${n2.id},[{metodo:"ZELLE",monto:30},{metodo:"PM",monto:15000}])`);
const n2b = R(`getNota(__V2,${n2.id})`);
ok(n2b.saldo === 0 && n2b.estado === 'PAGADA' && n2b.pagos.length === 3, 'abonos $30 + Bs 15.000 (= $50) cancelan la nota');
falla(() => R(`modificarNota(__V2,${n1.id},{factura:"00012345",motivo:"Se emitió factura fiscal"})`), 'No tienes permiso', 'el vendedor no modifica notas');
R(`modificarNota(__G,${n1.id},{factura:"00012345",pagos:[{metodo:"ZELLE",monto:57}],motivo:"Se emitió factura y el pago fue por Zelle"})`);
const n1b = R(`getNota(__G,${n1.id})`);
ok(n1b.factura === '00012345' && n1b.traza === 'MODIFICADO' && n1b.pagos.filter(p => p.estado === 'ACTIVO').length === 1, 'nota modificada: factura registrada, pagos reemplazados, firma MODIFICADO');
const antesAn = R('getExistencias(__A)').datos['PRUEBA-001'][iSJ2];
R(`anularNota(__G,${n1.id},"El cliente devolvió todo")`);
ok(R('getExistencias(__A)').datos['PRUEBA-001'][iSJ2] === antesAn + 2 && R(`getNota(__G,${n1.id})`).estado === 'ANULADA', 'anular la nota devuelve la mercancía');
const ln = R('listarNotas(__G,{documento:"18135919"})');
ok(ln.length === 2 && ln[0].items === 3, 'consulta de notas por cédula');
falla(() => R(`getNota(__V,${n2.id})`), 'acceso', 'el vendedor de AV no ve notas de SJ');

console.log('12. Panel de inicio');
const pn = R('getPanel(__G,"SJ")');
ok(pn.ventas.hoyN === 1 && pn.ventas.hoy === 90 && pn.ventas.utilidadMes === 90 - 36, `panel SJ: 1 nota hoy por $${pn.ventas.hoy}, utilidad $${pn.ventas.utilidadMes}`);
ok(pn.compras.saldo === 70 && pn.inventario.valor > 0 && pn.top[0].codigo === 'PRUEBA-001', `CXP $${pn.compras.saldo}, inventario SJ $${pn.inventario.valor}`);
const pv = R('getPanel(__V2,"SJ")');
ok(pv.ventas.hoy === undefined && pv.inventario === undefined && pv.ventas.hoyN === 1, 'el vendedor ve cantidades, no montos ni utilidad');

console.log(`\n${pasos - fallas}/${pasos} verificaciones correctas en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (process.argv[3]) {
  fs.writeFileSync(process.argv[3], 'window.__ESTADO=' + JSON.stringify(R('_gasMock.volcar()')) + ';');
  console.log('Estado guardado en ' + process.argv[3]);
}
process.exit(fallas ? 1 : 0);
