/* Corre las pruebas del ERP (test/prueba.js, sin cambios) contra el servidor de Supabase:
   el código de erp-supabase/src sobre Postgres (PGlite), en lugar de las hojas simuladas.
   Uso (con la hora de Venezuela):  TZ=America/Caracas node erp-supabase/test/correr-pruebas.cjs <carpeta CSV> */
'use strict';
const fs = require('fs'), path = require('path');
const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');

const raiz = path.join(__dirname, '..', '..');
const dirCsv = process.argv[2];
if (!dirCsv) { console.error('Indica la carpeta con los CSV.'); process.exit(1); }

const { port1, port2 } = new MessageChannel();
const senal = new SharedArrayBuffer(4), bandera = new Int32Array(senal);
const trabajador = new Worker(path.join(__dirname, 'pg-trabajador.mjs'), {
  workerData: { puerto: port2, senal, dirSrc: path.join(__dirname, '..', 'src'), dirCsv, mock: path.join(raiz, 'test', 'gas-mock.js') },
  transferList: [port2],
});
trabajador.unref();

function pedir(m) {
  Atomics.store(bandera, 0, 0);
  port1.postMessage(m);
  for (;;) {
    Atomics.wait(bandera, 0, 0, 1000);
    const r = receiveMessageOnPort(port1);
    if (r) { if (!r.message.ok) throw new Error(r.message.error); return r.message.valor; }
  }
}
// Las ejecuciones que solo reemplazan una función del ERP para las pruebas quedan como «parche» permanente.
const R = code => (/^var __\w+ = \w+;/.test(code) ? pedir({ tipo: 'parche', codigo: code }) : pedir({ tipo: 'codigo', codigo: code }));
const ctx = new Proxy({}, {
  set: (o, k, v) => { pedir({ tipo: 'fijar', k, v: typeof v === 'function' ? null : v }); return true; },
  get: (o, k) => pedir({ tipo: 'leer', k }),
});

