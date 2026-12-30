-- ERP Repuestos Chinos · Piloto en Supabase · 02: seguridad
-- Cada usuario solo ve lo que le corresponde. Nadie escribe directo en las tablas: las ventas, cajas y
-- cobros pasan por las funciones del archivo 03, que revisan permisos y tienda.

-- ¿Quién soy?
create or replace function mi_perfil() returns perfiles language sql stable security definer set search_path = public as $$
  select * from perfiles where user_id = auth.uid() and activo
$$;
create or replace function es_usuario() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where user_id = auth.uid() and activo)
$$;
create or replace function tiene_permiso(p text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles pf join roles r on r.rol = any (pf.roles)
                 where pf.user_id = auth.uid() and pf.activo and ('*' = any (r.permisos) or p = any (r.permisos)))
$$;
create or replace function ve_sede(s text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where user_id = auth.uid() and activo and ('*' = any (sedes) or s = any (sedes) or sede = s))
$$;

-- Activar la seguridad por filas en todas las tablas
do $$ declare t text; begin
  foreach t in array array['sedes','proveedores','articulos','items','existencias','roles','perfiles','config','tasas',
    'metodos_pago','clientes','correlativos','cajas','notas','notas_det','pagos','kardex'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', t);
    execute format('revoke select on %I from anon', t);
  end loop;
end $$;

-- Lectura: catálogo y datos generales para cualquier usuario del sistema
create policy leer on sedes for select to authenticated using ((select es_usuario()));
create policy leer on proveedores for select to authenticated using ((select es_usuario()));
create policy leer on articulos for select to authenticated using ((select es_usuario()));
create policy leer on items for select to authenticated using ((select es_usuario()));
create policy leer on existencias for select to authenticated using ((select es_usuario()));
create policy leer on roles for select to authenticated using ((select es_usuario()));
create policy leer on config for select to authenticated using ((select es_usuario()));
create policy leer on tasas for select to authenticated using ((select es_usuario()));
create policy leer on metodos_pago for select to authenticated using ((select es_usuario()));
create policy leer on clientes for select to authenticated using ((select es_usuario()));
-- El perfil propio (y todos, para quien configura)
create policy leer on perfiles for select to authenticated using (user_id = (select auth.uid()) or (select tiene_permiso('config')));
-- Movimientos: solo de las tiendas donde trabaja
create policy leer on cajas for select to authenticated using (ve_sede(sede));
create policy leer on notas for select to authenticated using (ve_sede(sede));
create policy leer on kardex for select to authenticated using (ve_sede(sede));
create policy leer on notas_det for select to authenticated using (exists (select 1 from notas n where n.id = nota_id and ve_sede(n.sede)));
create policy leer on pagos for select to authenticated using (exists (select 1 from cajas c where c.id = caja_id and ve_sede(c.sede)));

-- Los costos no se leen de la tabla: solo por la función catalogo(), que los muestra a quien tiene "ver_costos".
revoke select on items from authenticated;
grant select (id, codigo_interno, proveedor, codigo_proveedor, precio_1, precio_2, activo) on items to authenticated;
revoke select on proveedores from authenticated;
grant select (nombre, color, activo) on proveedores to authenticated;
