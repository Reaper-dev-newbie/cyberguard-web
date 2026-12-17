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
