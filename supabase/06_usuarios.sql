-- ERP Repuestos Chinos · Piloto en Supabase · 06: usuarios de prueba
-- Antes de ejecutarlo, crea estos 4 usuarios en Authentication → Users → Add user → Create new user,
-- con «Auto Confirm User» marcado y una clave de prueba (no uses claves reales):
--   admin@rch-piloto.test · gerente.bq@rch-piloto.test · asistente.av@rch-piloto.test · vendedor.av@rch-piloto.test
-- En el piloto se entra con la parte antes de la @ (admin, gerente.bq, ...).

insert into perfiles (user_id, usuario, nombre, roles, sede, sedes)
select u.id, x.usuario, x.nombre, x.roles, x.sede, x.sedes
from (values
  ('admin',        'Administrador (prueba)',   '{ADMIN}'::text[],     'AV',  '{*}'::text[]),
  ('gerente.bq',   'Gerente BQ (prueba)',      '{GERENTE}'::text[],   'BQ',  '{BQ,BQO}'::text[]),
  ('asistente.av', 'Asistente AV (prueba)',    '{ASISTENTE}'::text[], 'AV',  '{AV}'::text[]),
  ('vendedor.av',  'Vendedor AV (prueba)',     '{VENDEDOR}'::text[],  'AV',  '{AV}'::text[])
) x (usuario, nombre, roles, sede, sedes)
join auth.users u on lower(u.email) = x.usuario || '@rch-piloto.test'
on conflict (user_id) do update set usuario = excluded.usuario, nombre = excluded.nombre, roles = excluded.roles,
  sede = excluded.sede, sedes = excluded.sedes, activo = true;

-- Comprobación: deben salir los 4 usuarios
select usuario, roles, sedes from perfiles order by usuario;
