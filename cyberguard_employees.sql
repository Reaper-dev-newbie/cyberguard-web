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
