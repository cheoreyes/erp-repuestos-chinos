/* Genera el tipo de cada columna (servidor/tipos.json) y las tablas en SQL (sql/01_esquema.sql)
   a partir del esquema del ERP (src/Esquema.gs) y de los datos de la demo.
   Uso: node erp-supabase/servidor/tipos.js
   Tipos: texto (siempre texto), num, fecha, bool, dyn (texto que se lee como lo haría la hoja). */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const base = path.join(__dirname, '..');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(base, 'src', 'Esquema.gs'), 'utf8') + '\n;this.__T = TABLAS; this.__X = COLUMNAS_TEXTO;', ctx, { filename: 'Esquema.gs' });
const TABLAS = ctx.__T, TEXTO = ctx.__X;
const ANUALES = ['KARDEX', 'PAGOS'];

global.window = {};
require(path.join(base, '..', 'test', 'demo', 'estado.js'));
const hojas = {};
window.__ESTADO.sheets.forEach(s => { hojas[s.n.replace(/_\d{4}$/, '')] = s.v; });

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/;
function inferir(tabla, col) {
  if ((TEXTO[tabla] || []).indexOf(col) >= 0) return 'texto';
  if (tabla === 'EXISTENCIAS' && col !== 'ITEM_ID') return 'num';
  const v = hojas[tabla];
  if (!v) return 'dyn';
  const i = v[0].indexOf(col);
  if (i < 0) return 'dyn';
  const vals = v.slice(1).map(r => r[i]).filter(x => x !== '' && x !== null && x !== undefined);
  if (!vals.length) return 'dyn';
  if (vals.every(x => typeof x === 'number')) return 'num';
  if (vals.every(x => typeof x === 'boolean')) return 'bool';
  if (vals.every(x => typeof x === 'string' && ISO.test(x))) return 'fecha';
  return 'dyn';
}

const tipos = {};
Object.keys(TABLAS).forEach(t => {
  const cols = TABLAS[t].slice();
  if (t === 'EXISTENCIAS') ['AV', 'SJ', 'BQ', 'BQO', 'TRANSITO'].forEach(c => cols.push(c));
  tipos[t] = {};
  cols.forEach(c => { tipos[t][c] = inferir(t, c); });
});
fs.writeFileSync(path.join(__dirname, 'tipos.json'), JSON.stringify(tipos, null, 1));

const SQLT = { texto: 'text', dyn: 'text', num: 'numeric', fecha: 'timestamptz', bool: 'boolean' };
const id = s => '"' + String(s).toLowerCase() + '"';
let sql = `-- ERP Repuestos Chinos en Supabase — tablas (generado por servidor/tipos.js; no editar a mano)
-- Cada hoja del ERP es una tabla que crea el servidor al instalar. _fila es el número de fila (orden de la hoja)
-- y _v la versión en que cambió por última vez.

-- Todo el ERP vive en el esquema «erp»: no se publica en la API de Supabase; solo entra el servidor (Edge Function).
create schema if not exists erp;
revoke all on schema erp from public, anon, authenticated;
set search_path to erp;

create table if not exists _tablas (
  hoja text primary key,              -- nombre de la hoja (KARDEX_2027…)
  encabezados text[] not null,        -- orden de las columnas
  version bigint not null default 1   -- sube con cada cambio (para la caché del servidor)
);
create table if not exists _props (k text primary key, v text not null);
create table if not exists _cache (k text primary key, v text not null, hasta timestamptz not null);
create table if not exists _borrados (hoja text not null, _fila bigint not null, version bigint not null);
create index if not exists _borrados_hoja on _borrados (hoja, version);
create sequence if not exists _version_seq;
-- Foto de cada tabla grande (catálogo, existencias…) en un solo registro: el servidor la lee de una vez al encender
-- y luego trae solo lo que cambió después (_v > version).
-- Qué tablas usa cada operación (lo aprende el servidor; así no lo vuelve a descubrir cada vez que se enciende).
create table if not exists _pistas (clave text primary key, hojas text[] not null);
create table if not exists _instantaneas (hoja text primary key, version bigint not null, encabezados text[] not null, datos text not null);

`;
const crear = (hoja, t) => {
  const cols = Object.keys(tipos[t]);
  sql += `create table if not exists ${id(hoja)} (\n  _fila bigserial primary key,\n  _v bigint not null default 0,\n` +
    cols.map(c => `  ${id(c)} ${SQLT[tipos[t][c]]}`).join(',\n') + '\n);\n';
  sql += `create index if not exists ${id(hoja.toLowerCase() + '__v')} on ${id(hoja)} (_v);\n`;
  sql += `insert into _tablas (hoja, encabezados) values ('${hoja}', array[${cols.map(c => `'${c}'`).join(',')}]) on conflict (hoja) do nothing;\n\n`;
};
// Las tablas de cada hoja las crea el servidor la primera vez (instalar()), con los tipos de tipos.json.
void crear;

sql += `alter table _tablas enable row level security;
alter table _props enable row level security;
alter table _cache enable row level security;
alter table _borrados enable row level security;
alter table _instantaneas enable row level security;
alter table _pistas enable row level security;
reset search_path;
`;
fs.writeFileSync(path.join(base, 'sql', '01_esquema.sql'), sql);
const cuenta = {};
Object.values(tipos).forEach(o => Object.values(o).forEach(x => { cuenta[x] = (cuenta[x] || 0) + 1; }));
console.log(Object.keys(tipos).length + ' tablas', cuenta);
