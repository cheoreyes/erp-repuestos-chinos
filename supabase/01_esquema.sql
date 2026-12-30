-- ERP Repuestos Chinos · Prueba de velocidad en Supabase (PostgreSQL)
-- Alcance de la prueba: búsqueda de artículos, punto de venta, caja y reportes de ventas.
-- Se ejecuta una sola vez en Supabase → SQL Editor → New query → pegar → Run.
-- No contiene claves ni datos personales. Los datos se cargan después con 02_carga.md.

create extension if not exists pg_trgm  with schema extensions;  -- búsqueda por partes de palabra ("pastil tigg")
create extension if not exists unaccent with schema extensions;  -- busca igual con o sin acentos

-- unaccent no se puede usar en una columna calculada; esta versión sí (misma función, marcada inmutable).
create or replace function sin_acentos(t text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select extensions.unaccent('extensions.unaccent'::regdictionary, lower(coalesce(t, '')))
$$;

-- ───────────── Configuración y usuarios ─────────────

create table sedes (
  codigo      text primary key,                 -- AV, SJ, BQ, BQO
  nombre      text not null,
  zona        text not null,                    -- MARACAY, BARQUISIMETO
  razon_social text, rif text, direccion text,
  activa      boolean not null default true,
  orden       int not null default 0
);

-- Un perfil por usuario de Supabase Auth (el inicio de sesión lo maneja Supabase; aquí no hay claves).
create table perfiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  usuario     text not null unique,
  nombre      text not null,
  rol         text not null,                    -- ADMIN, GERENTE, VENDEDOR, CAJERO…
  sedes       text[] not null default '{}',     -- '{*}' = todas
  ver_otras   boolean not null default false,
  activo      boolean not null default true
);

create table tasas (
  fecha       date primary key,
  bcv         numeric(14,4) not null,
  usdt        numeric(14,4),
  euro        numeric(14,4),
  implicita   numeric(14,4),
  usuario     text
);

create table metodos_pago (
  codigo      text primary key,                 -- EFECTIVO_USD, PAGO_MOVIL, PUNTO_BS, ZELLE…
  nombre      text not null,
  grupo       text not null,
  moneda      text not null check (moneda in ('USD','BS')),
  activo      boolean not null default true,
  orden       int not null default 0
);

-- ───────────── Catálogo ─────────────

create table proveedores (
  nombre      text primary key,
  rif         text, color text,
  reposicion  numeric(8,4) not null default 1,
  aplica_implicito boolean not null default false,
  implicito   numeric(8,4) not null default 1,
  margen_1    numeric(8,4) not null default 1,
  margen_2    numeric(8,4) not null default 1,
  iva_venta   numeric(8,4) not null default 1,
  dias_credito int not null default 0,
  activo      boolean not null default true
);

create table articulos (
  codigo_interno text primary key,              -- RCH000123
  descripcion text not null,
  aplicacion  text, medida text, categoria text,
  activo      boolean not null default true,
  -- texto normalizado para buscar (se llena solo)
  busqueda    text generated always as (
                sin_acentos(coalesce(codigo_interno,'') || ' ' || coalesce(descripcion,'') || ' ' || coalesce(aplicacion,'') || ' ' || coalesce(medida,''))
              ) stored
);
create index articulos_busqueda_trgm on articulos using gin (busqueda extensions.gin_trgm_ops);

create table items (
  id          bigint primary key,
  codigo_interno text not null references articulos(codigo_interno),
  proveedor   text not null references proveedores(nombre),
  codigo_proveedor text not null,
  costo_1     numeric(14,4) not null default 0,
  costo_2     numeric(14,4) not null default 0,
  precio_1    numeric(14,2) not null default 0,
  precio_2    numeric(14,2) not null default 0,
  activo      boolean not null default true,
  actualizado timestamptz not null default now(),
  unique (proveedor, codigo_proveedor)
);
create index items_codigo_interno on items (codigo_interno);
create index items_codprov_trgm on items using gin (lower(codigo_proveedor) extensions.gin_trgm_ops);

-- Existencia: una fila por ítem y almacén (en Sheets es una columna por tienda).
create table existencias (
  item_id     bigint not null references items(id),
  almacen     text not null,                    -- AV, SJ, BQ, BQO, TRANSITO
  cantidad    numeric(14,4) not null default 0,
  primary key (item_id, almacen)
);

