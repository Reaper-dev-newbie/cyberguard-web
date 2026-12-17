-- =====================================================================
-- CyberGuard - API role grants for EXISTING databases (safe to re-run)
-- =====================================================================
-- New Supabase projects only give anon/authenticated/service_role
-- TRUNCATE/REFERENCES/TRIGGER/MAINTAIN on public tables by default, so
-- PostgREST returns "42501 permission denied for table ..." until the
-- table and sequence privileges below are granted explicitly.
--
-- Fresh projects do NOT need this file: cyberguard_setup_all.sql already
-- contains these grants. Run this once only if you created the CyberGuard
-- schema before the grants were added to the setup SQL.
-- =====================================================================

begin;

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
grant usage, select, update on all sequences in schema public to anon, authenticated, service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant usage, select, update on sequences to anon, authenticated, service_role;

-- Message rows stay immutable except is_read for recipients; service_role keeps full access.
revoke update on table public.messages from anon, authenticated;
grant update (is_read) on table public.messages to authenticated;

-- RPC helpers restricted to signed-in users and the service role.
grant execute on function public.create_employee_invite(text) to authenticated, service_role;
grant execute on function public.cg_is_active_business_owner(uuid) to authenticated, service_role;
grant execute on function public.cg_can_send_message(uuid, uuid) to authenticated, service_role;
grant execute on function public.cg_get_active_super_admin() to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
