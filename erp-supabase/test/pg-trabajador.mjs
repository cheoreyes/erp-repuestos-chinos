/* Hilo de trabajo de las pruebas: corre el motor del servidor contra un Postgres local (PGlite).
   El hilo principal (correr-pruebas.cjs) le manda código y espera la respuesta de forma síncrona,
   para que las 685 pruebas de test/prueba.js corran sin cambios. No se despliega. */
import { workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import { Motor } from '../servidor/motor.mjs';

const { puerto, senal, dirSrc, dirCsv, mock } = workerData;
const bandera = new Int32Array(senal);

// PG_DIR: carpeta donde queda la base al terminar (para abrir la demo con servidor-local.mjs).
const db = new PGlite(process.env.PG_DIR || undefined);
await db.exec(`do $$ begin create role anon; exception when duplicate_object then null; end $$;
  do $$ begin create role authenticated; exception when duplicate_object then null; end $$;`);
await db.exec(fs.readFileSync(path.join(dirSrc, '..', 'sql', '01_esquema.sql'), 'utf8'));
const driver = {
  consulta: async (sql, p) => (await db.query(sql, p || [])).rows,
  transaccion: fn => db.transaction(tx => fn(async (sql, p) => (await tx.query(sql, p || [])).rows)),
};

// Servicios de Google que siguen en Google (Drive, lector, tasa automática): se usan los simulados de las pruebas.
const g = vm.createContext({ console, Date, Math, JSON, Object, Array, String, Number, Boolean, Error, RegExp, isNaN, parseFloat, parseInt });
vm.runInContext(fs.readFileSync(mock, 'utf8'), g);
globalThis.__drive = g.__drive;
const extras = {
  DriveApp: g.DriveApp, Drive: g.Drive, DocumentApp: g.DocumentApp, UrlFetchApp: g.UrlFetchApp,
  Utilities: { newBlob: g.Utilities.newBlob, base64Decode: g.Utilities.base64Decode },
};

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
globalThis.__tablaCsv = nombre => {
  const f = parseCsv(fs.readFileSync(path.join(dirCsv, nombre + '.csv'), 'utf8'));
  const h = f.shift().map(s => s.trim());
  return f.filter(r => r.length > 1).map(r => { const o = {}; h.forEach((k, i) => { o[k] = r[i] === undefined ? '' : r[i]; }); return o; });
};

const fuente = fs.readdirSync(dirSrc).filter(f => f.endsWith('.gs')).map(f => fs.readFileSync(path.join(dirSrc, f), 'utf8')).join('\n;\n');
const tipos = JSON.parse(fs.readFileSync(path.join(dirSrc, '..', 'servidor', 'tipos.json'), 'utf8'));
const motor = new Motor({ fuente, tipos, driver, extras });

const clonable = x => {
  try { structuredClone(x); return x; } catch (e) { return JSON.parse(JSON.stringify(x)); }
};

puerto.on('message', async m => {
  let r;
  try {
    if (m.tipo === 'fijar') { globalThis[m.k] = m.k === '__tabla' ? globalThis.__tablaCsv : m.v; r = { ok: true }; }
    else if (m.tipo === 'leer') r = { ok: true, valor: clonable(globalThis[m.k]) };
    else if (m.tipo === 'parche') { motor.parches.push(m.codigo); r = { ok: true }; }
    else if (m.tipo === 'stats') { r = { ok: true, valor: motor.stats }; if (process.env.PG_DIR) await db.close(); }
    else {
      const v = await motor.ejecutar(m.codigo, ev => ev(m.codigo));
      r = { ok: true, valor: v === undefined ? undefined : clonable(v) };
    }
  } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
  puerto.postMessage(r);
  Atomics.store(bandera, 0, 1);
  Atomics.notify(bandera, 0);
});