create table kardex (
  id          bigint generated always as identity primary key,
  fecha       timestamptz not null default now(),
  item_id     bigint not null references items(id),
  almacen     text not null,
  tipo        text not null,                    -- VENTA, COMPRA, AJUSTE, TRASLADO, SALDO_INICIAL…
  documento   text,
  entrada     numeric(14,4) not null default 0,
  salida      numeric(14,4) not null default 0,
  saldo       numeric(14,4) not null,
  costo       numeric(14,4) not null default 0,
  usuario     text
);
create index kardex_item_fecha on kardex (item_id, fecha desc);

-- ───────────── Clientes, ventas y caja ─────────────

create table clientes (
  id          bigint generated by default as identity primary key,
  tipo_doc    text not null default 'V',
  documento   text not null,
  nombre      text not null,
  telefono    text, direccion text, correo text,
  contribuyente text not null default 'NATURAL',
  limite_credito numeric(14,2) not null default 0,
  dias_credito int not null default 0,
  credito_activo boolean not null default false,
  saldo_favor numeric(14,2) not null default 0,
  activo      boolean not null default true,
  creado      timestamptz not null default now(),
  unique (tipo_doc, documento)
);
create index clientes_nombre_trgm on clientes using gin (lower(nombre) extensions.gin_trgm_ops);

create table cajas (
  id          bigint generated always as identity primary key,
  numero      text not null unique,             -- CJ-AV-000001
  sede        text not null references sedes(codigo),
  usuario     text not null,
  apertura    timestamptz not null default now(),
  fondo_usd   numeric(14,2) not null default 0,
  fondo_bs    numeric(14,2) not null default 0,
  estado      text not null default 'ABIERTA' check (estado in ('ABIERTA','CERRADA')),
  cierre      timestamptz,
  contado_usd numeric(14,2), contado_bs numeric(14,2),
  esperado_usd numeric(14,2), esperado_bs numeric(14,2),
  observacion text, cerrada_por text
);
-- Una sola caja abierta por tienda (decisión de la v3.5).
create unique index una_caja_abierta_por_sede on cajas (sede) where estado = 'ABIERTA';

create table notas (
  id          bigint generated always as identity primary key,
  numero      text not null unique,             -- NE-AV-000001
  tipo        text not null default 'VENTA',    -- VENTA, ESPERA, PRESUPUESTO, SALDO_INICIAL
  sede        text not null references sedes(codigo),
  fecha       timestamptz not null default now(),
  estado      text not null,                    -- PAGADA, CREDITO, ANULADA, ESPERA…
  cliente_id  bigint references clientes(id),
  cliente_nombre text,
  vehiculo    text,
  tipo_precio text not null default 'P2',       -- P1 divisas, P2 bolívares
  tasa        numeric(14,4) not null default 0,
  total_usd   numeric(14,2) not null default 0,
  total_bs    numeric(14,2) not null default 0,
  pagado_usd  numeric(14,2) not null default 0,
  saldo_usd   numeric(14,2) not null default 0,
  costo_usd   numeric(14,4) not null default 0,
  utilidad_usd numeric(14,4) not null default 0,
  condicion   text not null default 'CONTADO',
  vence       date,
  caja_id     bigint references cajas(id),
  vendedor    text not null,
  observacion text
);
create index notas_sede_fecha on notas (sede, fecha desc);
create index notas_credito on notas (cliente_id) where estado = 'CREDITO';

create table notas_det (
  nota_id     bigint not null references notas(id) on delete cascade,
  linea       int not null,
  item_id     bigint not null references items(id),
  cantidad    numeric(14,4) not null,
  precio      numeric(14,2) not null,
  costo       numeric(14,4) not null default 0,
  desc_pct    numeric(6,2) not null default 0,
  total       numeric(14,2) not null,
  primary key (nota_id, linea)
);
create index notas_det_item on notas_det (item_id);

create table pagos (
  id          bigint generated always as identity primary key,
  fecha       timestamptz not null default now(),
  nota_id     bigint references notas(id),
  sede        text not null references sedes(codigo),
  caja_id     bigint references cajas(id),
  metodo      text not null references metodos_pago(codigo),
  moneda      text not null,
  monto       numeric(14,2) not null,
  tasa        numeric(14,4) not null default 0,
  monto_usd   numeric(14,2) not null,
  referencia  text, terminal text,
  estado      text not null default 'OK',
  usuario     text not null
);
create index pagos_caja on pagos (caja_id);
create index pagos_sede_fecha on pagos (sede, fecha desc);

