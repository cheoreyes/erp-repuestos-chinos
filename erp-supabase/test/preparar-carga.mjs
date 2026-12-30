/* Prepara la carga de datos de prueba para Supabase.
   Instala el ERP en un Postgres local (PGlite), corre la migración desde los CSV de «BD RCH Automatizado»
   y escribe en <salida>/carga_NN.sql solo lo que la migración cambió (tablas y propiedades),
   para ejecutarlo en un proyecto ya instalado. No toca USUARIOS ni AUDITORIA.
   Uso: node erp-supabase/test/preparar-carga.mjs <carpeta CSV> <carpeta salida> */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { Motor } from '../servidor/motor.mjs';

const [dirCsv, salida] = process.argv.slice(2);
if (!dirCsv || !salida) { console.error('Uso: node preparar-carga.mjs <carpeta CSV> <carpeta salida>'); process.exit(1); }
const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirSrc = path.join(raiz, 'src');

const db = new PGlite();
await db.exec(`create role anon; create role authenticated;`);
await db.exec(fs.readFileSync(path.join(raiz, 'sql', '01_esquema.sql'), 'utf8'));
const driver = {
  consulta: async (sql, p) => (await db.query(sql, p || [])).rows,
  transaccion: fn => db.transaction(tx => fn(async (sql, p) => (await tx.query(sql, p || [])).rows)),
};
const fuente = fs.readdirSync(dirSrc).filter(f => f.endsWith('.gs')).map(f => fs.readFileSync(path.join(dirSrc, f), 'utf8')).join('\n;\n');
const tipos = JSON.parse(fs.readFileSync(path.join(raiz, 'servidor', 'tipos.json'), 'utf8'));
const motor = new Motor({ fuente, tipos, driver });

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
globalThis.__tabla = nombre => {
  const f = parseCsv(fs.readFileSync(path.join(dirCsv, nombre + '.csv'), 'utf8'));
  const h = f.shift().map(s => s.trim());
  return f.filter(r => r.length > 1).map(r => { const o = {}; h.forEach((k, i) => { o[k] = r[i] === undefined ? '' : r[i]; }); return o; });
};

const foto = async () => ({
  tablas: new Map((await driver.consulta('select hoja, version from erp._tablas')).map(r => [r.hoja, String(r.version)])),
  props: new Map((await driver.consulta('select k, v from erp._props')).map(r => [r.k, r.v])),
});

await motor.ejecutar('instalar', ev => ev('instalar')());
const antes = await foto();
const informe = await motor.ejecutar('migrar', ev => ev('ejecutarMigracion_(__tabla)'));
const despues = await foto();
console.log('Migración:', JSON.stringify({ proveedores: informe.proveedores, articulos: informe.articulos, items: informe.items, existencias: informe.existencias, kardex: informe.kardex }));

const EXCLUIR = new Set(['USUARIOS', 'AUDITORIA']);
const cambiadas = [...despues.tablas.keys()].filter(h => !EXCLUIR.has(h) && antes.tablas.get(h) !== despues.tablas.get(h));
const props = [...despues.props.keys()].filter(k => antes.props.get(k) !== despues.props.get(k));
console.log('Tablas cambiadas:', cambiadas.join(', '));
console.log('Propiedades cambiadas:', props.join(', '));

const lit = s => "'" + String(s).replace(/'/g, "''") + "'";
const valor = (v, tipo) => {
  if (v === null || v === undefined) return 'null::' + tipo;
  if (tipo === 'boolean') return v ? 'true' : 'false';
  if (tipo === 'numeric' || tipo === 'bigint') return lit(v) + '::' + tipo;
  if (tipo.startsWith('timestamp')) return lit(v instanceof Date ? v.toISOString() : v) + '::timestamptz';
  return lit(v) + '::text';
};

fs.mkdirSync(salida, { recursive: true });
for (const f of fs.readdirSync(salida)) if (/^carga_\d+\.sql$/.test(f)) fs.unlinkSync(path.join(salida, f));
const partes = [];
let actual = '';
const cerrar = () => { if (actual) { partes.push(actual); actual = ''; } };
const agregar = s => { actual += s + '\n'; if (actual.length > 700000) cerrar(); };

for (const hoja of cambiadas) {
  const t = 'erp.' + '"' + hoja.toLowerCase() + '"';
  const cols = (await driver.consulta(`select column_name as c, data_type as d from information_schema.columns
    where table_schema = 'erp' and table_name = $1 and column_name not in ('_fila', '_v') order by ordinal_position`, [hoja.toLowerCase()]));
  const enc = (await driver.consulta('select encabezados from erp._tablas where hoja = $1', [hoja]))[0].encabezados;
  const tipo = d => (d === 'timestamp with time zone' ? 'timestamptz' : d);
  // Columnas que falten en el destino, y se vacía la tabla (dejando constancia para el caché del servidor).
  agregar(`-- ${hoja}`);
  for (const c of cols) agregar(`alter table ${t} add column if not exists "${c.c}" ${tipo(c.d)};`);
  agregar(`insert into erp._borrados (hoja, _fila, version) select ${lit(hoja)}, _fila, nextval('erp._version_seq') from ${t};`);
  agregar(`delete from ${t};`);
  const filas = await driver.consulta(`select ${cols.map(c => '"' + c.c + '"').join(', ')} from ${t} order by _fila`);
  for (let i = 0; i < filas.length; i += 400) {
    const lote = filas.slice(i, i + 400).map(r => '(' + cols.map(c => valor(r[c.c], tipo(c.d))).join(', ') + ')');
    agregar(`insert into ${t} (_v, ${cols.map(c => '"' + c.c + '"').join(', ')}) select (select nextval('erp._version_seq')), x.* from (values ${lote.join(',\n')}) as x;`);
  }
  agregar(`update erp._tablas set encabezados = ${lit('{' + enc.map(e => '"' + String(e).replace(/"/g, '\\"') + '"').join(',') + '}')}::text[],
    version = nextval('erp._version_seq') where hoja = ${lit(hoja)};`);
}
cerrar();
const fin = props.map(k => `insert into erp._props (k, v) values (${lit(k)}, ${lit(despues.props.get(k))}) on conflict (k) do update set v = excluded.v;`).join('\n');
if (fin) partes.push(fin + '\n');
partes.forEach((p, i) => fs.writeFileSync(path.join(salida, `carga_${String(i + 1).padStart(2, '0')}.sql`), 'begin;\n' + p + 'commit;\n'));
console.log(`${partes.length} archivos en ${salida}`);
await db.close();
