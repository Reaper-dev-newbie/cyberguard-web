-- =====================================================================
-- CYBERGUARD - COMPLETE FRESH-PROJECT SUPABASE SETUP
-- =====================================================================
-- Paste this ENTIRE file once into Supabase Dashboard -> SQL Editor -> New query,
-- then click Run. It creates everything the CyberGuard web app needs:
--   * core tables, RLS policies, helper functions, seed subscription plans
--   * Super Admin read access + business/employee signup triggers
--   * approval-based access, employee limit, activity logs, starter training
--   * employee invites + create_employee_invite RPC
--   * messaging tables/policies + cg_get_active_super_admin RPC
--   * notification trigger + realtime publication for messages/notifications
--
-- Use this on an EMPTY Supabase project. Do not re-run it after data exists:
-- the core schema uses CREATE TYPE/TABLE/CREATE POLICY without IF NOT EXISTS.
-- Everything is wrapped in one transaction, so a failure rolls back all changes.
-- For an existing database, run the individual files in the same order instead.
-- =====================================================================

begin;

-- =====================================================================
-- PART 1/6 - CORE SCHEMA, RLS, RPCs, SEED PLANS  [cyberguard_supabase.sql]
-- =====================================================================
-- =====================================================================
-- CyberGuard - Supabase migration (paste in SQL Editor, run once)
-- Tenant isolation = Postgres RLS. Auth = Supabase Auth (MFA enabled in dashboard).
-- Payment/subscription activation = service_role only (Edge Function webhook) or Super Admin.
-- =====================================================================

-- ---------- Enums ----------
create type business_status as enum ('pending','approved','rejected','active','suspended');
create type user_role as enum ('super_admin','business_owner','business_admin','employee');
create type payment_status as enum ('pending','awaiting_verification','paid','failed','rejected','refunded','expired');
create type sub_status as enum ('trial','active','expired','cancelled');
create type task_status as enum ('not_started','in_progress','completed','overdue');
create type incident_severity as enum ('low','medium','high','critical');
create type incident_status as enum ('reported','under_investigation','containment_in_progress','recovery_in_progress','resolved','closed');
create type ticket_status as enum ('open','in_progress','resolved','closed');

-- ---------- Core ----------
create table businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null, business_type text, address text,
  email text not null, contact_number text, logo_path text, registration_info text,
  status business_status not null default 'pending',
  approved_by uuid, approved_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  business_id uuid references businesses(id),           -- null only for super_admin
  full_name text not null,
  role user_role not null default 'employee',
  is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index on profiles(business_id);

create table subscription_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  price_php numeric(10,2) not null,
  duration_days int not null,
  max_employees int not null,
  features jsonb not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Helper functions (security definer, fixed search_path) ----------
create or replace function current_business_id() returns uuid
language sql stable security definer set search_path = public as
$$ select business_id from profiles where id = auth.uid() and is_active $$;

create or replace function current_user_role() returns user_role
language sql stable security definer set search_path = public as
$$ select role from profiles where id = auth.uid() and is_active $$;

create or replace function is_super_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(current_user_role() = 'super_admin', false) $$;

create or replace function is_manager() returns boolean   -- owner or IT officer
language sql stable security definer set search_path = public as
$$ select coalesce(current_user_role() in ('business_owner','business_admin'), false) $$;

-- ---------- Subscription & payments ----------
create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id),
  plan_id uuid not null references subscription_plans(id),
  status sub_status not null,
  starts_at timestamptz not null, expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index on subscriptions(business_id, expires_at);

create or replace function has_active_subscription(b uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (
     select 1 from businesses bz join subscriptions s on s.business_id = bz.id
     where bz.id = b and bz.status in ('approved','active')
       and s.status in ('trial','active') and s.expires_at > now()) $$;

create or replace function plan_feature(b uuid, feature text) returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select (p.features ->> feature)::boolean
     from subscriptions s join subscription_plans p on p.id = s.plan_id
     where s.business_id = b and s.status in ('trial','active') and s.expires_at > now()
     order by s.expires_at desc limit 1), false) $$;

create table payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id),
  plan_id uuid not null references subscription_plans(id),
  method text not null check (method in ('online','bank_transfer','ewallet')),
  amount_php numeric(10,2) not null,
  status payment_status not null default 'pending',
  gateway_reference text unique,                         -- set only by verified webhook
  manual_reference text,
  proof_path text,
  verified_by uuid references profiles(id), verified_at timestamptz,
  created_at timestamptz not null default now()
);
create index on payments(business_id, status);

