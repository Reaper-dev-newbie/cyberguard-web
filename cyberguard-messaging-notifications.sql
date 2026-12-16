-- ============================================================
-- CYBERGUARD TWO-WAY MESSAGING + NOTIFICATION ALERTS
-- Run ONLY in the Cybersecurity System Supabase project.
-- Existing columns verified from the supplied schema:
-- conversations(id,business_id,customer_user_id,created_at,updated_at)
-- messages(id,business_id,sender_id,recipient_id,message,is_read,created_at)
-- notifications(id,business_id,user_id,title,body,is_read,created_at)
-- profiles(id,business_id,full_name,role,is_active)
-- ============================================================

create extension if not exists pgcrypto;

-- Ensure one conversation per business owner/business.
create unique index if not exists cg_conversations_business_customer_uidx
  on public.conversations (business_id, customer_user_id);

create index if not exists cg_messages_business_created_idx
  on public.messages (business_id, created_at desc);
create index if not exists cg_messages_recipient_unread_idx
  on public.messages (recipient_id, is_read, created_at desc);
create index if not exists cg_notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;

-- Remove only the known messaging policies so this script is repeatable.
drop policy if exists cg_conversations_insert on public.conversations;
drop policy if exists cg_conversations_select on public.conversations;
drop policy if exists cg_messages_insert on public.messages;
drop policy if exists cg_messages_select on public.messages;
drop policy if exists cg_messages_update_read on public.messages;

create policy cg_conversations_select
on public.conversations
for select to authenticated
using (
  public.is_super_admin()
  or (
    customer_user_id = (select auth.uid())
    and exists (
      select 1
      from public.profiles as customer_profile
      where customer_profile.id = (select auth.uid())
        and customer_profile.business_id = conversations.business_id
        and customer_profile.role = 'business_owner'
        and customer_profile.is_active = true
    )
  )
);

create policy cg_conversations_insert
on public.conversations
for insert to authenticated
with check (
  public.is_super_admin()
  or (
    customer_user_id = (select auth.uid())
    and exists (
      select 1
      from public.profiles as customer_profile
      where customer_profile.id = (select auth.uid())
        and customer_profile.business_id = conversations.business_id
        and customer_profile.role = 'business_owner'
        and customer_profile.is_active = true
    )
  )
);

create policy cg_messages_select
on public.messages
for select to authenticated
using (
  public.is_super_admin()
  or sender_id = (select auth.uid())
  or recipient_id = (select auth.uid())
);

create policy cg_messages_insert
on public.messages
for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and exists (
    select 1
    from public.profiles as sender_profile
    where sender_profile.id = (select auth.uid())
      and sender_profile.is_active = true
      and (
        (
          sender_profile.role = 'business_owner'
          and sender_profile.business_id = messages.business_id
          and exists (
            select 1 from public.profiles as admin_profile
            where admin_profile.id = messages.recipient_id
              and admin_profile.role = 'super_admin'
              and admin_profile.is_active = true
          )
        )
        or
        (
          sender_profile.role = 'super_admin'
          and exists (
            select 1 from public.profiles as customer_profile
            where customer_profile.id = messages.recipient_id
              and customer_profile.business_id = messages.business_id
              and customer_profile.role = 'business_owner'
              and customer_profile.is_active = true
          )
        )
      )
  )
);

create policy cg_messages_update_read
on public.messages
for update to authenticated
using (recipient_id = (select auth.uid()))
with check (recipient_id = (select auth.uid()));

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

revoke all on function public.cg_notify_message_recipient() from public;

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
