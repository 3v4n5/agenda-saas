-- ============================================================================
--  AVISOS POR CORREO (fase 2) — se ejecuta después de vigencia.sql
--  Cada día a las 9:00 am (Colombia) revisa los vencimientos y envía por Resend:
--    · 7 días antes   · 2 días antes   · el día que vence   · 3 días después (página en pausa)
--  Cada aviso sale una sola vez por ciclo. Al renovar (saas_activar) el ciclo cambia y se reinicia.
--  No envía nada hasta que guardes tu clave de Resend (ver README / paso a paso).
--  Para guardar la clave (la escribes TÚ en el SQL Editor, nunca en el chat):
--      select vault.create_secret('re_xxxxxxxx', 'resend_key');
-- ============================================================================

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.saas_avisos (
  user_id uuid not null, producto text not null, tipo text not null, ciclo date not null,
  enviado timestamptz not null default now(),
  primary key (user_id, producto, tipo, ciclo));
alter table public.saas_avisos enable row level security;

create or replace function public.saas_html(p_txt text) returns text
language sql immutable as $$ select replace(replace(replace(coalesce(p_txt, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;') $$;

create or replace function public.saas_enviar_avisos() returns int
language plpgsql security definer set search_path = public, extensions, vault as $$
declare
  k text; rem text; cop text; wa text; precio text;
  r record; d int; t text; asunto text; msg text; cuerpo text; enlace text; prod text; n int := 0; filas int; para text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'resend_key' limit 1;
  if k is null or k = '' then return 0; end if;
  select valor into rem from saas_ajustes where clave = 'remitente';
  select valor into cop from saas_ajustes where clave = 'copia';
  select valor into wa from saas_ajustes where clave = 'contacto_wa';
  select valor into precio from saas_ajustes where clave = 'precio';

  for r in
    select n1.user_id, 'catálogo de vehículos'::text as prod, 'catalogo'::text as p, n1.nombre, n1.activo_hasta, n1.plan from negocios n1
    union all
    select n2.user_id, 'agenda de citas', 'agenda', n2.nombre, n2.activo_hasta, n2.plan from ag_negocios n2
  loop
    continue when r.plan = 'pausado';
    d := ceil(extract(epoch from (r.activo_hasta - now())) / 86400)::int;
    t := case d when 7 then 'd7' when 2 then 'd2' when 0 then 'd0' when -3 then 'pausa' else null end;
    continue when t is null;

    select u.email into para from auth.users u where u.id = r.user_id;
    continue when para is null;
    insert into saas_avisos (user_id, producto, tipo, ciclo) values (r.user_id, r.p, t, r.activo_hasta::date) on conflict do nothing;
    get diagnostics filas = row_count;
    continue when filas = 0;

    enlace := 'https://wa.me/' || coalesce(nullif(wa, ''), '573236803369') || '?text=' ||
              replace('Hola, quiero renovar mi ' || r.prod || ' (' || coalesce(r.nombre, '') || ')', ' ', '%20');
    if t = 'd7' then
      asunto := 'Tu ' || r.prod || ' vence en 7 días';
      msg := 'Tu ' || r.prod || ' <b>' || saas_html(r.nombre) || '</b> vence en 7 días (' || to_char(r.activo_hasta at time zone 'America/Bogota', 'DD/MM/YYYY') || '). Para que siga funcionando sin interrupciones, renueva tu membresía.';
    elsif t = 'd2' then
      asunto := 'Quedan 2 días de tu ' || r.prod;
      msg := 'En 2 días vence tu ' || r.prod || ' <b>' || saas_html(r.nombre) || '</b>. Al vencer, tu página pública se pausa y tus clientes dejan de verla. Renueva hoy y no se interrumpe.';
    elsif t = 'd0' then
      asunto := 'Tu ' || r.prod || ' venció hoy';
      msg := 'Tu ' || r.prod || ' <b>' || saas_html(r.nombre) || '</b> venció. Tienes 3 días de gracia: pasado ese plazo la página pública se pausa. Tu información está segura y vuelve a aparecer apenas renueves.';
    else
      asunto := 'Tu ' || r.prod || ' está en pausa';
      msg := 'Tu página <b>' || saas_html(r.nombre) || '</b> está en pausa por vencimiento. No perdiste nada: tus datos están guardados y todo se reactiva apenas renueves.';
    end if;
    cuerpo := '<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111;line-height:1.55">'
      || '<h2 style="margin:0 0 12px">' || saas_html(asunto) || '</h2><p>' || msg || '</p>'
      || case when coalesce(precio, '') <> '' then '<p>Valor de la membresía: <b>' || saas_html(precio) || '</b></p>' else '' end
      || '<p><a href="' || enlace || '" style="display:inline-block;background:#1fa855;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">Renovar por WhatsApp</a></p>'
      || '<p style="color:#666;font-size:13px">Cuando tu pago se confirme, el servicio se reactiva el mismo día.</p></div>';

    perform net.http_post(
      url := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json'),
      body := jsonb_build_object('from', coalesce(nullif(rem, ''), 'Devans <avisos@devans.online>'), 'to', jsonb_build_array(para), 'subject', asunto, 'html', cuerpo)
              || case when coalesce(cop, '') <> '' then jsonb_build_object('bcc', jsonb_build_array(cop)) else '{}'::jsonb end);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.saas_enviar_avisos() from public, anon, authenticated;

-- Todos los días a las 14:00 UTC = 9:00 am en Colombia
select cron.schedule('saas-avisos', '0 14 * * *', $$select public.saas_enviar_avisos()$$);