-- Activate subscription ONLY from a verified payment (called by service_role / super admin).
create or replace function approve_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pay payments; plan subscription_plans; start_at timestamptz;
begin
  if not (is_super_admin() or auth.role() = 'service_role') then
    raise exception 'not authorized'; end if;
  select * into pay from payments where id = p_payment for update;
  if pay.status not in ('awaiting_verification','pending') then
    raise exception 'payment not verifiable (status=%)', pay.status; end if;
  select * into plan from subscription_plans where id = pay.plan_id;
  -- renewal keeps history: new subscription row starts when the old one ends
  select greatest(now(), coalesce(max(expires_at), now())) into start_at
    from subscriptions where business_id = pay.business_id and status in ('active','trial');
  update payments set status='paid', verified_by=auth.uid(), verified_at=now() where id = pay.id;
  insert into subscriptions(business_id, plan_id, status, starts_at, expires_at)
    values (pay.business_id, pay.plan_id, 'active', start_at, start_at + (plan.duration_days||' days')::interval);
  update businesses set status='active', updated_at=now() where id = pay.business_id and status='approved';
  insert into audit_logs(actor_id, business_id, action, entity, entity_id)
    values (auth.uid(), pay.business_id, 'payment.approved', 'payments', pay.id::text);
end $$;

-- ---------- Cybersecurity modules ----------
create table assets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id),
  name text not null, category text not null,
  owner_id uuid references profiles(id),
  importance smallint not null check (importance between 1 and 5),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table risks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id),
  asset_id uuid not null references assets(id) on delete cascade,
  threat text not null,
  likelihood smallint not null check (likelihood between 1 and 5),
  impact smallint not null check (impact between 1 and 5),
  score smallint generated always as (likelihood * impact) stored,
  level text generated always as (case when likelihood*impact >= 17 then 'critical'
        when likelihood*impact >= 10 then 'high' when likelihood*impact >= 5 then 'moderate' else 'low' end) stored,
  recommended_controls text, treatment text,
  responsible_id uuid references profiles(id), target_date date,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table risk_history (
  id bigint generated always as identity primary key,
  business_id uuid not null references businesses(id),
  risk_id uuid not null references risks(id) on delete cascade,
  likelihood smallint, impact smallint, score smallint, changed_by uuid, changed_at timestamptz default now()
);
create table security_controls (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id),
  category text not null,   -- password, mfa, backup, updates, access, device, antivirus, data, employee
  title text not null, description text,
  status task_status not null default 'not_started',
  assigned_to uuid references profiles(id), due_date date, completed_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table incidents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id),
  reported_by uuid not null references profiles(id),
  incident_type text not null, description text not null,
  occurred_at timestamptz not null, asset_id uuid references assets(id),
  severity incident_severity not null default 'medium',
  status incident_status not null default 'reported',
  assigned_to uuid references profiles(id),
  may_involve_personal_data boolean not null default false,
  privacy_review_due timestamptz,   -- reminder only; owner decides if NPC notification applies
  evidence_paths text[] default '{}',
  resolution_notes text, lessons_learned text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table incident_actions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id),
  incident_id uuid not null references incidents(id) on delete cascade,
  phase text not null check (phase in ('report','triage','contain_eradicate','recover','review')),
  note text not null, created_by uuid references profiles(id), created_at timestamptz default now()
);
create table training_modules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references businesses(id),   -- null = platform-wide content
  title text not null, topic text not null, content text not null,
  quiz jsonb not null default '[]', created_at timestamptz default now()
);
create table training_progress (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id),
  user_id uuid not null references profiles(id),
  module_id uuid not null references training_modules(id),
  completed boolean default false, quiz_score int, completed_at timestamptz,
  unique (user_id, module_id)
);
create table notifications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references businesses(id),
  user_id uuid not null references profiles(id),
  title text not null, body text, is_read boolean default false, created_at timestamptz default now()
);
create table support_tickets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id),
  created_by uuid not null references profiles(id),
  subject text not null, status ticket_status not null default 'open',
  assigned_admin uuid references profiles(id), created_at timestamptz default now()
);
create table ticket_replies (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references support_tickets(id) on delete cascade,
  author_id uuid not null references profiles(id),
  message text not null, attachment_path text, created_at timestamptz default now()
);
create table activity_logs (     -- in-app activity only; not network monitoring
  id bigint generated always as identity primary key,
  business_id uuid not null references businesses(id),
  user_id uuid references profiles(id),
  action text not null, entity text, entity_id text, created_at timestamptz default now()
);
create table audit_logs (        -- platform/admin actions; append-only
  id bigint generated always as identity primary key,
  actor_id uuid, business_id uuid, action text not null, entity text, entity_id text,
  details jsonb, created_at timestamptz default now()
);
create index on activity_logs(business_id, created_at);
create index on incidents(business_id, status);
create index on risks(business_id, level);

