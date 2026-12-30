-- ERP Repuestos Chinos · Piloto en Supabase · 03: funciones
-- Toda la lógica que escribe (vender, abrir y cerrar caja, tasas) vive aquí, dentro de la base de datos.
-- Cada función revisa el permiso y la tienda del usuario antes de hacer nada, y lo hace todo o nada.

-- ───────────────────────── Utilidades ─────────────────────────

create or replace function siguiente(p_clave text) returns bigint language sql security definer set search_path = public as $$
  insert into correlativos values (p_clave, 1) on conflict (clave) do update set n = correlativos.n + 1 returning n
$$;

create or replace function exigir(p_permiso text) returns perfiles language plpgsql stable security definer set search_path = public as $$
declare pf perfiles;
begin
  pf := mi_perfil();
  if pf.user_id is null then raise exception 'Sesión no válida: vuelve a entrar.'; end if;
  if not tiene_permiso(p_permiso) then raise exception 'No tienes permiso para esto (%).', p_permiso; end if;
  return pf;
end $$;

create or replace function exigir_sede(p_sede text) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_sede is null or not exists (select 1 from sedes where codigo = p_sede) then raise exception 'Tienda no válida.'; end if;
  if not ve_sede(p_sede) then raise exception 'No trabajas en la tienda %.', p_sede; end if;
end $$;

-- Montos en los mensajes con coma decimal: 1234.5 → 1.234,50
create or replace function m2(x numeric) returns text language sql immutable as $$
  select translate(to_char(round(coalesce(x, 0), 2), 'FM999,999,999,990.00'), ',.', '.,')
$$;

-- Tasas del día, como tasasVenta_() del ERP
create or replace function tasas_venta() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('bcv', bcv, 'implicita', coalesce(implicita, 0), 'usdt', coalesce(usdt, 0), 'fecha', fecha)
                   from tasas order by id desc limit 1),
                  jsonb_build_object('bcv', 0, 'implicita', 0, 'usdt', 0, 'fecha', null))
$$;

-- Precio 2 por unidad a partir del Precio 1 (precio2_ del ERP)
create or replace function precio2(p1 numeric, l1 numeric, l2 numeric, t jsonb) returns numeric language sql immutable as $$
  select round(case
    when (t->>'implicita')::numeric > 0 and (t->>'bcv')::numeric > 0 then p1 * (t->>'implicita')::numeric / (t->>'bcv')::numeric
    when l1 > 0 and l2 > 0 then p1 * l2 / l1
    else p1 end, 2)
$$;

-- Tasa a la que se convierten los Bs: a Precio 1 la USDT (si no, la implícita); a Precio 2 la BCV (tasaCobro_ del ERP)
create or replace function tasa_cobro(p_lista int, t jsonb) returns numeric language sql immutable as $$
  select case when p_lista = 2 then (t->>'bcv')::numeric
              when (t->>'usdt')::numeric > 0 then (t->>'usdt')::numeric
              when (t->>'implicita')::numeric > 0 then (t->>'implicita')::numeric
              else (t->>'bcv')::numeric end
$$;

-- ───────────────────────── Sesión ─────────────────────────

create or replace function mi_sesion() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pf perfiles; perms text[];
begin
  pf := mi_perfil();
  if pf.user_id is null then raise exception 'Tu usuario no está dado de alta en el ERP (falta su perfil).'; end if;
  select array_agg(distinct p) into perms from roles r, unnest(r.permisos) p where r.rol = any (pf.roles);
  return jsonb_build_object(
    'usuario', pf.usuario, 'nombre', pf.nombre, 'roles', pf.roles, 'sede', pf.sede, 'permisos', coalesce(perms, '{}'),
    'sedes', (select jsonb_agg(jsonb_build_object('codigo', codigo, 'nombre', nombre, 'zona', zona) order by codigo)
              from sedes where ve_sede(codigo)),
    'metodos', (select jsonb_agg(jsonb_build_object('codigo', codigo, 'nombre', nombre, 'moneda', moneda) order by orden)
                from metodos_pago where activo),
    'tasas', tasas_venta(),
    'stock_negativo', coalesce((select valor from config where clave = 'PERMITIR_STOCK_NEGATIVO'), 'NO') = 'SI');
end $$;

