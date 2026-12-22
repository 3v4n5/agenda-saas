-- Portada (imagen principal) de la página de reservas. Idempotente.
alter table public.ag_negocios add column if not exists portada text not null default '';
-- Foto de ejemplo para las barberías demo del super admin
update public.ag_negocios set portada = 'https://images.unsplash.com/photo-1792735207211-a96ca7e6ea77?q=80&fm=jpg&fit=crop&auto=format&w=1600&h=700'
where portada = '' and user_id in (select user_id from public.saas_admins);
notify pgrst, 'reload schema';
select slug, portada <> '' as con_portada from public.ag_negocios where user_id in (select user_id from public.saas_admins);