-- Incident triggers: 72-hour privacy review reminder + risk history
create or replace function incident_privacy_flag() returns trigger language plpgsql as $$
begin
  if new.may_involve_personal_data and new.privacy_review_due is null then
    new.privacy_review_due := now() + interval '72 hours'; end if;
  new.updated_at := now(); return new; end $$;
create trigger trg_incident_privacy before insert or update on incidents
  for each row execute function incident_privacy_flag();

create or replace function log_risk_history() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into risk_history(business_id, risk_id, likelihood, impact, score, changed_by)
  values (new.business_id, new.id, new.likelihood, new.impact, new.score, auth.uid()); return new; end $$;
create trigger trg_risk_history after insert or update of likelihood, impact on risks
  for each row execute function log_risk_history();

-- Block users from escalating their own role / switching tenant
create or replace function protect_profile() returns trigger language plpgsql as $$
begin
  if auth.role() <> 'service_role' and not is_super_admin() then
    if new.role <> old.role or new.business_id is distinct from old.business_id then
      raise exception 'role/business cannot be changed'; end if;
  end if; return new; end $$;
create trigger trg_protect_profile before update on profiles for each row execute function protect_profile();

-- ---------- Registration RPC (call right after supabase.auth.signUp) ----------
create or replace function register_business(p_name text, p_type text, p_address text,
  p_email text, p_contact text, p_owner_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare b uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from profiles where id = auth.uid()) then raise exception 'already registered'; end if;
  insert into businesses(name, business_type, address, email, contact_number)
    values (p_name, p_type, p_address, p_email, p_contact) returning id into b;
  insert into profiles(id, business_id, full_name, role) values (auth.uid(), b, p_owner_name, 'business_owner');
  return b;
end $$;

-- Super Admin approves/rejects/suspends a business
create or replace function set_business_status(p_business uuid, p_status business_status) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_super_admin() then raise exception 'not authorized'; end if;
  update businesses set status = p_status, approved_by = auth.uid(), approved_at = now(), updated_at = now()
    where id = p_business;
  insert into audit_logs(actor_id, business_id, action, entity, entity_id)
    values (auth.uid(), p_business, 'business.'||p_status, 'businesses', p_business::text);
end $$;

-- Owner adds an employee profile after creating the auth user via Edge Function (enforces plan limit)
create or replace function check_employee_limit() returns trigger language plpgsql security definer set search_path=public as $$
declare lim int; cnt int;
begin
  select p.max_employees into lim from subscriptions s join subscription_plans p on p.id=s.plan_id
    where s.business_id=new.business_id and s.status in ('trial','active') and s.expires_at>now()
    order by s.expires_at desc limit 1;
  select count(*) into cnt from profiles where business_id=new.business_id and role<>'business_owner' and is_active;
  if new.role <> 'business_owner' and (lim is null or cnt >= lim) then
    raise exception 'employee limit reached or no active subscription'; end if;
  return new; end $$;
create trigger trg_emp_limit before insert on profiles for each row
  when (new.business_id is not null) execute function check_employee_limit();

-- ---------- RLS ----------
alter table businesses enable row level security;
create policy biz_read on businesses for select using (is_super_admin() or id = current_business_id());
create policy biz_update_owner on businesses for update
  using (id = current_business_id() and current_user_role() = 'business_owner')
  with check (id = current_business_id());
create policy biz_admin_all on businesses for update using (is_super_admin());

alter table profiles enable row level security;
create policy prof_read on profiles for select
  using (id = auth.uid() or is_super_admin() or business_id = current_business_id());
create policy prof_update_self on profiles for update using (id = auth.uid()) with check (id = auth.uid());
create policy prof_update_owner on profiles for update
  using (business_id = current_business_id() and current_user_role() = 'business_owner');

alter table subscription_plans enable row level security;
create policy plans_read on subscription_plans for select using (auth.uid() is not null and is_active or is_super_admin());
create policy plans_admin on subscription_plans for all using (is_super_admin()) with check (is_super_admin());

alter table subscriptions enable row level security;   -- writes: approve_payment() / service_role only
create policy subs_read on subscriptions for select using (is_super_admin() or business_id = current_business_id());

alter table payments enable row level security;
create policy pay_read on payments for select using (is_super_admin() or business_id = current_business_id());
create policy pay_insert on payments for insert with check (
  business_id = current_business_id() and current_user_role() = 'business_owner'
  and status in ('pending','awaiting_verification') and verified_by is null and gateway_reference is null);
create policy pay_reject on payments for update using (is_super_admin()) with check (status in ('rejected','refunded','failed','expired'));

