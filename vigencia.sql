-- ============================================================================
--  VIGENCIA (prueba gratis de 30 días + renovación) — catálogo y agenda
--  Se ejecuta UNA vez en el SQL Editor del proyecto de Supabase (después de
--  los schema.sql de cada producto). Se puede repetir sin problema.
--  Qué hace:
--   · cada negocio tiene activo_hasta (30 días desde que se registra) y plan
--   · pasada la fecha + 3 días de gracia, su página pública deja de verse y
--     la agenda deja de aceptar reservas (el panel del dueño sigue abierto)
--   · el dueño NO puede cambiarse la fecha: solo tú, desde aquí (saas_activar)
--   · una sola prueba gratis por usuario y producto (borrar y re-crear no la reinicia)
-- ============================================================================

create table if not exists public.saas_pruebas (
  user_id uuid not null, producto text not null, inicio timestamptz not null default now(),
  primary key (user_id, producto));
alter table public.saas_pruebas enable row level security;   -- sin políticas: nadie la lee desde la web

create table if not exists public.saas_ajustes (clave text primary key, valor text not null default '');
alter table public.saas_ajustes enable row level security;
insert into public.saas_ajustes (clave, valor) values
  ('remitente', 'Devans <avisos@devans.online>'),
  ('copia', ''),
  ('contacto_wa', '573236803369'),
  ('precio', '')
on conflict (clave) do nothing;

create or replace function public.saas_vigente(t timestamptz) returns boolean
language sql stable as $$ select t > now() - interval '3 days' $$;

alter table public.negocios    add column if not exists activo_hasta timestamptz not null default (now() + interval '30 days');
alter table public.negocios    add column if not exists plan text not null default 'prueba' check (plan in ('prueba','activo','pausado'));
alter table public.ag_negocios add column if not exists activo_hasta timestamptz not null default (now() + interval '30 days');
alter table public.ag_negocios add column if not exists plan text not null default 'prueba' check (plan in ('prueba','activo','pausado'));

-- quienes ya existen empiezan su prueba hoy
insert into public.saas_pruebas (user_id, producto) select user_id, 'catalogo' from public.negocios on conflict do nothing;
insert into public.saas_pruebas (user_id, producto) select user_id, 'agenda' from public.ag_negocios on conflict do nothing;

create or replace function public.saas_trial_inicio(p_user uuid, p_prod text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare ini timestamptz;
begin
  insert into saas_pruebas (user_id, producto) values (p_user, p_prod) on conflict do nothing;
  select inicio into ini from saas_pruebas where user_id = p_user and producto = p_prod;
  return ini;
end $$;
revoke all on function public.saas_trial_inicio(uuid, text) from public, anon, authenticated;

-- El dueño (rol authenticated) no puede tocar activo_hasta ni plan; al crear, se le da su prueba (una sola)
create or replace function public.saas_vigencia_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare ini timestamptz;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      ini := public.saas_trial_inicio(new.user_id, tg_argv[0]);
      new.activo_hasta := ini + interval '30 days'; new.plan := 'prueba';
    else
      new.activo_hasta := old.activo_hasta; new.plan := old.plan;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.saas_vigencia_guard() from public, anon, authenticated;

drop trigger if exists saas_guard_catalogo on public.negocios;
create trigger saas_guard_catalogo before insert or update on public.negocios
  for each row execute function public.saas_vigencia_guard('catalogo');
drop trigger if exists saas_guard_agenda on public.ag_negocios;
create trigger saas_guard_agenda before insert or update on public.ag_negocios
  for each row execute function public.saas_vigencia_guard('agenda');

-- Lo público solo se ve mientras el plan está vigente (+3 días de gracia)
drop policy if exists "negocios_publico" on public.negocios;
create policy "negocios_publico" on public.negocios for select using (publicado and public.saas_vigente(activo_hasta));
drop policy if exists "vehiculos_publico" on public.vehiculos;
create policy "vehiculos_publico" on public.vehiculos for select using (
  not oculto and exists (select 1 from public.negocios n where n.id = negocio_id and n.publicado and public.saas_vigente(n.activo_hasta)));

drop policy if exists "ag_neg_pub" on public.ag_negocios;
create policy "ag_neg_pub" on public.ag_negocios for select using (publicado and public.saas_vigente(activo_hasta));
drop policy if exists "ag_srv_pub" on public.ag_servicios;
create policy "ag_srv_pub" on public.ag_servicios for select using (
  activo and exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.publicado and public.saas_vigente(n.activo_hasta)));
drop policy if exists "ag_prof_pub" on public.ag_profesionales;
create policy "ag_prof_pub" on public.ag_profesionales for select using (
  activo and exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.publicado and public.saas_vigente(n.activo_hasta)));
drop policy if exists "ag_hor_pub" on public.ag_horarios;
create policy "ag_hor_pub" on public.ag_horarios for select using (
  exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.publicado and public.saas_vigente(n.activo_hasta)));

-- La agenda deja de ofrecer horas y de aceptar reservas con el plan vencido
create or replace function public.ag_horas(p_slug text, p_servicio uuid, p_dia date, p_prof uuid default null)
returns setof timestamptz language plpgsql stable security definer set search_path = public as $$
declare n public.ag_negocios; s public.ag_servicios; hoy date;
begin
  select * into n from ag_negocios where slug = p_slug and publicado and public.saas_vigente(activo_hasta); if not found then return; end if;
  select * into s from ag_servicios where id = p_servicio and negocio_id = n.id and activo; if not found then return; end if;
  hoy := (now() at time zone n.zona)::date;
  if p_dia < hoy or p_dia > hoy + n.dias_max then return; end if;
  return query
    select distinct x from ag_profesionales p, lateral ag_horas_pro(n, s, p_dia, p.id) x
    where p.negocio_id = n.id and p.activo and (p_prof is null or p.id = p_prof)
    order by 1;