-- ───────────── Correlativos por tienda ─────────────

create table correlativos (
  clave       text primary key,                 -- NE-AV, CJ-SJ…
  ultimo      bigint not null default 0
);
create or replace function siguiente_numero(p_prefijo text, p_sede text) returns text
language plpgsql as $$
declare n bigint;
begin
  insert into correlativos (clave, ultimo) values (p_prefijo || '-' || p_sede, 1)
  on conflict (clave) do update set ultimo = correlativos.ultimo + 1
  returning ultimo into n;
  return p_prefijo || '-' || p_sede || '-' || lpad(n::text, 6, '0');
end $$;

-- ───────────── Seguridad (RLS) ─────────────
-- Todo queda cerrado salvo lo que permiten estas reglas. Las ventas se escriben solo con registrar_venta().

create or replace function mi_perfil() returns perfiles
language sql stable security definer set search_path = public as $$
  select * from perfiles where id = auth.uid() and activo
$$;
create or replace function soy_usuario() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where id = auth.uid() and activo)
$$;
create or replace function veo_sede(p_sede text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles p where p.id = auth.uid() and p.activo
                 and (p.ver_otras or '*' = any(p.sedes) or p_sede = any(p.sedes)))
$$;

alter table sedes        enable row level security;
alter table perfiles     enable row level security;
alter table tasas        enable row level security;
alter table metodos_pago enable row level security;
alter table proveedores  enable row level security;
alter table articulos    enable row level security;
alter table items        enable row level security;
alter table existencias  enable row level security;
alter table kardex       enable row level security;
alter table clientes     enable row level security;
alter table cajas        enable row level security;
alter table notas        enable row level security;
alter table notas_det    enable row level security;
alter table pagos        enable row level security;
alter table correlativos enable row level security;

-- Lectura para usuarios activos.
create policy leer on sedes        for select using ((select soy_usuario()));
create policy leer on tasas        for select using ((select soy_usuario()));
create policy leer on metodos_pago for select using ((select soy_usuario()));
create policy leer on proveedores  for select using ((select soy_usuario()));
create policy leer on articulos    for select using ((select soy_usuario()));
create policy leer on items        for select using ((select soy_usuario()));
create policy leer on existencias  for select using ((select soy_usuario()));
create policy leer on clientes     for select using ((select soy_usuario()));
create policy leer on perfiles     for select using (id = auth.uid());
create policy leer on kardex       for select using (veo_sede(almacen));
create policy leer on cajas        for select using (veo_sede(sede));
create policy leer on notas        for select using (veo_sede(sede));
create policy leer on pagos        for select using (veo_sede(sede));
create policy leer on notas_det    for select using (exists (select 1 from notas n where n.id = nota_id and veo_sede(n.sede)));

-- ───────────── Búsqueda de artículos (la pantalla más usada) ─────────────
-- Cada palabra debe aparecer en la descripción, aplicación, medida o código. Devuelve existencia por tienda.
create or replace function buscar_articulos(p_texto text, p_sede text default null, p_limite int default 40)
returns table (item_id bigint, codigo_interno text, proveedor text, codigo_proveedor text, descripcion text,
               aplicacion text, medida text, precio_1 numeric, precio_2 numeric, existencia jsonb, en_sede numeric)
language sql stable security invoker as $$
  with palabras as (
    select sin_acentos(w) as w from regexp_split_to_table(trim(coalesce(p_texto,'')), '\s+') w where w <> ''
  )
  select i.id, a.codigo_interno, i.proveedor, i.codigo_proveedor, a.descripcion, a.aplicacion, a.medida, i.precio_1, i.precio_2,
         coalesce((select jsonb_object_agg(e.almacen, e.cantidad) from existencias e where e.item_id = i.id), '{}'::jsonb),
         coalesce((select e.cantidad from existencias e where e.item_id = i.id and e.almacen = p_sede), 0)
  from items i join articulos a on a.codigo_interno = i.codigo_interno
  where i.activo and a.activo
    and exists (select 1 from palabras)
    and not exists (select 1 from palabras p
                    where a.busqueda not like '%' || p.w || '%' and lower(i.codigo_proveedor) not like '%' || p.w || '%')
  order by (select coalesce(sum(e.cantidad), 0) from existencias e where e.item_id = i.id and e.almacen = p_sede) > 0 desc,
           a.descripcion
  limit greatest(1, least(p_limite, 200))