create or replace function guardar_tasas(p_bcv numeric, p_implicita numeric, p_usdt numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pf perfiles;
begin
  pf := exigir('tasa_editar');
  if coalesce(p_bcv, 0) <= 0 then raise exception 'La tasa BCV debe ser mayor que cero.'; end if;
  insert into tasas (bcv, implicita, usdt, usuario) values (p_bcv, coalesce(p_implicita, 0), coalesce(p_usdt, 0), pf.usuario);
  return tasas_venta();
end $$;

-- ───────────────────────── Búsqueda de artículos ─────────────────────────
-- Cada palabra debe aparecer en el código RCH, el código del proveedor, la descripción, la aplicación o el proveedor.

create or replace function buscar_articulos(p_texto text, p_limite int default 60) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare pf perfiles; palabras text[]; costos boolean; t jsonb;
begin
  pf := exigir('buscar');
  palabras := array(select '%' || w || '%' from regexp_split_to_table(upper(trim(coalesce(p_texto, ''))), '\s+') w where w <> '');
  if cardinality(palabras) = 0 then return '[]'::jsonb; end if;
  costos := tiene_permiso('ver_costos');
  t := tasas_venta();
  return coalesce((
    select jsonb_agg(fila order by orden_exist desc, descripcion)
    from (
      select jsonb_build_object(
        'item_id', i.id, 'codigo_interno', i.codigo_interno, 'codigo_proveedor', i.codigo_proveedor, 'proveedor', i.proveedor,
        'descripcion', a.descripcion, 'aplicacion', a.aplicacion, 'medida', a.medida, 'categoria', a.categoria,
        'precio_1', i.precio_1, 'precio_2', precio2(i.precio_1, i.precio_1, i.precio_2, t),
        'costo_1', case when costos then i.costo_1 end,
        'existencias', coalesce((select jsonb_object_agg(e.sede, e.cantidad) from existencias e where e.item_id = i.id), '{}'::jsonb)
      ) fila, a.descripcion,
        (select coalesce(sum(e.cantidad), 0) from existencias e where e.item_id = i.id and ve_sede(e.sede)) > 0 orden_exist
      from items i join articulos a on a.codigo_interno = i.codigo_interno
      where i.activo and a.activo and i.busca like palabras[1] and i.busca like all (palabras)
      limit least(greatest(coalesce(p_limite, 60), 1), 200)
    ) x), '[]'::jsonb);
end $$;

-- ───────────────────────── Caja ─────────────────────────

create or replace function caja_abierta(p_sede text) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform exigir('caja');
  perform exigir_sede(p_sede);
  return (select to_jsonb(c) from cajas c where sede = p_sede and estado = 'ABIERTA');
end $$;

create or replace function abrir_caja(p_sede text, p_fondo_usd numeric default 0, p_fondo_bs numeric default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pf perfiles; c cajas;
begin
  pf := exigir('caja');
  perform exigir_sede(p_sede);
  if exists (select 1 from cajas where sede = p_sede and estado = 'ABIERTA') then raise exception 'La caja de % ya está abierta.', p_sede; end if;
  insert into cajas (numero, sede, abierta_por, fondo_usd, fondo_bs)
    values (p_sede || '-C' || lpad(siguiente('CAJA-' || p_sede)::text, 5, '0'), p_sede, pf.usuario, coalesce(p_fondo_usd, 0), coalesce(p_fondo_bs, 0))
    returning * into c;
  return to_jsonb(c);
end $$;

-- Lo cobrado en una caja, por método de pago
create or replace function resumen_caja(p_caja_id bigint) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c cajas;
begin
  perform exigir('caja');
  select * into c from cajas where id = p_caja_id;
  if c.id is null then raise exception 'Caja no encontrada.'; end if;
  perform exigir_sede(c.sede);
  return jsonb_build_object(
    'caja', to_jsonb(c),
    'notas', (select count(*) from notas where caja_id = c.id),
    'total_usd', (select coalesce(sum(total_usd), 0) from notas where caja_id = c.id),
    'vuelto_usd', (select coalesce(sum(vuelto_usd), 0) from notas where caja_id = c.id),
    'metodos', coalesce((
      select jsonb_agg(jsonb_build_object('metodo', m.codigo, 'nombre', m.nombre, 'moneda', m.moneda,
                                          'monto', round(coalesce(x.monto, 0), 2), 'monto_usd', round(coalesce(x.usd, 0), 2)) order by m.orden)
      from metodos_pago m
      left join (select metodo, sum(monto) monto, sum(monto_usd) usd from pagos where caja_id = c.id group by metodo) x on x.metodo = m.codigo
      where m.activo or x.metodo is not null), '[]'::jsonb));
end $$;

-- p_contado: {"EFECTIVO_USD": 120, "PAGO_MOVIL": 35000, ...} lo contado o reportado por el banco, en la moneda del método.
create or replace function cerrar_caja(p_caja_id bigint, p_contado jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pf perfiles; c cajas; r jsonb; det jsonb;
begin
  pf := exigir('caja');
  select * into c from cajas where id = p_caja_id for update;
  if c.id is null then raise exception 'Caja no encontrada.'; end if;
  perform exigir_sede(c.sede);
  if c.estado <> 'ABIERTA' then raise exception 'La caja % ya está cerrada.', c.numero; end if;
  r := resumen_caja(p_caja_id);
  select jsonb_agg(m || jsonb_build_object(
           'contado', coalesce((p_contado->>(m->>'metodo'))::numeric, 0),
           'diferencia', round(coalesce((p_contado->>(m->>'metodo'))::numeric, 0) - (m->>'monto')::numeric
                               - case m->>'metodo' when 'EFECTIVO_USD' then c.fondo_usd when 'EFECTIVO_BS' then c.fondo_bs else 0 end, 2)))
    into det from jsonb_array_elements(r->'metodos') m;
  r := jsonb_set(r, '{metodos}', coalesce(det, '[]'::jsonb));
  update cajas set estado = 'CERRADA', cerrada = now(), cerrada_por = pf.usuario, contado = p_contado, resumen = r where id = c.id;
  return r;
end $$;

-- ───────────────────────── Venta ─────────────────────────
-- p: {"sede": "AV", "lista": 1, "cliente": {"documento": "V12345678", "nombre": "...", "telefono": "..."},
--     "lineas": [{"item_id": 1, "cantidad": 2, "precio_1": 10.5}], "pagos": [{"metodo": "PAGO_MOVIL", "monto": 3500, "referencia": "1234"}]}
-- El precio_1 de la línea es opcional (si no viene, el de lista). Bajarlo pide el permiso descuento_autorizar.

create or replace function registrar_venta(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pf perfiles; v_sede text := p->>'sede'; v_lista int := coalesce((p->>'lista')::int, 1);
  t jsonb; v_tc numeric; c cajas; n notas; cli bigint; l jsonb; it items; ex numeric; negativo boolean;
  p1 numeric; p2 numeric; cant numeric; tot1 numeric := 0; tot2 numeric := 0; total numeric; pagado numeric := 0;
  pg jsonb; met metodos_pago; monto numeric; usd numeric;
begin
  pf := exigir('facturar');
  perform exigir_sede(v_sede);
  if v_lista not in (1, 2) then raise exception 'Lista de precio no válida.'; end if;
  if jsonb_typeof(p->'lineas') <> 'array' or jsonb_array_length(p->'lineas') = 0 then raise exception 'La nota no tiene artículos.'; end if;
  select * into c from cajas where sede = v_sede and estado = 'ABIERTA' for update;
  if c.id is null then raise exception 'La caja de % no está abierta.', v_sede; end if;
  t := tasas_venta();
  if (t->>'bcv')::numeric <= 0 then raise exception 'No hay tasa del día cargada.'; end if;
  v_tc := tasa_cobro(v_lista, t);
  negativo := coalesce((select valor from config where clave = 'PERMITIR_STOCK_NEGATIVO'), 'NO') = 'SI';

  -- Cliente (opcional): se busca por documento o se crea
  if coalesce(p->'cliente'->>'documento', '') <> '' then
    insert into clientes (documento, nombre, telefono)
      values (upper(trim(p->'cliente'->>'documento')), coalesce(nullif(trim(p->'cliente'->>'nombre'), ''), 'CLIENTE'), p->'cliente'->>'telefono')
      on conflict (documento) do update set nombre = coalesce(nullif(trim(excluded.nombre), ''), clientes.nombre)
      returning id into cli;
  end if;

  insert into notas (numero, sede, caja_id, cliente_id, usuario, lista, tasa, tasa_bcv)
    values (v_sede || '-' || lpad(siguiente('NOTA-' || v_sede)::text, 6, '0'), v_sede, c.id, cli, pf.usuario, v_lista, v_tc, (t->>'bcv')::numeric)
    returning * into n;

  for l in select * from jsonb_array_elements(p->'lineas') loop
    cant := coalesce((l->>'cantidad')::numeric, 0);
    if cant <= 0 then raise exception 'Cantidad no válida.'; end if;
    select * into it from items where id = (l->>'item_id')::bigint and activo;
    if it.id is null then raise exception 'Artículo % no encontrado.', l->>'item_id'; end if;
    p1 := round(coalesce((l->>'precio_1')::numeric, it.precio_1), 2);
    if p1 <= 0 then raise exception 'El artículo % no tiene precio.', it.codigo_interno; end if;
    if p1 < it.precio_1 - 0.005 and not tiene_permiso('descuento_autorizar') then
      raise exception 'Bajar el precio de % requiere autorización de un gerente.', it.codigo_interno;
    end if;
    p2 := precio2(p1, it.precio_1, it.precio_2, t);
    -- Existencia: se bloquea la fila para que dos cajas no vendan la misma pieza a la vez
    insert into existencias values (it.id, v_sede, 0) on conflict do nothing;
    select cantidad into ex from existencias where item_id = it.id and sede = v_sede for update;
    if ex < cant and not negativo then
      raise exception 'Sin existencia suficiente de % en % (hay %).', it.codigo_interno, v_sede, ex;
    end if;
    update existencias set cantidad = cantidad - cant where item_id = it.id and sede = v_sede;
    insert into notas_det (nota_id, item_id, cantidad, precio_1, precio_2, precio, importe)
      values (n.id, it.id, cant, p1, p2, case v_lista when 1 then p1 else p2 end, round(cant * case v_lista when 1 then p1 else p2 end, 2));
    insert into kardex (item_id, sede, tipo, cantidad, saldo, documento, usuario) values (it.id, v_sede, 'VENTA', -cant, ex - cant, n.numero, pf.usuario);
    tot1 := tot1 + round(cant * p1, 2);
    tot2 := tot2 + round(cant * p2, 2);
  end loop;
  total := case v_lista when 1 then tot1 else tot2 end;

  -- Cobro: los Bs se pasan a $ con la tasa de la lista
  for pg in select * from jsonb_array_elements(coalesce(p->'pagos', '[]'::jsonb)) loop
    select * into met from metodos_pago where codigo = pg->>'metodo' and activo;
    if met.codigo is null then raise exception 'Método de pago % no válido.', pg->>'metodo'; end if;
    monto := round(coalesce((pg->>'monto')::numeric, 0), 2);
    if monto <= 0 then continue; end if;
    usd := case met.moneda when 'USD' then monto else round(monto / v_tc, 2) end;
    insert into pagos (nota_id, caja_id, metodo, moneda, monto, tasa, monto_usd, referencia)
      values (n.id, c.id, met.codigo, met.moneda, monto, case met.moneda when 'BS' then v_tc end, usd, nullif(pg->>'referencia', ''));
    pagado := pagado + usd;
  end loop;
  if pagado < total - 0.01 then
    raise exception 'Falta cobrar $ % (total $ %, cobrado $ %).', m2(total - pagado), m2(total), m2(pagado);
  end if;

  update notas set total_p1 = tot1, total_p2 = tot2, total_usd = total, total_bs = round(total * v_tc, 2),
                   vuelto_usd = round(greatest(pagado - total, 0), 2)
    where id = n.id returning * into n;
  return jsonb_build_object('id', n.id, 'numero', n.numero, 'total_usd', n.total_usd, 'total_bs', n.total_bs,
                            'tasa', v_tc, 'vuelto_usd', n.vuelto_usd);
end $$;

-- ───────────────────────── Reportes ─────────────────────────
-- Ventas entre dos fechas (hora de Venezuela), por día, por tienda y los 20 artículos más vendidos.

create or replace function reporte_ventas(p_desde date, p_hasta date, p_sede text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pf perfiles;
begin
  pf := exigir('reportes');
  if p_sede is not null then perform exigir_sede(p_sede); end if;
  return (
    with v as (
      select n.* , (n.fecha at time zone 'America/Caracas')::date dia from notas n
      where n.estado = 'PAGADA' and (n.fecha at time zone 'America/Caracas')::date between p_desde and p_hasta
        and (p_sede is null or n.sede = p_sede) and ve_sede(n.sede))
    select jsonb_build_object(
      'totales', (select jsonb_build_object('notas', count(*), 'total_usd', coalesce(sum(total_usd), 0), 'total_bs', coalesce(sum(total_bs), 0)) from v),
      'por_dia', coalesce((select jsonb_agg(x order by x->>'dia') from (
                   select jsonb_build_object('dia', dia, 'notas', count(*), 'total_usd', sum(total_usd)) x from v group by dia) d), '[]'::jsonb),
      'por_sede', coalesce((select jsonb_agg(x order by x->>'sede') from (
                   select jsonb_build_object('sede', sede, 'notas', count(*), 'total_usd', sum(total_usd)) x from v group by sede) s), '[]'::jsonb),
      'por_metodo', coalesce((select jsonb_agg(x) from (
                   select jsonb_build_object('metodo', pg.metodo, 'monto', sum(pg.monto), 'monto_usd', sum(pg.monto_usd)) x
                   from pagos pg join v on v.id = pg.nota_id group by pg.metodo order by sum(pg.monto_usd) desc) m), '[]'::jsonb),
      'top', coalesce((select jsonb_agg(x) from (
                   select jsonb_build_object('codigo_interno', i.codigo_interno, 'descripcion', a.descripcion, 'proveedor', i.proveedor,
                                             'cantidad', sum(d.cantidad), 'total_usd', sum(d.importe)) x
                   from notas_det d join v on v.id = d.nota_id join items i on i.id = d.item_id join articulos a on a.codigo_interno = i.codigo_interno
                   group by i.codigo_interno, a.descripcion, i.proveedor order by sum(d.importe) desc limit 20) t), '[]'::jsonb)));
end $$;

-- ───────────────────────── Permisos de ejecución ─────────────────────────
-- Solo los usuarios que entraron con su clave pueden llamar estas funciones (nunca la clave pública sola).
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
