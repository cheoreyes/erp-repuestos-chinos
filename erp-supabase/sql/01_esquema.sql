-- ERP Repuestos Chinos en Supabase — tablas (generado por servidor/tipos.js; no editar a mano)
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

alter table _tablas enable row level security;
alter table _props enable row level security;
alter table _cache enable row level security;
alter table _borrados enable row level security;
alter table _instantaneas enable row level security;
alter table _pistas enable row level security;
reset search_path;
