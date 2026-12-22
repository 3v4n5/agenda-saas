-- Agenda de citas multi-negocio · pega TODO en Supabase → SQL Editor → Run.
-- Convive con el catálogo en el mismo proyecto (todas las tablas empiezan por ag_).
-- Seguridad: el público solo lee servicios/horarios y reserva por funciones controladas;
-- cada negocio solo ve y edita sus propias citas.

create extension if not exists btree_gist;

create table if not exists public.ag_negocios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,60}$'),
  nombre text not null default '',
  descripcion text default '', ciudad text default '', direccion text default '',
  telefono text default '', whatsapp text default '', logo_url text default '',
  color_marca text not null default '', fuente text not null default 'moderna',
  zona text not null default 'America/Bogota',
  paso_min int not null default 30 check (paso_min between 5 and 120),
  descanso_min int not null default 0 check (descanso_min between 0 and 120),
  anticipacion_min int not null default 60 check (anticipacion_min between 0 and 10080),
  dias_max int not null default 30 check (dias_max between 1 and 120),
  auto_confirmar boolean not null default false,
  publicado boolean not null default true,
  creado timestamptz not null default now()
);
-- Apariencia (si la tabla ya existía)
alter table public.ag_negocios add column if not exists color_marca text not null default '';
alter table public.ag_negocios add column if not exists fuente text not null default 'moderna';
alter table public.ag_negocios add column if not exists portada text not null default '';


create table if not exists public.ag_servicios (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.ag_negocios(id) on delete cascade,
  nombre text not null check (char_length(nombre) between 1 and 80),
  descripcion text default '',
  duracion_min int not null check (duracion_min between 5 and 480),
  precio bigint check (precio >= 0),
  activo boolean not null default true,
  orden int not null default 0,
  creado timestamptz not null default now()
);
create index if not exists ag_servicios_n on public.ag_servicios(negocio_id, orden);

-- Equipo: cada negocio tiene al menos un profesional (se crea solo). Con 2 o más, el cliente elige.
create table if not exists public.ag_profesionales (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.ag_negocios(id) on delete cascade,
  nombre text not null check (char_length(nombre) between 1 and 60),
  cargo text default '' check (char_length(cargo) <= 60),
  foto text default '',
  activo boolean not null default true,
  orden int not null default 0,
  creado timestamptz not null default now()
);
create index if not exists ag_prof_n on public.ag_profesionales(negocio_id, orden);

-- dia: 0 = domingo … 6 = sábado. Un día puede tener varios tramos (ej. mañana y tarde).
create table if not exists public.ag_horarios (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.ag_negocios(id) on delete cascade,
  prof_id uuid not null references public.ag_profesionales(id) on delete cascade,
  dia int not null check (dia between 0 and 6),
  desde time not null, hasta time not null,
  check (desde < hasta)
);
create index if not exists ag_horarios_n on public.ag_horarios(negocio_id, dia);
create index if not exists ag_horarios_p on public.ag_horarios(prof_id, dia);

create table if not exists public.ag_bloqueos (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.ag_negocios(id) on delete cascade,
  desde timestamptz not null, hasta timestamptz not null,
  motivo text default '',
  check (desde < hasta)
);
create index if not exists ag_bloqueos_n on public.ag_bloqueos(negocio_id, desde);

-- "fin" incluye el descanso entre citas; "duracion_min" es lo que ve el cliente.
create table if not exists public.ag_citas (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.ag_negocios(id) on delete cascade,
  servicio_id uuid references public.ag_servicios(id) on delete set null,
  prof_id uuid references public.ag_profesionales(id) on delete set null,
  prof_nombre text not null default '',
  servicio_nombre text not null default '',
  duracion_min int not null,
  inicio timestamptz not null, fin timestamptz not null,
  cliente_nombre text not null check (char_length(cliente_nombre) between 2 and 80),
  cliente_tel text not null check (cliente_tel ~ '^[0-9+() -]{7,20}$'),
  nota text default '' check (char_length(nota) <= 300),
  estado text not null default 'pendiente' check (estado in ('pendiente','confirmada','cancelada','completada','no_asistio')),
  token uuid not null default gen_random_uuid(),
  creado timestamptz not null default now(),
  check (inicio < fin),
  -- imposible dos citas activas del mismo profesional que se crucen, ni con reservas simultáneas
  constraint ag_sin_cruces exclude using gist (
    prof_id with =, tstzrange(inicio, fin) with &&
  ) where (estado in ('pendiente','confirmada') and prof_id is not null)
);
create index if not exists ag_citas_n on public.ag_citas(negocio_id, inicio);
create index if not exists ag_citas_p on public.ag_citas(prof_id, inicio);