-- Tenant cyber tables: members read; managers write; subscription must be active.
do $$ declare t text; begin
  foreach t in array array['assets','risks','risk_history','security_controls','incidents','incident_actions','activity_logs'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy %I_read on %I for select using (
      business_id = current_business_id() and has_active_subscription(business_id))$p$, t, t);
  end loop;
  foreach t in array array['assets','risks','security_controls'] loop
    execute format($p$create policy %I_write on %I for all using (
      business_id = current_business_id() and is_manager() and has_active_subscription(business_id))
      with check (business_id = current_business_id() and is_manager())$p$, t, t);
  end loop;
end $$;

-- Employees can report incidents and update only those assigned to them; managers manage all
create policy inc_insert on incidents for insert with check (
  business_id = current_business_id() and reported_by = auth.uid() and has_active_subscription(business_id));
create policy inc_manage on incidents for update using (
  business_id = current_business_id() and (is_manager() or assigned_to = auth.uid()));
create policy inc_act_insert on incident_actions for insert with check (
  business_id = current_business_id() and has_active_subscription(business_id));
create policy ctl_employee_update on security_controls for update using (
  business_id = current_business_id() and assigned_to = auth.uid());
create policy act_insert on activity_logs for insert with check (business_id = current_business_id() and user_id = auth.uid());

alter table training_modules enable row level security;
create policy tm_read on training_modules for select using (business_id is null or business_id = current_business_id());
create policy tm_write on training_modules for all using (business_id = current_business_id() and is_manager())
  with check (business_id = current_business_id());
create policy tm_admin on training_modules for all using (is_super_admin() and business_id is null) with check (business_id is null);

alter table training_progress enable row level security;
create policy tp_read on training_progress for select using (
  business_id = current_business_id() and (user_id = auth.uid() or is_manager()));
create policy tp_write on training_progress for insert with check (business_id = current_business_id() and user_id = auth.uid());
create policy tp_update on training_progress for update using (user_id = auth.uid());

alter table notifications enable row level security;
create policy nt_read on notifications for select using (user_id = auth.uid());
create policy nt_update on notifications for update using (user_id = auth.uid());

alter table support_tickets enable row level security;
create policy st_read on support_tickets for select using (is_super_admin() or business_id = current_business_id());
create policy st_insert on support_tickets for insert with check (business_id = current_business_id() and created_by = auth.uid());
create policy st_admin on support_tickets for update using (is_super_admin());
alter table ticket_replies enable row level security;
create policy tr_read on ticket_replies for select using (exists (select 1 from support_tickets t
  where t.id = ticket_id and (is_super_admin() or t.business_id = current_business_id())));
create policy tr_insert on ticket_replies for insert with check (author_id = auth.uid() and exists (
  select 1 from support_tickets t where t.id = ticket_id and (is_super_admin() or t.business_id = current_business_id())));

alter table audit_logs enable row level security;
create policy audit_read on audit_logs for select using (is_super_admin());   -- inserts via definer functions only

-- ---------- Storage (create private buckets: evidence, payment-proofs, logos) ----------
-- Files must be uploaded under  <business_id>/<filename>
create policy "tenant files read" on storage.objects for select using (
  bucket_id in ('evidence','payment-proofs','logos') and
  (is_super_admin() and bucket_id = 'payment-proofs' or (storage.foldername(name))[1] = current_business_id()::text));
create policy "tenant files insert" on storage.objects for insert with check (
  bucket_id in ('evidence','payment-proofs','logos') and (storage.foldername(name))[1] = current_business_id()::text);

-- ---------- API role privileges ----------
-- New Supabase projects only give anon/authenticated/service_role TRUNCATE,
-- REFERENCES, TRIGGER and MAINTAIN on public tables by default, so table and
-- sequence DML must be granted explicitly. RLS still decides which rows each
-- role can read or change.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
grant usage, select, update on all sequences in schema public to anon, authenticated, service_role;

-- Future tables/sequences created by the setup role in public (employee
-- invites, conversations, messages) receive the same API grants.
alter default privileges in schema public
  grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant usage, select, update on sequences to anon, authenticated, service_role;

-- ---------- Seed (SAMPLE values - edit prices/features in Super Admin panel) ----------
insert into subscription_plans(name, price_php, duration_days, max_employees, features) values
 ('Basic',    499, 30,  3, '{"pdf_reports":false,"email_notifications":false,"advanced_monitoring":false,"advanced_analytics":false}'),
 ('Standard', 999, 30, 10, '{"pdf_reports":true,"email_notifications":true,"advanced_monitoring":true,"advanced_analytics":false}'),
 ('Premium', 1999, 30, 30, '{"pdf_reports":true,"email_notifications":true,"advanced_monitoring":true,"advanced_analytics":true,"priority_support":true}');

