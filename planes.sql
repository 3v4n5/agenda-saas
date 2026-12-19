-- ============================================================================
--  PLANES Y INGRESOS — Se ejecuta una vez en el SQL Editor (después de schema.sql, vigencia.sql y equipo.sql). Es idempotente.
--    · Cada negocio tiene un nivel: 'esencial' | 'negocio' | 'pro'.  Durante la PRUEBA de 30 días tiene todo (como Pro).
--    · Esencial: hasta 3 profesionales, sin cuentas de equipo ni ingresos.
--      Negocio:  hasta 5 profesionales con cuenta propia + ingresos (dueño: total y por profesional; cada uno: los suyos).
--      Pro:      hasta 15 + comisión por profesional + exportar a Excel (CSV).
--    · El dueño NO puede cambiar su nivel: solo tú, desde aquí:
--        select public.saas_nivel('barberia-x', 'negocio');
--        select public.saas_activar('agenda', 'barberia-x', 30, 'negocio');   -- activa 30 días y fija el nivel
-- ============================================================================

alter table public.ag_negocios add column if not exists nivel text not null default 'esencial';
alter table public.ag_negocios drop constraint if exists ag_negocios_nivel_chk;
alter table public.ag_negocios add constraint ag_negocios_nivel_chk check (nivel in ('esencial','negocio','pro'));

-- Precio congelado en cada cita (si el servicio cambia de precio después, el historial no se mueve)
alter table public.ag_citas add column if not exists precio bigint;
update public.ag_citas c set precio = coalesce(s.precio, 0) from public.ag_servicios s where c.precio is null and s.id = c.servicio_id;
update public.ag_citas set precio = 0 where precio is null;

-- Comisión que se queda cada profesional (solo Pro). Tabla aparte: así no queda a la vista del público en la página de reservas.
alter table public.ag_profesionales drop constraint if exists ag_prof_comision_chk;
alter table public.ag_profesionales drop column if exists comision_pct;
create table if not exists public.ag_comisiones (
  prof_id uuid primary key references public.ag_profesionales(id) on delete cascade,
  negocio_id uuid not null references public.ag_negocios(id) on delete cascade,
  pct int not null default 0 check (pct between 0 and 100)
);
alter table public.ag_comisiones enable row level security;
revoke all on public.ag_comisiones from anon, public;
drop policy if exists "ag_com_dueno" on public.ag_comisiones;
create policy "ag_com_dueno" on public.ag_comisiones for all to authenticated
  using (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()))
  with check (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid())
              and negocio_id = public.ag_negocio_de(prof_id));
grant select, insert, update, delete on public.ag_comisiones to authenticated;

-- Nivel efectivo: en prueba vigente = Pro
create or replace function public.ag_nivel_de(neg uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when n.plan = 'prueba' and n.activo_hasta > now() then 'pro' else n.nivel end from ag_negocios n where n.id = neg
$$;
revoke all on function public.ag_nivel_de(uuid) from public, anon;
grant execute on function public.ag_nivel_de(uuid) to authenticated;

-- Congela el precio al crear la cita y nadie con sesión lo cambia después
create or replace function public.ag_cita_precio() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    select coalesce(s.precio, 0) into new.precio from ag_servicios s where s.id = new.servicio_id and s.negocio_id = new.negocio_id;
    new.precio := coalesce(new.precio, 0);
  elsif coalesce(auth.role(), '') in ('authenticated', 'anon') then
    new.precio := old.precio;
  end if;
  return new;
end $$;
drop trigger if exists ag_cita_precio on public.ag_citas;
create trigger ag_cita_precio before insert or update on public.ag_citas for each row execute function public.ag_cita_precio();

-- El dueño no puede subirse de nivel
create or replace function public.ag_nivel_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then new.nivel := 'esencial'; else new.nivel := old.nivel; end if;
  end if;
  return new;
end $$;
revoke all on function public.ag_nivel_guard() from public, anon, authenticated;
drop trigger if exists ag_guard_nivel on public.ag_negocios;
create trigger ag_guard_nivel before insert or update on public.ag_negocios for each row execute function public.ag_nivel_guard();

-- Límite de profesionales según el nivel (sale con el mensaje listo para mostrar)
create or replace function public.ag_prof_limite() returns trigger language plpgsql security definer set search_path = public as $$
declare lim int; nv text;
begin
  nv := public.ag_nivel_de(new.negocio_id);
  lim := case nv when 'esencial' then 3 when 'negocio' then 5 else 15 end;
  if (select count(*) from ag_profesionales where negocio_id = new.negocio_id) >= lim then
    raise exception 'Tu plan permite hasta % profesional(es). Sube de plan para agregar más.', lim;
  end if;
  return new;
end $$;

-- Cuentas de equipo solo desde Negocio
create or replace function public.ag_mis_profs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select e.prof_id from ag_equipo e
  where e.email = lower(auth.email())
    and exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null)
    and public.ag_nivel_de(e.negocio_id) in ('negocio', 'pro')