alter table public.ag_negocios  enable row level security;
alter table public.ag_servicios enable row level security;
alter table public.ag_profesionales enable row level security;
alter table public.ag_horarios  enable row level security;
alter table public.ag_bloqueos  enable row level security;
alter table public.ag_citas     enable row level security;

-- Público: ve negocios publicados, sus servicios activos y sus horarios (nada de citas ni bloqueos)
create policy "ag_neg_pub" on public.ag_negocios for select using (publicado);
create policy "ag_srv_pub" on public.ag_servicios for select using (
  activo and exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.publicado));
create policy "ag_prof_pub" on public.ag_profesionales for select using (
  activo and exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.publicado));
create policy "ag_hor_pub" on public.ag_horarios for select using (
  exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.publicado));

-- Dueño: todo lo suyo
create policy "ag_neg_dueno" on public.ag_negocios for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "ag_srv_dueno" on public.ag_servicios for all to authenticated
  using (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()))
  with check (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()));
create policy "ag_prof_dueno" on public.ag_profesionales for all to authenticated
  using (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()))
  with check (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()));
create policy "ag_hor_dueno" on public.ag_horarios for all to authenticated
  using (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()))
  with check (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()));
create policy "ag_blo_dueno" on public.ag_bloqueos for all to authenticated
  using (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()))
  with check (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()));
create policy "ag_cit_dueno" on public.ag_citas for all to authenticated
  using (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()))
  with check (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()));

-- Permisos de API (el proyecto no los da solos)
grant usage on schema public to anon, authenticated;
grant select on public.ag_negocios, public.ag_servicios, public.ag_horarios, public.ag_profesionales to anon;
grant select, insert, update, delete on public.ag_negocios, public.ag_servicios, public.ag_horarios,
  public.ag_bloqueos, public.ag_citas, public.ag_profesionales to authenticated;

-- Al crear un negocio nace su primer profesional; máximo 10 por negocio.
create or replace function public.ag_prof_inicial() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into ag_profesionales (negocio_id, nombre) values (new.id, coalesce(nullif(btrim(new.nombre), ''), 'Principal'));
  return new;
end $$;
drop trigger if exists ag_prof_inicial on public.ag_negocios;
create trigger ag_prof_inicial after insert on public.ag_negocios for each row execute function public.ag_prof_inicial();

create or replace function public.ag_prof_limite() returns trigger language plpgsql as $$
begin
  if (select count(*) from ag_profesionales where negocio_id = new.negocio_id) >= 10 then
    raise exception 'Máximo 10 profesionales por negocio.'; end if;
  return new;
end $$;
drop trigger if exists ag_prof_limite on public.ag_profesionales;
create trigger ag_prof_limite before insert on public.ag_profesionales for each row execute function public.ag_prof_limite();

