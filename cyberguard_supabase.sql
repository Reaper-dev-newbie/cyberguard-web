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
