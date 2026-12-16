-- CyberGuard additive integration patch
-- Run this separately in Supabase SQL Editor AFTER confirming the existing schema is present.
-- It does NOT drop, reset, or recreate existing business data, tables, or RPC functions.

-- 1) Allow authenticated Super Admins to READ cross-business cybersecurity records.
-- Existing tenant policies remain in place; permissive policies are OR-combined by PostgreSQL.
drop policy if exists cg_super_admin_read_assets on public.assets;
create policy cg_super_admin_read_assets on public.assets for select to authenticated using (public.is_super_admin());

drop policy if exists cg_super_admin_read_risks on public.risks;
create policy cg_super_admin_read_risks on public.risks for select to authenticated using (public.is_super_admin());

drop policy if exists cg_super_admin_read_risk_history on public.risk_history;
create policy cg_super_admin_read_risk_history on public.risk_history for select to authenticated using (public.is_super_admin());

drop policy if exists cg_super_admin_read_controls on public.security_controls;
create policy cg_super_admin_read_controls on public.security_controls for select to authenticated using (public.is_super_admin());

drop policy if exists cg_super_admin_read_incidents on public.incidents;
create policy cg_super_admin_read_incidents on public.incidents for select to authenticated using (public.is_super_admin());

drop policy if exists cg_super_admin_read_incident_actions on public.incident_actions;
create policy cg_super_admin_read_incident_actions on public.incident_actions for select to authenticated using (public.is_super_admin());

drop policy if exists cg_super_admin_read_activity_logs on public.activity_logs;
create policy cg_super_admin_read_activity_logs on public.activity_logs for select to authenticated using (public.is_super_admin());

-- 2) Create a pending business + business_owner profile when a new user registers
-- through the CyberGuard business registration form. The role is fixed server-side;
-- browser metadata cannot choose or elevate the user's role.
create or replace function public.cg_handle_business_signup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  new_business_id uuid;
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  owner_name text;
  business_name text;
begin
  if coalesce(meta ->> 'cg_registration_type', '') <> 'business' then
    return new;
  end if;

  if exists (select 1 from public.profiles where id = new.id) then
    return new;
  end if;

  owner_name := nullif(trim(meta ->> 'full_name'), '');
  business_name := nullif(trim(meta ->> 'business_name'), '');
  if owner_name is null or business_name is null then
    raise exception 'CyberGuard registration requires owner name and business name';
  end if;

  insert into public.businesses(name, business_type, address, email, contact_number, status)
  values (
    business_name,
    nullif(trim(meta ->> 'business_type'), ''),
    nullif(trim(meta ->> 'business_address'), ''),
    new.email,
    nullif(trim(meta ->> 'business_contact'), ''),
    'pending'
  ) returning id into new_business_id;

  insert into public.profiles(id, business_id, full_name, role, is_active)
  values (new.id, new_business_id, owner_name, 'business_owner', true)
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists cg_auth_business_signup on auth.users;
create trigger cg_auth_business_signup
after insert on auth.users
for each row execute function public.cg_handle_business_signup();

-- NOTE: Create the first Super Admin profile manually after creating that Auth user:
-- insert into public.profiles(id, full_name, role, business_id)
-- values ('AUTH_USER_UUID', 'Platform Admin', 'super_admin', null);