-- Horas libres de UN profesional (interna): descuenta sus citas, bloqueos del negocio, anticipación y descanso
create or replace function public.ag_horas_pro(n public.ag_negocios, s public.ag_servicios, p_dia date, p_prof uuid)
returns setof timestamptz language plpgsql stable security definer set search_path = public as $$
declare h record; t timestamptz; fin_h timestamptz; dur interval;
begin
  dur := make_interval(mins => s.duracion_min + n.descanso_min);
  for h in select * from ag_horarios where prof_id = p_prof and dia = extract(dow from p_dia)::int order by desde loop
    t := (p_dia + h.desde) at time zone n.zona;
    fin_h := (p_dia + h.hasta) at time zone n.zona;
    while t + make_interval(mins => s.duracion_min) <= fin_h loop
      if t >= now() + make_interval(mins => n.anticipacion_min)
         and not exists (select 1 from ag_bloqueos b where b.negocio_id = n.id and tstzrange(b.desde, b.hasta) && tstzrange(t, t + dur))
         and not exists (select 1 from ag_citas c where c.prof_id = p_prof and c.estado in ('pendiente','confirmada') and tstzrange(c.inicio, c.fin) && tstzrange(t, t + dur))
      then return next t; end if;
      t := t + make_interval(mins => n.paso_min);
    end loop;
  end loop;
end $$;

-- Horas libres de un servicio en un día. p_prof nulo = cualquier profesional activo.
drop function if exists public.ag_horas(text, uuid, date);
create or replace function public.ag_horas(p_slug text, p_servicio uuid, p_dia date, p_prof uuid default null)
returns setof timestamptz language plpgsql stable security definer set search_path = public as $$
declare n public.ag_negocios; s public.ag_servicios; hoy date;
begin
  select * into n from ag_negocios where slug = p_slug and publicado; if not found then return; end if;
  select * into s from ag_servicios where id = p_servicio and negocio_id = n.id and activo; if not found then return; end if;
  hoy := (now() at time zone n.zona)::date;
  if p_dia < hoy or p_dia > hoy + n.dias_max then return; end if;
  return query
    select distinct x from ag_profesionales p, lateral ag_horas_pro(n, s, p_dia, p.id) x
    where p.negocio_id = n.id and p.activo and (p_prof is null or p.id = p_prof)
    order by 1;
end $$;

-- Reservar desde la página pública: valida todo en el servidor. Sin profesional, asigna el primero libre.
drop function if exists public.ag_reservar(text, uuid, timestamptz, text, text, text);
create or replace function public.ag_reservar(p_slug text, p_servicio uuid, p_inicio timestamptz,
  p_nombre text, p_tel text, p_nota text default '', p_prof uuid default null)
returns json language plpgsql security definer set search_path = public as $$
declare n public.ag_negocios; s public.ag_servicios; c public.ag_citas; est text; pr public.ag_profesionales; dia date;
begin
  select * into n from ag_negocios where slug = p_slug and publicado; if not found then raise exception 'Negocio no disponible.'; end if;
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

-- El cliente cancela su propia cita con el token que recibió al reservar
create or replace function public.ag_cancelar(p_id uuid, p_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update ag_citas set estado = 'cancelada' where id = p_id and token = p_token and estado in ('pendiente','confirmada') and inicio > now();
  return found;
end $$;

revoke all on function public.ag_horas_pro(public.ag_negocios, public.ag_servicios, date, uuid) from public;
revoke all on function public.ag_horas(text, uuid, date, uuid) from public;
revoke all on function public.ag_reservar(text, uuid, timestamptz, text, text, text, uuid) from public;
revoke all on function public.ag_cancelar(uuid, uuid) from public;
grant execute on function public.ag_horas(text, uuid, date, uuid) to anon, authenticated;
grant execute on function public.ag_reservar(text, uuid, timestamptz, text, text, text, uuid) to anon, authenticated;
grant execute on function public.ag_cancelar(uuid, uuid) to anon, authenticated;

-- Logo del negocio (bucket propio, lectura pública, escritura solo en la carpeta del dueño)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ag-fotos', 'ag-fotos', true, 2097152, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;
create policy "agf_leer" on storage.objects for select using (bucket_id = 'ag-fotos');
create policy "agf_subir" on storage.objects for insert to authenticated with check (
  bucket_id = 'ag-fotos' and (storage.foldername(name))[1] in (select id::text from public.ag_negocios where user_id = auth.uid()));
create policy "agf_borrar" on storage.objects for delete to authenticated using (
  bucket_id = 'ag-fotos' and (storage.foldername(name))[1] in (select id::text from public.ag_negocios where user_id = auth.uid()));
