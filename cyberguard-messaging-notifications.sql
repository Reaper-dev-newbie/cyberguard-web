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