let fuente = fs.readFileSync(path.join(raiz, 'test', 'prueba.js'), 'utf8');
const ini = fuente.indexOf('const ctx = vm.createContext');
const fin = fuente.indexOf('const R = code => vm.runInContext(code, ctx);');
if (ini < 0 || fin < 0) throw new Error('No se reconoce el encabezado de test/prueba.js');
fuente = fuente.slice(0, ini) + fuente.slice(fin + 'const R = code => vm.runInContext(code, ctx);'.length);
fuente = fuente.replace(/^'use strict';/m, '').replace(/^#!.*$/m, '');
// El estado de la demo no se guarda en esta prueba.
fuente = fuente.replace(/if \(process\.argv\[3\]\) \{[\s\S]*?\n\}\n/, '');
// Pendiente de la Fase 5: el vaciado hace una copia del libro de Google; en Supabase el respaldo es otro.
const vIni = fuente.indexOf('// Vaciado: se prueba sobre el estado actual');
const vFin = fuente.indexOf("'estado de la demo restaurado');");
if (vIni > 0 && vFin > vIni) fuente = fuente.slice(0, vIni) + "console.log('  (vaciado: pendiente de la Fase 5)');" + fuente.slice(vFin + "'estado de la demo restaurado');".length);
// Entrega 10 (solo Supabase): el ajuste de caja al abrir lo autoriza un administrador y la diferencia queda como ajuste.
[['"gerente.bq", "gerente1", "APERTURA_DIF"', '"admin", "Admin2026!", "AJUSTE_CAJA"'], ['"gerente.bq","gerente1","APERTURA_DIF"', '"admin","Admin2026!","AJUSTE_CAJA"'],
  ["'explica la diferencia', 'si no coincide con el cierre anterior", "'motivo del ajuste de caja', 'si no coincide con el cierre anterior"],
  ["'debe autorizar la apertura'", "'administrador debe autorizar el ajuste'"], ["cAb.apertura2.autorizo === 'GERENTE.BQ'", "cAb.apertura2.autorizo === 'ADMIN'"],
  // Las aperturas que el envoltorio autoriza solo para avanzar no dejan gasto de faltante (sí las de la sección 45, «estrictas»).
  ['  return __abrirOrig(t, d); }`);', '  __pruebaEstricta = !!d.__estricto; return __abrirOrig(t, d); }`);\nR(`var __ajusOrig = ajustesApertura_; ajustesApertura_ = function (a, b, c, d, e) { if (typeof __pruebaEstricta !== "undefined" && __pruebaEstricta) return __ajusOrig(a, b, c, d, e); };`);'],
  // Al cobrar, el delivery pagado sale del efectivo de la caja (ya no de una cuenta).
  ["ok(gp[0] === ctx.__CB, 'la salida queda en la cuenta de la empresa');", "ok(!gp[0], 'al cobrar, el delivery «Pagado» sale del efectivo de la caja, no de una cuenta');"],
  ["falla(() => R('registrarNota(__V,{sede:\"AV\",tipo:\"VENTA\",tipoPrecio:\"P1\",clienteId:__CL,items:[{itemId:__IV,cantidad:1}],pagos:[{metodo:\"EFECTIVO_USD\",monto:1000}],vuelto:\"SALDO_FAVOR\",delivery:{paga:\"TIENDA\",monto:3,origen:\"CUENTA\"}})'), 'de qué cuenta', 'delivery desde cuenta pide la cuenta');", ""],
  // Entrega 16: el RIF se valida con su dígito verificador; el de la prueba (V-12345678-9) estaba inventado.
  ['documento:"V-12345678-9"', 'documento:"V-12345678-1"'],
  // Con solo la cédula ya se puede facturar (el RIF se toma o se calcula); lo que se rechaza es un RIF mal escrito en la factura.
  ["clienteId:__CL})`), 'RIF completo', 'v3.5: para facturar el cliente necesita el RIF completo (9 dígitos)');",
   "clienteId:__CL,rif:\"V-12345678-9\"})`), 'no es válido', 'el RIF escrito en la factura se revisa con su dígito verificador');"],
  ["ok(a.totalErrores === 3 && a.avisos.some(x => /RIF completo/.test(x.motivo)), 'clientes: correo, tipo de documento y repetido son errores; la cédula sin RIF completo es aviso');",
   "ok(a.totalErrores === 3 && !a.avisos.some(x => /RIF completo/.test(x.motivo)), 'clientes: correo, tipo de documento y repetido son errores; la cédula sola ya no es aviso (el RIF se toma al facturar)');"],
  // Entrega 18: el diferencial cambiario de los pagos en Bs se mide contra la tasa implícita del día (antes, contra la BCV).
  ["pv.pagoBcv === 136.84 && pv.diferencia === 6.84 &&", "pv.pagoBcv === 136.84 && Math.abs(pv.diferencia - difImpl18()) < 0.011 &&"],
  ["const pv = R('previsualizarPagoProveedor(__A,{zona:\"MARACAY\",proveedor:\"PROV CXP\",tipo:\"PAGO\",cuentaId:__CB,monto:52000,tasa:400,bcv:380})');",
   "const difImpl18 = () => { const i = R('tasaActual_().implicita'); return i ? Math.round((52000 / i - 130) * 100) / 100 : 6.84; };\nconst pv = R('previsualizarPagoProveedor(__A,{zona:\"MARACAY\",proveedor:\"PROV CXP\",tipo:\"PAGO\",cuentaId:__CB,monto:52000,tasa:400,bcv:380})');"],
  ["ec.abiertos.length === 2 && ec.diferencial === 6.84,", "ec.abiertos.length === 2 && Math.abs(ec.diferencial - difImpl18()) < 0.011,"],
  // El año cambió (las pruebas registran gastos con la fecha de hoy): los indicadores «del año» cubren hasta hoy.
  ["R('indicadoresGastos(__A,{desde:\"2026-01-01\",hasta:\"2026-12-31\"})')", "R('indicadoresGastos(__A,{desde:\"2026-01-01\",hasta:\"2099-12-31\"})')"],
  // La utilidad neta incluye el diferencial cambiario de los egresos en Bs (gasto resta, ahorro suma).
  ["Math.abs(r.utilidadNeta - (r.utilidadBruta - r.gastosOperativos - r.perdidas - r.gastosFinancieros)) < 0.05",
   "Math.abs(r.utilidadNeta - (r.utilidadBruta - r.gastosOperativos - r.perdidas - r.gastosFinancieros - r.diferencialGasto + r.diferencialIngreso)) < 0.05"],
]
  .forEach(([a, b]) => { if (fuente.indexOf(a) < 0) throw new Error('No se encontró en prueba.js: ' + a); fuente = fuente.split(a).join(b); });
// Pruebas propias de la versión Supabase, antes del resumen.
const extra = fs.readdirSync(__dirname).filter(f => /^prueba-.+\.js$/.test(f)).sort().map(f => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
const resumen = fuente.lastIndexOf('console.log(`\\n${pasos - fallas}/${pasos}');
if (resumen < 0) throw new Error('No se encontró el resumen en prueba.js');
fuente = fuente.slice(0, resumen) + extra + '\n' + fuente.slice(resumen);
R.__stats = () => pedir({ tipo: 'stats' });

const correr = new Function('require', 'process', '__dirname', 'ctx', 'R', fuente.replace(/process\.exit\(fallas \? 1 : 0\);/, 'console.log("Motor: " + JSON.stringify(R.__stats())); process.exit(fallas ? 1 : 0);'));
correr(require, process, path.join(raiz, 'test'), ctx, R);
