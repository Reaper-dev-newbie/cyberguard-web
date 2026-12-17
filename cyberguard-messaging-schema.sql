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