-- Create the first Super Admin: sign up normally, then run (replace the UUID):
-- insert into profiles(id, full_name, role) values ('<auth-user-uuid>', 'Platform Admin', 'super_admin');

-- =====================================================================
-- PART 2/6 - SUPER ADMIN READ POLICIES + INITIAL SIGNUP TRIGGER  [cyberguard_supabase_additive_patch.sql]
-- =====================================================================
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

-- =====================================================================
-- PART 3/6 - APPROVAL ACCESS, EMPLOYEE LIMITS, ACTIVITY LOGS, STARTER TRAINING  [cyberguard_fix_requirements.sql]
-- =====================================================================
-- Run once in Supabase SQL Editor after the base schema and additive patch.
-- Access now depends on business approval, not subscription.
create or replace function public.has_active_subscription(b uuid) returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from businesses where id=b and status in ('approved','active')) $$;

alter table public.businesses add column if not exists annual_revenue numeric(12,2);
drop function if exists public.register_business(text,text,text,text,text,text);
drop function if exists public.register_business(text,text,text,text,text,text,numeric);
create function public.register_business(p_name text,p_type text,p_address text,p_email text,p_contact text,p_owner_name text,p_annual_revenue numeric default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare b uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_annual_revenue < 0 or p_annual_revenue > 3000000 then raise exception 'invalid annual revenue'; end if;
  select business_id into b from profiles where id=auth.uid();
  if found then
    update businesses set annual_revenue=coalesce(annual_revenue,p_annual_revenue) where id=b; return b;
  end if;
  insert into businesses(name,business_type,address,email,contact_number,annual_revenue)
    values(p_name,p_type,p_address,p_email,p_contact,p_annual_revenue) returning id into b;
  insert into profiles(id,business_id,full_name,role) values(auth.uid(),b,p_owner_name,'business_owner');
  return b;
end $$;

-- FR4: automatic activity log
create or replace function public.cg_log_activity() returns trigger language plpgsql security definer set search_path=public as $$
declare r jsonb := to_jsonb(case when tg_op='DELETE' then old else new end);
begin
  insert into activity_logs(business_id,user_id,action,entity,entity_id)
  values((r->>'business_id')::uuid,(select id from profiles where id=auth.uid()),lower(tg_op),tg_table_name,r->>'id');
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['assets','risks','security_controls','incidents','incident_actions','training_progress'] loop
    execute format('drop trigger if exists cg_log on public.%I',t);
    execute format('create trigger cg_log after insert or update or delete on public.%I for each row execute function public.cg_log_activity()',t);
  end loop;
end $$;

-- FR6: 72 hours counted from when the incident was reported
create or replace function public.incident_privacy_flag() returns trigger language plpgsql as $$
begin
  if new.may_involve_personal_data and new.privacy_review_due is null then
    new.privacy_review_due := coalesce(new.created_at,now()) + interval '72 hours'; end if;
  new.updated_at := now(); return new;
end $$;

-- FR7: starter lessons with quizzes
insert into public.training_modules(title,topic,content,quiz)
select v.t,v.p,v.c,v.q::jsonb from (values
('Spotting phishing','Phishing','Check the sender address. Do not open unexpected links or attachments. Never share a password or OTP. Report suspicious messages.','[{"q":"A message asks for your OTP. What do you do?","options":["Send it","Do not send it and report it"],"answer":1}]'),
('Strong passwords','Passwords','Use a long, different password for every account and turn on multi-factor authentication.','[{"q":"Which is safest?","options":["One password everywhere","A different long password per account"],"answer":1}]'),
('Safe device use','Devices','Lock your screen, install updates, and report a lost device right away.','[{"q":"You lost a work phone. When do you report it?","options":["Immediately","Next week"],"answer":0}]'),
('Reporting incidents','Reporting','Report anything unusual, even if unsure. Say what happened, when, and what was affected.','[{"q":"You are unsure it is an incident. What now?","options":["Ignore it","Report it"],"answer":1}]')
) v(t,p,c,q) where not exists(select 1 from public.training_modules m where m.title=v.t);

-- Employee limit now follows the approval-based access model:
-- approved/active businesses can add employees up to their active plan limit,
-- or the lowest active plan limit when no paid/trial subscription exists yet.
create or replace function public.check_employee_limit() returns trigger
language plpgsql security definer set search_path=public as $$
declare
  lim int;
  cnt int;
begin
  if new.role = 'business_owner' then return new; end if;

  if not exists (
    select 1 from public.businesses b
    where b.id = new.business_id and b.status in ('approved','active')
  ) then
    raise exception 'business must be approved before adding employees';
  end if;

  select p.max_employees into lim
  from public.subscriptions s
  join public.subscription_plans p on p.id = s.plan_id
  where s.business_id = new.business_id
    and s.status in ('trial','active')
    and s.expires_at > now()
  order by s.expires_at desc
  limit 1;

  if lim is null then
    select p.max_employees into lim
    from public.subscription_plans p
    where p.is_active
    order by p.price_php asc
    limit 1;
  end if;

  if lim is null then lim := 3; end if;

  if new.is_active then
    select count(*) into cnt
    from public.profiles
    where business_id = new.business_id
      and role <> 'business_owner'
      and is_active = true;

    if cnt >= lim then
      raise exception 'employee limit reached (maximum %)', lim;
    end if;
  end if;

  return new;
end $$;

-- Only a Super Admin (or service_role) may change business approval fields.
-- Owners may still edit their own business details through the owner policy.
create or replace function public.protect_business_status() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if auth.role() <> 'service_role' and not public.is_super_admin() then
    if new.status is distinct from old.status
       or new.approved_by is distinct from old.approved_by
       or new.approved_at is distinct from old.approved_at then
      raise exception 'business status can only be changed by a super admin';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_protect_business_status on public.businesses;
create trigger trg_protect_business_status
before update on public.businesses
for each row execute function public.protect_business_status();

-- Tighten training module write policies: inserts must also require manager/super admin.
drop policy if exists tm_write on public.training_modules;
create policy tm_write on public.training_modules for all
  using (business_id = current_business_id() and is_manager())
  with check (business_id = current_business_id() and is_manager());

drop policy if exists tm_admin on public.training_modules;
create policy tm_admin on public.training_modules for all
  using (is_super_admin() and business_id is null)
  with check (is_super_admin() and business_id is null);

-- =====================================================================
-- PART 4/6 - EMPLOYEE INVITES + FINAL SIGNUP TRIGGER  [cyberguard_employees.sql]
-- =====================================================================
-- CyberGuard: employee invites. Run once in Supabase SQL Editor AFTER the earlier SQL files.
-- Safe to run again. Does not drop data.

create table if not exists public.employee_invites (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  code_hash text not null unique,        -- only the hash is stored
  code_prefix text not null,
  email text,                            -- optional: locks the invite to one email
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz
);
alter table public.employee_invites enable row level security;
grant select, insert, update, delete on table public.employee_invites to anon, authenticated, service_role;
drop policy if exists employee_invites_read on public.employee_invites;
create policy employee_invites_read on public.employee_invites for select to authenticated
  using (business_id = public.current_business_id() and public.is_manager());

create or replace function public.create_employee_invite(p_email text default null) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare raw text; b uuid := current_business_id();
begin
  if not is_manager() or b is null or not has_active_subscription(b) then raise exception 'not authorized'; end if;
  raw := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into employee_invites(business_id, code_hash, code_prefix, email, created_by)
    values (b, encode(sha256(convert_to(raw, 'utf8')), 'hex'), left(raw, 4),
      nullif(lower(trim(coalesce(p_email, ''))), ''), auth.uid());
  return raw;
end $$;
revoke all on function public.create_employee_invite(text) from public, anon;
grant execute on function public.create_employee_invite(text) to authenticated, service_role;

-- Signup trigger: business owners as before, employees now join with a valid invite code.
create or replace function public.cg_handle_business_signup()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare
  new_business_id uuid;
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  owner_name text;
  business_name text;
  inv employee_invites;
begin
  if exists (select 1 from public.profiles where id = new.id) then return new; end if;

  if coalesce(meta ->> 'cg_registration_type', '') = 'employee' then
    owner_name := nullif(trim(meta ->> 'full_name'), '');
    if owner_name is null then raise exception 'name is required'; end if;
    select * into inv from public.employee_invites
      where code_hash = encode(sha256(convert_to(upper(trim(coalesce(meta ->> 'invite_code', ''))), 'utf8')), 'hex')
        and used_at is null and expires_at > now()
        and (email is null or email = lower(new.email))
      for update;
    if not found then raise exception 'invalid, used, or expired invite code'; end if;
    update public.employee_invites set used_at = now() where id = inv.id;
    insert into public.profiles(id, business_id, full_name, role, is_active)
      values (new.id, inv.business_id, owner_name, 'employee', true);
    return new;
  end if;

  if coalesce(meta ->> 'cg_registration_type', '') <> 'business' then return new; end if;

  owner_name := nullif(trim(meta ->> 'full_name'), '');
  business_name := nullif(trim(meta ->> 'business_name'), '');
  if owner_name is null or business_name is null then
    raise exception 'CyberGuard registration requires owner name and business name';
  end if;

  insert into public.businesses(name, business_type, address, email, contact_number, annual_revenue, status)
  values (
    business_name,
    nullif(trim(meta ->> 'business_type'), ''),
    nullif(trim(meta ->> 'business_address'), ''),
    new.email,
    nullif(trim(meta ->> 'business_contact'), ''),
    case
      when coalesce(meta ->> 'annual_revenue', '') ~ '^[0-9]+(\.[0-9]{1,2})?$'
        then case when (meta ->> 'annual_revenue')::numeric <= 3000000
                  then (meta ->> 'annual_revenue')::numeric else null end
      else null
    end,
    'pending'
  )
  returning id into new_business_id;

  insert into public.profiles(id, business_id, full_name, role, is_active)
  values (new.id, new_business_id, owner_name, 'business_owner', true)
  on conflict (id) do nothing;
  return new;
end $$;

notify pgrst, 'reload schema';

-- =====================================================================
-- PART 5/6 - MESSAGING TABLES, RLS, SUPER ADMIN LOOKUP RPC  [cyberguard-messaging-schema.sql]
-- =====================================================================
-- ============================================================
-- CYBERGUARD TWO-WAY MESSAGING SCHEMA (matches the web app)
-- conversations(id, business_id, customer_user_id, created_at, updated_at)
-- messages(id, business_id, sender_id, recipient_id, message, is_read, created_at)
-- Run after the core/employee/fix SQL files, then run
-- cyberguard-messaging-notifications.sql.
-- For a brand-new project, cyberguard_setup_all.sql includes this.
-- ============================================================

create extension if not exists pgcrypto;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  message text not null check (char_length(btrim(message)) between 1 and 5000),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- One conversation per business owner/business.
create unique index if not exists cg_conversations_business_customer_uidx
  on public.conversations (business_id, customer_user_id);

create index if not exists cg_messages_business_created_idx
  on public.messages (business_id, created_at desc);
create index if not exists cg_messages_recipient_unread_idx
  on public.messages (recipient_id, is_read, created_at desc);

alter table public.conversations enable row level security;
alter table public.messages enable row level security;

grant select, insert, update, delete on table public.conversations to anon, authenticated, service_role;
grant select, insert, update, delete on table public.messages to anon, authenticated, service_role;

-- Security-definer helpers avoid nested profiles RLS blocking an owner from
-- looking up the Super Admin recipient (profiles are otherwise tenant-private).
create or replace function public.cg_is_active_business_owner(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles as p
    where p.id = auth.uid()
      and p.business_id = p_business_id
      and p.role = 'business_owner'
      and p.is_active = true
  );
$$;

revoke all on function public.cg_is_active_business_owner(uuid) from public, anon;
grant execute on function public.cg_is_active_business_owner(uuid) to authenticated, service_role;

create or replace function public.cg_can_send_message(p_business_id uuid, p_recipient_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles as sender_profile
    where sender_profile.id = auth.uid()
      and sender_profile.is_active = true
      and (
        (
          sender_profile.role = 'business_owner'
          and sender_profile.business_id = p_business_id
          and exists (
            select 1
            from public.profiles as admin_profile
            where admin_profile.id = p_recipient_id
              and admin_profile.role = 'super_admin'
              and admin_profile.is_active = true
          )
        )
        or
        (
          sender_profile.role = 'super_admin'
          and exists (
            select 1
            from public.profiles as customer_profile
            where customer_profile.id = p_recipient_id
              and customer_profile.business_id = p_business_id
              and customer_profile.role = 'business_owner'
              and customer_profile.is_active = true
          )
        )
      )
  );
$$;

revoke all on function public.cg_can_send_message(uuid, uuid) from public, anon;
grant execute on function public.cg_can_send_message(uuid, uuid) to authenticated, service_role;

-- Conversations: Super Admin can see all; a Business Owner sees only their own.
drop policy if exists cg_conversations_select on public.conversations;
create policy cg_conversations_select
on public.conversations
for select to authenticated
using (
  public.is_super_admin()
  or (
    customer_user_id = (select auth.uid())
    and public.cg_is_active_business_owner(conversations.business_id)
  )
);

-- Either participant can start the conversation row for their own business.
drop policy if exists cg_conversations_insert on public.conversations;
create policy cg_conversations_insert
on public.conversations
for insert to authenticated
with check (
  public.is_super_admin()
  or (
    customer_user_id = (select auth.uid())
    and public.cg_is_active_business_owner(conversations.business_id)
  )
);

-- Messages: Super Admin can read all; other users read only messages they sent/received.
drop policy if exists cg_messages_select on public.messages;
create policy cg_messages_select
on public.messages
for select to authenticated
using (
  public.is_super_admin()
  or sender_id = (select auth.uid())
  or recipient_id = (select auth.uid())
);

-- Sender must be the logged-in active user, and recipient must be the valid
-- opposite participant: active Business Owner <-> active Super Admin.
drop policy if exists cg_messages_insert on public.messages;
create policy cg_messages_insert
on public.messages
for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and public.cg_can_send_message(messages.business_id, messages.recipient_id)
);