$$;

drop policy if exists "ag_eq_dueno" on public.ag_equipo;
create policy "ag_eq_dueno" on public.ag_equipo for all to authenticated
  using (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()))
  with check (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid())
              and negocio_id = public.ag_negocio_de(prof_id)
              and public.ag_nivel_de(negocio_id) in ('negocio', 'pro'));

-- Quién soy y qué plan tengo (el panel decide qué mostrar con esto)
create or replace function public.ag_mi_rol() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n uuid; p record; nv text; pl text; hasta timestamptz;
begin
  select id, plan, activo_hasta into n, pl, hasta from ag_negocios where user_id = auth.uid();
  if n is not null then
    return jsonb_build_object('rol','dueno','negocio_id',n,'nivel',public.ag_nivel_de(n),'nivel_base',(select nivel from ag_negocios where id = n),'plan',pl,'activo_hasta',hasta);
  end if;
  select pr.id, pr.nombre, pr.negocio_id into p from ag_profesionales pr where pr.id in (select public.ag_mis_profs()) order by pr.orden limit 1;
  if p.id is not null then
    return jsonb_build_object('rol','staff','negocio_id',p.negocio_id,'prof_id',p.id,'prof_nombre',p.nombre,'nivel',public.ag_nivel_de(p.negocio_id));
  end if;
  if exists (select 1 from ag_equipo e where e.email = lower(auth.email())) then return jsonb_build_object('rol', null, 'sin_acceso', true); end if;
  return jsonb_build_object('rol', null);
end $$;
revoke all on function public.ag_mi_rol() from public, anon;
grant execute on function public.ag_mi_rol() to authenticated;