$$;

-- ───────────── Registrar una venta en una sola operación ─────────────
-- p = { sede, cliente_id, vehiculo, tipo_precio, tasa, condicion, observacion,
--       lineas: [{item_id, cantidad, precio, desc_pct}], pagos: [{metodo, monto, referencia, terminal}] }
-- Todo o nada: crea la nota, descuenta la existencia, escribe el kárdex y los pagos. Rechaza si falta existencia.
create or replace function registrar_venta(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  yo perfiles := mi_perfil();
  v_sede text := p->>'sede';
  v_caja cajas;
  v_nota_id bigint;
  v_numero text;
  v_tasa numeric := coalesce((p->>'tasa')::numeric, (select bcv from tasas order by fecha desc limit 1));
  v_total numeric := 0; v_costo numeric := 0; v_pagado numeric := 0;
  l jsonb; pg jsonb; n int := 0;
  v_item items; v_exist numeric; v_linea numeric; v_mon text; v_usd numeric;
begin
  if yo is null then raise exception 'Sesión no válida.'; end if;
  if not (('*' = any(yo.sedes)) or v_sede = any(yo.sedes)) then raise exception 'No tienes acceso a la tienda %.', v_sede; end if;
  select * into v_caja from cajas where sede = v_sede and estado = 'ABIERTA';
  if v_caja.id is null then raise exception 'La caja de % no está abierta.', v_sede; end if;
  if jsonb_array_length(coalesce(p->'lineas','[]')) = 0 then raise exception 'La nota no tiene artículos.'; end if;

  v_numero := siguiente_numero('NE', v_sede);
  insert into notas (numero, sede, estado, cliente_id, cliente_nombre, vehiculo, tipo_precio, tasa, condicion, caja_id, vendedor, observacion)
  values (v_numero, v_sede, 'PAGADA', nullif(p->>'cliente_id','')::bigint,
          (select nombre from clientes where id = nullif(p->>'cliente_id','')::bigint),
          p->>'vehiculo', coalesce(p->>'tipo_precio','P2'), v_tasa, coalesce(p->>'condicion','CONTADO'), v_caja.id, yo.usuario, p->>'observacion')
  returning id into v_nota_id;

  for l in select * from jsonb_array_elements(p->'lineas') loop
    n := n + 1;
    select * into v_item from items where id = (l->>'item_id')::bigint;
    if v_item.id is null then raise exception 'Artículo % no existe.', l->>'item_id'; end if;
    -- bloquea la fila de existencia para que dos ventas a la vez no vendan la misma pieza
    select cantidad into v_exist from existencias where item_id = v_item.id and almacen = v_sede for update;
    if coalesce(v_exist, 0) < (l->>'cantidad')::numeric then
      raise exception 'No hay existencia suficiente de % (%): quedan %.', v_item.codigo_proveedor, v_item.proveedor, coalesce(v_exist, 0);
    end if;
    v_linea := round((l->>'cantidad')::numeric * (l->>'precio')::numeric * (1 - coalesce((l->>'desc_pct')::numeric, 0) / 100), 2);
    insert into notas_det (nota_id, linea, item_id, cantidad, precio, costo, desc_pct, total)
    values (v_nota_id, n, v_item.id, (l->>'cantidad')::numeric, (l->>'precio')::numeric, v_item.costo_1, coalesce((l->>'desc_pct')::numeric, 0), v_linea);
    update existencias set cantidad = cantidad - (l->>'cantidad')::numeric where item_id = v_item.id and almacen = v_sede;
    insert into kardex (item_id, almacen, tipo, documento, salida, saldo, costo, usuario)
    values (v_item.id, v_sede, 'VENTA', v_numero, (l->>'cantidad')::numeric, v_exist - (l->>'cantidad')::numeric, v_item.costo_1, yo.usuario);
    v_total := v_total + v_linea;
    v_costo := v_costo + (l->>'cantidad')::numeric * v_item.costo_1;
  end loop;

  for pg in select * from jsonb_array_elements(coalesce(p->'pagos','[]')) loop
    select moneda into v_mon from metodos_pago where codigo = pg->>'metodo' and activo;
    if v_mon is null then raise exception 'Método de pago no válido: %.', pg->>'metodo'; end if;
    v_usd := case when v_mon = 'USD' then (pg->>'monto')::numeric else round((pg->>'monto')::numeric / v_tasa, 2) end;
    insert into pagos (nota_id, sede, caja_id, metodo, moneda, monto, tasa, monto_usd, referencia, terminal, usuario)
    values (v_nota_id, v_sede, v_caja.id, pg->>'metodo', v_mon, (pg->>'monto')::numeric, v_tasa, v_usd, pg->>'referencia', pg->>'terminal', yo.usuario);
    v_pagado := v_pagado + v_usd;
  end loop;

  if coalesce(p->>'condicion','CONTADO') = 'CONTADO' and v_pagado + 0.005 < v_total then
    raise exception 'Falta cobrar % $.', round(v_total - v_pagado, 2);
  end if;
  update notas set total_usd = v_total, total_bs = round(v_total * v_tasa, 2), pagado_usd = least(v_pagado, v_total),
         saldo_usd = greatest(v_total - v_pagado, 0), costo_usd = v_costo, utilidad_usd = v_total - v_costo,
         estado = case when v_total - v_pagado > 0.005 then 'CREDITO' else 'PAGADA' end
  where id = v_nota_id;
  return jsonb_build_object('id', v_nota_id, 'numero', v_numero, 'total_usd', v_total, 'vuelto_usd', greatest(v_pagado - v_total, 0));
end $$;

-- ───────────── Caja: lo cobrado en la caja abierta, por método ─────────────
create or replace function resumen_caja(p_sede text)
returns table (metodo text, nombre text, moneda text, cobros bigint, monto numeric, monto_usd numeric)
language sql stable security invoker as $$
  select p.metodo, m.nombre, p.moneda, count(*), sum(p.monto), sum(p.monto_usd)
  from pagos p join metodos_pago m on m.codigo = p.metodo
  where p.caja_id = (select id from cajas where sede = p_sede and estado = 'ABIERTA') and p.estado = 'OK'
  group by p.metodo, m.nombre, p.moneda, m.orden order by m.orden
$$;

-- ───────────── Reportes: ventas por día y tienda ─────────────
create or replace function ventas_por_dia(p_desde date, p_hasta date)
returns table (dia date, sede text, notas bigint, ventas_usd numeric, costo_usd numeric, utilidad_usd numeric)
language sql stable security invoker as $$
  select (n.fecha at time zone 'America/Caracas')::date, n.sede, count(*), sum(n.total_usd), sum(n.costo_usd), sum(n.utilidad_usd)
  from notas n
  where n.tipo = 'VENTA' and n.estado in ('PAGADA','CREDITO')
    and n.fecha >= (p_desde::timestamp at time zone 'America/Caracas')
    and n.fecha <  ((p_hasta + 1)::timestamp at time zone 'America/Caracas')
  group by 1, 2 order by 1, 2
$$;

create or replace function mas_vendidos(p_desde date, p_hasta date, p_sede text default null, p_limite int default 50)
returns table (item_id bigint, codigo_proveedor text, proveedor text, descripcion text, cantidad numeric, ventas_usd numeric)
language sql stable security invoker as $$
  select i.id, i.codigo_proveedor, i.proveedor, a.descripcion, sum(d.cantidad), sum(d.total)
  from notas_det d join notas n on n.id = d.nota_id join items i on i.id = d.item_id join articulos a on a.codigo_interno = i.codigo_interno
  where n.tipo = 'VENTA' and n.estado in ('PAGADA','CREDITO') and (p_sede is null or n.sede = p_sede)
    and n.fecha >= (p_desde::timestamp at time zone 'America/Caracas')
    and n.fecha <  ((p_hasta + 1)::timestamp at time zone 'America/Caracas')
  group by 1, 2, 3, 4 order by 5 desc limit least(p_limite, 500)
$$;

-- Solo usuarios con sesión pueden llamar a las funciones (no el público anónimo).
revoke execute on function registrar_venta(jsonb), buscar_articulos(text, text, int), resumen_caja(text),
  ventas_por_dia(date, date), mas_vendidos(date, date, text, int), siguiente_numero(text, text) from public, anon;
grant execute on function registrar_venta(jsonb), buscar_articulos(text, text, int), resumen_caja(text),
  ventas_por_dia(date, date), mas_vendidos(date, date, text, int) to authenticated;
