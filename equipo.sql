-- ============================================================================
-- EQUIPO: cada profesional puede entrar con su propio usuario y ver/gestionar SOLO su agenda.
-- Se ejecuta una vez en el SQL Editor de Supabase (después de schema.sql y vigencia.sql). Es idempotente.
--   · El dueño escribe el correo del profesional en el panel (pestaña Equipo).
--   · El profesional se registra/inicia sesión con ESE correo (debe estar confirmado) en panel.html.
--   · Las reglas de seguridad (RLS) limitan todo a su propio profesional, aunque alguien manipule la página.
-- ============================================================================

-- Bloqueos por profesional (prof_id nulo = afecta a todo el negocio, como hasta ahora)
alter table public.ag_bloqueos add column if not exists prof_id uuid references public.ag_profesionales(id) on delete cascade;
create index if not exists ag_bloqueos_p on public.ag_bloqueos(prof_id, desde);

create table if not exists public.ag_equipo (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.ag_negocios(id) on delete cascade,
  prof_id uuid not null unique references public.ag_profesionales(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  creado timestamptz not null default now()
);
-- un correo = un profesional (un barbero que trabaja en dos negocios necesitará otro correo)
create unique index if not exists ag_equipo_email on public.ag_equipo(email);
alter table public.ag_equipo enable row level security;

-- Mis profesionales: solo si el usuario tiene el correo CONFIRMADO (evita registrarse con el correo de otro)
create or replace function public.ag_mis_profs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select e.prof_id from ag_equipo e
  where e.email = lower(auth.email())
    and exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null)
$$;
create or replace function public.ag_mis_negocios() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct e.negocio_id from ag_equipo e where e.prof_id in (select public.ag_mis_profs())
$$;
create or replace function public.ag_negocio_de(p uuid) returns uuid
language sql stable security definer set search_path = public as $$ select negocio_id from ag_profesionales where id = p $$;

-- Quién soy: 'dueno', 'staff' o nada. El panel decide qué pantalla mostrar con esto.
create or replace function public.ag_mi_rol() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n uuid; p record;
begin
  select id into n from ag_negocios where user_id = auth.uid();
  if n is not null then return jsonb_build_object('rol','dueno','negocio_id',n); end if;
  select pr.id, pr.nombre, pr.negocio_id into p from ag_profesionales pr where pr.id in (select public.ag_mis_profs()) order by pr.orden limit 1;
  if p.id is not null then return jsonb_build_object('rol','staff','negocio_id',p.negocio_id,'prof_id',p.id,'prof_nombre',p.nombre); end if;
  return jsonb_build_object('rol', null);
end $$;
revoke all on function public.ag_mis_profs(), public.ag_mis_negocios(), public.ag_negocio_de(uuid), public.ag_mi_rol() from public, anon;
grant execute on function public.ag_mis_profs(), public.ag_mis_negocios(), public.ag_negocio_de(uuid), public.ag_mi_rol() to authenticated;

-- Dueño: gestiona el equipo de su negocio
drop policy if exists "ag_eq_dueno" on public.ag_equipo;
create policy "ag_eq_dueno" on public.ag_equipo for all to authenticated
  using (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid()))
  with check (exists (select 1 from public.ag_negocios n where n.id = negocio_id and n.user_id = auth.uid())
              and negocio_id = public.ag_negocio_de(prof_id));
grant select, insert, update, delete on public.ag_equipo to authenticated;

-- Profesional (staff): lectura del contexto mínimo
drop policy if exists "ag_neg_staff" on public.ag_negocios;
create policy "ag_neg_staff" on public.ag_negocios for select to authenticated using (id in (select public.ag_mis_negocios()));
drop policy if exists "ag_srv_staff" on public.ag_servicios;
create policy "ag_srv_staff" on public.ag_servicios for select to authenticated using (negocio_id in (select public.ag_mis_negocios()));
drop policy if exists "ag_prof_staff" on public.ag_profesionales;
create policy "ag_prof_staff" on public.ag_profesionales for select to authenticated using (id in (select public.ag_mis_profs()));

-- Profesional: SOLO sus citas (ver, crear, cancelar/reagendar); no puede pasarlas a otro profesional
drop policy if exists "ag_cit_staff_sel" on public.ag_citas;
create policy "ag_cit_staff_sel" on public.ag_citas for select to authenticated using (prof_id in (select public.ag_mis_profs()));
drop policy if exists "ag_cit_staff_ins" on public.ag_citas;
create policy "ag_cit_staff_ins" on public.ag_citas for insert to authenticated
  with check (prof_id in (select public.ag_mis_profs()) and negocio_id = public.ag_negocio_de(prof_id));
drop policy if exists "ag_cit_staff_upd" on public.ag_citas;
create policy "ag_cit_staff_upd" on public.ag_citas for update to authenticated
  using (prof_id in (select public.ag_mis_profs()))
  with check (prof_id in (select public.ag_mis_profs()) and negocio_id = public.ag_negocio_de(prof_id));

-- Profesional: su propio horario semanal
drop policy if exists "ag_hor_staff" on public.ag_horarios;
create policy "ag_hor_staff" on public.ag_horarios for all to authenticated
  using (prof_id in (select public.ag_mis_profs()))
  with check (prof_id in (select public.ag_mis_profs()) and negocio_id = public.ag_negocio_de(prof_id));

-- Profesional: ve los bloqueos del negocio y los suyos; solo crea/edita/borra los suyos
drop policy if exists "ag_blo_staff_sel" on public.ag_bloqueos;
create policy "ag_blo_staff_sel" on public.ag_bloqueos for select to authenticated
  using (prof_id in (select public.ag_mis_profs()) or (prof_id is null and negocio_id in (select public.ag_mis_negocios())));
drop policy if exists "ag_blo_staff_ins" on public.ag_bloqueos;
create policy "ag_blo_staff_ins" on public.ag_bloqueos for insert to authenticated
  with check (prof_id in (select public.ag_mis_profs()) and negocio_id = public.ag_negocio_de(prof_id));
drop policy if exists "ag_blo_staff_upd" on public.ag_bloqueos;
create policy "ag_blo_staff_upd" on public.ag_bloqueos for update to authenticated
  using (prof_id in (select public.ag_mis_profs()))
  with check (prof_id in (select public.ag_mis_profs()) and negocio_id = public.ag_negocio_de(prof_id));
drop policy if exists "ag_blo_staff_del" on public.ag_bloqueos;
create policy "ag_blo_staff_del" on public.ag_bloqueos for delete to authenticated using (prof_id in (select public.ag_mis_profs()));

-- Disponibilidad: un bloqueo con prof_id solo afecta a ese profesional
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
         and not exists (select 1 from ag_bloqueos b where b.negocio_id = n.id and (b.prof_id is null or b.prof_id = p_prof) and tstzrange(b.desde, b.hasta) && tstzrange(t, t + dur))
         and not exists (select 1 from ag_citas c where c.prof_id = p_prof and c.estado in ('pendiente','confirmada') and tstzrange(c.inicio, c.fin) && tstzrange(t, t + dur))
      then return next t; end if;
      t := t + make_interval(mins => n.paso_min);
    end loop;
  end loop;
end $$;
