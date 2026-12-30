-- ERP Repuestos Chinos — Entrega 17: carpeta de fotos de los artículos en Supabase Storage.
-- Pública para leer (las fotos se muestran con su URL y se copian para WhatsApp); solo la Edge Function «erp»
-- sube y borra, con la clave de servicio que Supabase le da. No hace falta ninguna política: nadie más escribe.
-- Se aplica una vez por proyecto:  npx supabase db query --linked -f erp-supabase/sql/03_fotos.sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