-- ── Ingresos ────────────────────────────────────────────────────────────────
-- Dueño: todo el negocio. Profesional: solo lo suyo. Cuenta las citas "completada" (ingresos) y las futuras
-- confirmadas/pendientes (proyectado) por el precio congelado del servicio. Son ingresos ESTIMADOS: no incluyen propinas ni descuentos.
create or replace function public.ag_ingresos(p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n ag_negocios; es_staff boolean := false; mi uuid; nv text; pro boolean;
begin
  select * into n from ag_negocios where user_id = auth.uid();
  if n.id is null then
    select pr.id into mi from ag_profesionales pr where pr.id in (select public.ag_mis_profs()) order by pr.orden limit 1;
    if mi is null then raise exception 'Sin acceso.'; end if;
    select * into n from ag_negocios where id = (select negocio_id from ag_profesionales where id = mi);
    es_staff := true;
  end if;
  nv := public.ag_nivel_de(n.id); pro := nv = 'pro';
  if nv = 'esencial' then raise exception 'Los ingresos están disponibles desde el plan Negocio.'; end if;
  if p_hasta < p_desde or p_hasta - p_desde > 400 then raise exception 'Rango de fechas no válido.'; end if;
  return (
    with c as (
      select ci.prof_id, ci.estado, coalesce(ci.precio, 0) as precio, (ci.inicio at time zone n.zona)::date as dia, ci.inicio
      from ag_citas ci
      where ci.negocio_id = n.id and (not es_staff or ci.prof_id = mi)
        and (ci.inicio at time zone n.zona)::date between p_desde and p_hasta
    ), pp as (
      select pr.id, pr.nombre, case when pro then coalesce((select k.pct from ag_comisiones k where k.prof_id = pr.id), 0) else 0 end as pct
      from ag_profesionales pr where pr.negocio_id = n.id and (not es_staff or pr.id = mi)
    ), por_prof as (
      select pp.id as prof_id, pp.nombre, pp.pct as comision_pct,
        coalesce(sum(c.precio) filter (where c.estado = 'completada'), 0)::bigint as ingresos,
        count(*) filter (where c.estado = 'completada')::int as citas,
        count(*) filter (where c.estado = 'no_asistio')::int as no_asistio,
        count(*) filter (where c.estado = 'cancelada')::int as canceladas,
        coalesce(sum(c.precio) filter (where c.estado in ('pendiente','confirmada') and c.inicio > now()), 0)::bigint as proyectado
      from pp left join c on c.prof_id = pp.id group by pp.id, pp.nombre, pp.pct
    ), por_dia as (
      select dia, sum(precio)::bigint as ingresos, count(*)::int as citas from c where estado = 'completada' group by dia
    )
    select jsonb_build_object(
      'nivel', nv, 'estimado', true,
      'total', jsonb_build_object(
        'ingresos', coalesce((select sum(ingresos) from por_prof), 0),
        'citas', coalesce((select sum(citas) from por_prof), 0),
        'proyectado', coalesce((select sum(proyectado) from por_prof), 0),
        'comision', case when pro then coalesce((select sum(round(ingresos * comision_pct / 100.0)) from por_prof), 0) else 0 end),
      'por_prof', coalesce((select jsonb_agg(jsonb_build_object('prof_id', prof_id, 'nombre', nombre, 'ingresos', ingresos, 'citas', citas,
          'no_asistio', no_asistio, 'canceladas', canceladas, 'proyectado', proyectado, 'comision_pct', comision_pct,
          'comision', case when pro then round(ingresos * comision_pct / 100.0) else 0 end) order by ingresos desc, nombre) from por_prof), '[]'::jsonb),
      'por_dia', coalesce((select jsonb_agg(jsonb_build_object('dia', dia, 'ingresos', ingresos, 'citas', citas) order by dia) from por_dia), '[]'::jsonb)
    )
  );
end $$;
revoke all on function public.ag_ingresos(date, date) from public, anon;
grant execute on function public.ag_ingresos(date, date) to authenticated;

-- ── Para ti (SQL Editor) ────────────────────────────────────────────────────
create or replace function public.saas_nivel(p_slug text, p_nivel text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if p_nivel not in ('esencial','negocio','pro') then raise exception 'nivel: esencial, negocio o pro'; end if;
  update ag_negocios set nivel = p_nivel where slug = p_slug;
  if not found then raise exception 'No existe ese negocio (%).', p_slug; end if;
  return p_nivel;
end $$;
revoke all on function public.saas_nivel(text, text) from public, anon, authenticated;

drop function if exists public.saas_activar(text, text, int);
create or replace function public.saas_activar(p_producto text, p_slug text, p_dias int default 30, p_nivel text default null)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare nueva timestamptz;
begin
  if p_producto = 'catalogo' then
    update negocios set plan = 'activo', activo_hasta = greatest(now(), activo_hasta) + make_interval(days => p_dias)
      where slug = p_slug returning activo_hasta into nueva;
  elsif p_producto = 'agenda' then
    update ag_negocios set plan = 'activo', activo_hasta = greatest(now(), activo_hasta) + make_interval(days => p_dias),
      nivel = coalesce(p_nivel, nivel) where slug = p_slug returning activo_hasta into nueva;
  else raise exception 'producto debe ser catalogo o agenda'; end if;
  if nueva is null then raise exception 'No existe ese negocio (%).', p_slug; end if;
  return nueva;
end $$;
revoke all on function public.saas_activar(text, text, int, text) from public, anon, authenticated;

drop function if exists public.saas_resumen();
create or replace function public.saas_resumen()
returns table (producto text, slug text, nombre text, plan text, nivel text, activo_hasta timestamptz, dias_restantes int, correo text)
language sql security definer set search_path = public as $$
  select 'catalogo', n.slug, n.nombre, n.plan, null::text, n.activo_hasta, ceil(extract(epoch from n.activo_hasta - now()) / 86400)::int, u.email::text
    from negocios n left join auth.users u on u.id = n.user_id
  union all
  select 'agenda', n.slug, n.nombre, n.plan, n.nivel, n.activo_hasta, ceil(extract(epoch from n.activo_hasta - now()) / 86400)::int, u.email::text
    from ag_negocios n left join auth.users u on u.id = n.user_id
  order by 6
$$;
revoke all on function public.saas_resumen() from public, anon, authenticated;