-- Recipients may mark incoming messages as read.
drop policy if exists cg_messages_update_read on public.messages;
create policy cg_messages_update_read
on public.messages
for update to authenticated
using (recipient_id = (select auth.uid()))
with check (recipient_id = (select auth.uid()));

-- Recipients may only toggle is_read; message content/sender/recipient stay immutable.
revoke update on public.messages from anon, authenticated;
grant update (is_read) on public.messages to authenticated;

-- Lets a logged-in Business Owner find the active Super Admin to message.
create or replace function public.cg_get_active_super_admin()
returns table (id uuid, full_name text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.id, p.full_name
  from public.profiles as p
  where p.role = 'super_admin'
    and p.is_active = true
  order by p.created_at asc
  limit 1;
$$;

revoke all on function public.cg_get_active_super_admin() from public, anon;
grant execute on function public.cg_get_active_super_admin() to authenticated, service_role;

notify pgrst, 'reload schema';

-- =====================================================================
-- PART 6/6 - MESSAGE NOTIFICATION TRIGGER + REALTIME  [cyberguard-messaging-notifications.sql]
-- =====================================================================
-- ============================================================
-- CYBERGUARD MESSAGE NOTIFICATIONS + REALTIME
-- Run AFTER cyberguard-messaging-schema.sql (both files are
-- included in cyberguard_setup_all.sql for a fresh project).
-- ============================================================

create extension if not exists pgcrypto;

create index if not exists cg_notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

-- A message automatically creates a separate notification for its recipient.
-- SECURITY DEFINER is limited to this trigger operation; clients cannot call
-- this function directly. Notifications remain readable only by their owner.
create or replace function public.cg_notify_message_recipient()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  sender_name text;
begin
  select coalesce(nullif(p.full_name, ''), 'CyberGuard user')
    into sender_name
  from public.profiles as p
  where p.id = new.sender_id;

  insert into public.notifications (
    business_id,
    user_id,
    title,
    body,
    is_read,
    created_at
  ) values (
    new.business_id,
    new.recipient_id,
    'New message from ' || coalesce(sender_name, 'CyberGuard user'),
    left(new.message, 500),
    false,
    now()
  );

  update public.conversations as c
  set updated_at = now()
  where c.business_id = new.business_id
    and c.customer_user_id in (
      select p.id
      from public.profiles as p
      where p.business_id = new.business_id
        and p.role = 'business_owner'
    );

  return new;
end;
$$;

revoke all on function public.cg_notify_message_recipient() from public, anon, authenticated;

drop trigger if exists cg_messages_notify_recipient on public.messages;
create trigger cg_messages_notify_recipient
after insert on public.messages
for each row execute function public.cg_notify_message_recipient();

-- Enable realtime for the tables used by the live message/notification views
-- when the Supabase realtime publication is available.
do $$
declare
  target_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach target_table in array array['messages', 'notifications', 'conversations'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = target_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', target_table);
      end if;
    end loop;
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;

-- =====================================================================
-- AFTER RUNNING THIS FILE
-- 1. Authentication -> URL Configuration: Site URL = http://localhost:3000;
--    add http://localhost:3000/** (or login.html, register.html, join.html) as redirect URLs.
-- 2. Authentication -> Multi-Factor Auth: TOTP enrollment + verification enabled (usually default).
-- 3. Authentication -> Providers -> Email: turn OFF "Confirm email" for local testing, or keep it on
--    and click the emailed link. Email/password signup must be enabled.
-- 4. Create the first Super Admin:
--    a) Authentication -> Users -> Add user -> Create new user (Auto Confirm), copy the UUID.
--    b) Run once, replacing the UUID:
--       insert into public.profiles (id, full_name, role, business_id, is_active)
--       values ('<AUTH-USER-UUID>', 'Platform Admin', 'super_admin', null, true)
--       on conflict (id) do update set role = 'super_admin', business_id = null,
--         is_active = true, full_name = excluded.full_name;
-- 5. Sign up a business at /frontend/register.html, approve it in the Super Admin portal,
--    then sign in and test dashboard, MFA, employee invite, and Messages.
-- =====================================================================