end $$;

create or replace function public.ag_reservar(p_slug text, p_servicio uuid, p_inicio timestamptz,
  p_nombre text, p_tel text, p_nota text default '', p_prof uuid default null)
returns json language plpgsql security definer set search_path = public as $$
declare n public.ag_negocios; s public.ag_servicios; c public.ag_citas; est text; pr public.ag_profesionales; dia date;
begin
  select * into n from ag_negocios where slug = p_slug and publicado and public.saas_vigente(activo_hasta); if not found then raise exception 'Negocio no disponible.'; end if;
  select * into s from ag_servicios where id = p_servicio and negocio_id = n.id and activo; if not found then raise exception 'Servicio no disponible.'; end if;
  p_nombre := btrim(coalesce(p_nombre, '')); p_tel := btrim(coalesce(p_tel, '')); p_nota := left(btrim(coalesce(p_nota, '')), 300);
  if char_length(p_nombre) < 2 or char_length(p_nombre) > 80 then raise exception 'Escribe tu nombre.'; end if;
  if p_tel !~ '^[0-9+() -]{7,20}$' then raise exception 'Escribe un teléfono válido.'; end if;
  dia := (p_inicio at time zone n.zona)::date;
  select p.* into pr from ag_profesionales p
    where p.negocio_id = n.id and p.activo and (p_prof is null or p.id = p_prof)
      and exists (select 1 from ag_horas_pro(n, s, dia, p.id) x where x = p_inicio)
    order by p.orden, p.creado limit 1;
  if not found then raise exception 'Esa hora ya no está disponible. Elige otra.'; end if;
  if (select count(*) from ag_citas where negocio_id = n.id and cliente_tel = p_tel and estado = 'pendiente' and inicio > now()) >= 3 then
    raise exception 'Ya tienes varias citas pendientes con este negocio.'; end if;
  if (select count(*) from ag_citas where negocio_id = n.id and estado = 'pendiente' and inicio > now()) >= 300 then
    raise exception 'Este negocio no recibe más reservas por ahora.'; end if;
  est := case when n.auto_confirmar then 'confirmada' else 'pendiente' end;
  begin
    insert into ag_citas (negocio_id, prof_id, prof_nombre, servicio_id, servicio_nombre, duracion_min, inicio, fin, cliente_nombre, cliente_tel, nota, estado)
    values (n.id, pr.id, pr.nombre, s.id, s.nombre, s.duracion_min, p_inicio, p_inicio + make_interval(mins => s.duracion_min + n.descanso_min), p_nombre, p_tel, p_nota, est)
    returning * into c;
  exception when exclusion_violation then raise exception 'Esa hora ya fue tomada. Elige otra.';
  end;
  return json_build_object('id', c.id, 'token', c.token, 'estado', c.estado, 'inicio', c.inicio, 'servicio', c.servicio_nombre, 'duracion_min', c.duracion_min, 'prof', c.prof_nombre);
end $$;

-- ----------------------------------------------------------------------------
--  Activar / renovar a mano (solo desde el SQL Editor; la web no puede llamarla)
--    select public.saas_activar('catalogo', 'lina-escobar', 30);
--    select public.saas_activar('agenda',   'barberia-x',   30);
--  Suma p_dias desde hoy o desde su vencimiento (lo que sea posterior) y deja plan = 'activo'.
--  Para pausar a alguien:  update public.negocios set plan='pausado', activo_hasta=now() where slug='...';
-- ----------------------------------------------------------------------------
create or replace function public.saas_activar(p_producto text, p_slug text, p_dias int default 30)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare nueva timestamptz;
begin
  if p_producto = 'catalogo' then
    update negocios set plan = 'activo', activo_hasta = greatest(now(), activo_hasta) + make_interval(days => p_dias)
      where slug = p_slug returning activo_hasta into nueva;
  elsif p_producto = 'agenda' then
    update ag_negocios set plan = 'activo', activo_hasta = greatest(now(), activo_hasta) + make_interval(days => p_dias)
      where slug = p_slug returning activo_hasta into nueva;
  else raise exception 'producto debe ser catalogo o agenda'; end if;
  if nueva is null then raise exception 'No existe ese negocio (%).', p_slug; end if;
  return nueva;
end $$;
revoke all on function public.saas_activar(text, text, int) from public, anon, authenticated;

-- Resumen para ti:  select * from public.saas_resumen();
create or replace function public.saas_resumen()
returns table (producto text, slug text, nombre text, plan text, activo_hasta timestamptz, dias_restantes int, correo text)
language sql security definer set search_path = public as $$
  select 'catalogo', n.slug, n.nombre, n.plan, n.activo_hasta, ceil(extract(epoch from n.activo_hasta - now()) / 86400)::int, u.email::text
    from negocios n left join auth.users u on u.id = n.user_id
  union all
  select 'agenda', n.slug, n.nombre, n.plan, n.activo_hasta, ceil(extract(epoch from n.activo_hasta - now()) / 86400)::int, u.email::text
    from ag_negocios n left join auth.users u on u.id = n.user_id
  order by 5
$$;
revoke all on function public.saas_resumen() from public, anon, authenticated;
