-- ERP Repuestos Chinos · Piloto en Supabase · 05: después de importar los 4 CSV
-- Prepara el texto de búsqueda y el índice que hace rápida la búsqueda de artículos.

create extension if not exists pg_trgm with schema extensions;

update items i set busca = upper(concat_ws(' ', i.codigo_interno, i.codigo_proveedor, a.descripcion, a.aplicacion, a.medida, a.categoria, i.proveedor))
  from articulos a where a.codigo_interno = i.codigo_interno;

create index if not exists items_busca on items using gin (busca extensions.gin_trgm_ops);

-- Artículos nuevos o cambiados: el texto de búsqueda se actualiza solo
create or replace function items_busca() returns trigger language plpgsql set search_path = public as $$
begin
  new.busca := upper(concat_ws(' ', new.codigo_interno, new.codigo_proveedor,
    (select concat_ws(' ', descripcion, aplicacion, medida, categoria) from articulos where codigo_interno = new.codigo_interno), new.proveedor));
  return new;
end $$;
drop trigger if exists items_busca on items;
create trigger items_busca before insert or update of codigo_interno, codigo_proveedor, proveedor on items
  for each row execute function items_busca();
revoke execute on function items_busca() from public, anon, authenticated;

analyze;

-- Comprobación: debe mostrar 86 proveedores, 11910 artículos, 12202 ítems y 15301 existencias
select (select count(*) from proveedores) proveedores, (select count(*) from articulos) articulos,
       (select count(*) from items) items, (select count(*) from existencias) existencias;
