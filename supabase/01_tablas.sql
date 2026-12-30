-- ERP Repuestos Chinos · Piloto en Supabase · 01: tablas
-- Pégalo completo en el SQL Editor de Supabase y pulsa Run. Se puede ejecutar una sola vez (si falla a la mitad, avísame).

create table sedes (codigo text primary key, nombre text not null, zona text not null);

create table proveedores (
  nombre text primary key, color text, reposicion numeric default 1, aplica_implicito boolean default false, implicito numeric default 1,
  margen_1 numeric default 1, margen_2 numeric default 1, iva_venta numeric default 1, activo boolean default true);

create table articulos (
  codigo_interno text primary key, descripcion text not null, aplicacion text default '', medida text default '',
  categoria text default '', activo boolean default true);

create table items (
  id bigint primary key, codigo_interno text not null references articulos, proveedor text not null references proveedores,
  codigo_proveedor text not null, costo_1 numeric default 0, costo_2 numeric default 0, precio_1 numeric default 0,
  precio_2 numeric default 0, activo boolean default true,
  busca text not null default '');  -- texto de búsqueda (códigos, descripción, aplicación y proveedor); lo llena el archivo 05
create index items_ci on items (codigo_interno);
create index items_prov on items (proveedor);

create table existencias (
  item_id bigint references items on delete cascade, sede text references sedes, cantidad numeric not null default 0,
  primary key (item_id, sede));

create table roles (rol text primary key, descripcion text, permisos text[] not null default '{}');

create table perfiles (
  user_id uuid primary key references auth.users on delete cascade, usuario text unique not null, nombre text not null,
  roles text[] not null, sede text references sedes, sedes text[] not null default '{}', activo boolean default true);

create table config (clave text primary key, valor text not null);

-- bcv = tasa BCV en uso; implicita y usdt como en el ERP (Precio 2 = Precio 1 × implícita ÷ BCV; los Bs a Precio 1 se cobran a la USDT).
create table tasas (id bigserial primary key, fecha timestamptz default now(), bcv numeric not null, implicita numeric default 0, usdt numeric default 0, usuario text);

create table metodos_pago (codigo text primary key, nombre text not null, moneda text not null check (moneda in ('USD', 'BS')), orden int, activo boolean default true);

create table clientes (id bigserial primary key, documento text unique, nombre text not null, telefono text);

create table correlativos (clave text primary key, n bigint not null default 0);

create table cajas (
  id bigserial primary key, numero text unique, sede text references sedes, estado text not null default 'ABIERTA',
  abierta timestamptz default now(), abierta_por text, fondo_usd numeric default 0, fondo_bs numeric default 0,
  cerrada timestamptz, cerrada_por text, contado jsonb, resumen jsonb);
create unique index cajas_una_abierta on cajas (sede) where estado = 'ABIERTA';

create table notas (
  id bigserial primary key, numero text unique, sede text references sedes, fecha timestamptz default now(),
  caja_id bigint references cajas, cliente_id bigint references clientes, usuario text, lista smallint, tasa numeric,
  tasa_bcv numeric, total_p1 numeric, total_p2 numeric, total_usd numeric, total_bs numeric, vuelto_usd numeric default 0,
  estado text default 'PAGADA');
create index notas_sede_fecha on notas (sede, fecha);
create index notas_caja on notas (caja_id);

create table notas_det (
  id bigserial primary key, nota_id bigint references notas on delete cascade, item_id bigint references items,
  cantidad numeric, precio_1 numeric, precio_2 numeric, precio numeric, importe numeric);
create index notas_det_nota on notas_det (nota_id);

create table pagos (
  id bigserial primary key, nota_id bigint references notas on delete cascade, caja_id bigint references cajas,
  metodo text references metodos_pago, moneda text, monto numeric, tasa numeric, monto_usd numeric, referencia text);
create index pagos_caja on pagos (caja_id);
create index pagos_nota on pagos (nota_id);

create table kardex (
  id bigserial primary key, fecha timestamptz default now(), item_id bigint references items, sede text, tipo text,
  cantidad numeric, saldo numeric, documento text, usuario text);
create index kardex_item on kardex (item_id);

-- Datos base del piloto
insert into sedes values ('AV', 'Aviadores', 'MARACAY'), ('SJ', 'San Jacinto', 'MARACAY'),
  ('BQ', 'Barquisimeto Este', 'BARQUISIMETO'), ('BQO', 'Barquisimeto Oeste', 'BARQUISIMETO');
insert into roles values
  ('ADMIN', 'Maestro (dueño · superusuario)', '{*}'),
  ('GERENTE', 'Gerente de tienda', '{buscar,ver_proveedor,ver_costos,venta_crear,venta_ver,facturar,descuento_autorizar,clientes,caja,caja_supervisar,tasa_editar,reportes}'),
  ('ASISTENTE', 'Asistente administrativo', '{buscar,venta_crear,facturar,clientes,caja,tasa_editar}'),
  ('VENDEDOR', 'Vendedor (arma la nota y la envía a caja)', '{buscar,ver_proveedor,venta_crear,clientes}');
insert into config values ('PERMITIR_STOCK_NEGATIVO', 'NO'), ('EMPRESA_NOMBRE', 'Repuestos Chinos');
insert into metodos_pago values ('EFECTIVO_USD', 'Efectivo $', 'USD', 1), ('ZELLE', 'Zelle', 'USD', 2), ('USDT', 'USDT (cripto)', 'USD', 3),
  ('EFECTIVO_BS', 'Efectivo Bs', 'BS', 4), ('PAGO_MOVIL', 'Pago móvil', 'BS', 5), ('TRANSFERENCIA', 'Transferencia Bs', 'BS', 6), ('PDV', 'Punto de venta', 'BS', 7);
insert into tasas (bcv, implicita, usdt, usuario) values (300, 336, 360, 'PILOTO');
