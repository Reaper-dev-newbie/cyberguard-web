-- CYBERGUARD TWO-WAY MESSAGING + NOTIFICATION DELIVERY
-- Run ONLY in the Cybersecurity System Supabase project SQL Editor.
-- Does not create or modify any Basic Business System objects.

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  customer_user_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_business_customer_unique unique (business_id, customer_user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null,
  body text not null check (length(trim(body)) between 1 and 5000),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists conversations_customer_user_idx on public.conversations(customer_user_id);
create index if not exists conversations_business_idx on public.conversations(business_id);
create index if not exists messages_conversation_created_idx on public.messages(conversation_id, created_at);

alter table public.conversations enable row level security;
alter table public.messages enable row level security;

-- Conversations: active owner sees only own; Super Admin sees all.
drop policy if exists cg_conversations_select on public.conversations;
create policy cg_conversations_select on public.conversations for select to authenticated
using (
  public.is_super_admin()
  or exists (
    select 1 from public.profiles as p
    where p.id = auth.uid()
      and p.business_id = conversations.business_id
      and p.id = conversations.customer_user_id
      and p.role = 'business_owner'
      and p.is_active = true
  )
);

drop policy if exists cg_conversations_insert on public.conversations;
create policy cg_conversations_insert on public.conversations for insert to authenticated
with check (
  public.is_super_admin()
  or (
    customer_user_id = auth.uid()
    and exists (
      select 1 from public.profiles as p
      where p.id = auth.uid()
        and p.business_id = conversations.business_id
        and p.role = 'business_owner'
        and p.is_active = true
    )
  )
);

drop policy if exists cg_conversations_update on public.conversations;
create policy cg_conversations_update on public.conversations for update to authenticated
using (public.is_super_admin() or customer_user_id = auth.uid())
with check (public.is_super_admin() or customer_user_id = auth.uid());

-- Messages: participants may read; sender must be the logged-in user.
drop policy if exists cg_messages_select on public.messages;
create policy cg_messages_select on public.messages for select to authenticated
using (
  public.is_super_admin()
  or exists (
    select 1 from public.conversations as c
    join public.profiles as p on p.id = auth.uid()
    where c.id = messages.conversation_id
      and c.business_id = p.business_id
      and c.customer_user_id = p.id
      and p.role = 'business_owner'
      and p.is_active = true
  )
);

drop policy if exists cg_messages_insert on public.messages;
create policy cg_messages_insert on public.messages for insert to authenticated
with check (
  sender_id = auth.uid()
  and (
    public.is_super_admin()
    or exists (
      select 1 from public.conversations as c
      join public.profiles as p on p.id = auth.uid()
      where c.id = messages.conversation_id
        and c.business_id = p.business_id
        and c.customer_user_id = p.id
        and p.role = 'business_owner'
        and p.is_active = true
    )
  )
);

drop policy if exists cg_messages_update_read on public.messages;
create policy cg_messages_update_read on public.messages for update to authenticated
using (
  public.is_super_admin()
  or exists (
    select 1 from public.conversations as c
    where c.id = messages.conversation_id
      and c.customer_user_id = auth.uid()
  )
)
with check (
  public.is_super_admin()
  or exists (
    select 1 from public.conversations as c
    where c.id = messages.conversation_id
      and c.customer_user_id = auth.uid()
  )
);

-- Restrict message updates to read-status only; message content/sender/conversation remain immutable.
revoke update on public.messages from authenticated;
grant update (is_read) on public.messages to authenticated;

-- Keep notifications separate. Delivery trigger creates a notification for the other participant.
-- The trigger runs with a fixed, restricted search_path and is not callable by browser clients.
create or replace function public.cg_notify_message_participant()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_conversation public.conversations%rowtype;
  v_recipient uuid;
  v_title text;
begin
  select c.* into v_conversation
  from public.conversations as c
  where c.id = new.conversation_id;
  if not found then return new; end if;

  if new.sender_id = v_conversation.customer_user_id then
    select p.id into v_recipient
    from public.profiles as p
    where p.role = 'super_admin' and p.is_active = true
    order by p.created_at asc limit 1;
    v_title := 'New message from Business Owner';
  else
    v_recipient := v_conversation.customer_user_id;
    v_title := 'New message from CyberGuard Super Admin';
  end if;

  if v_recipient is not null then
    insert into public.notifications (business_id, user_id, title, body, is_read, created_at)
    values (v_conversation.business_id, v_recipient, v_title, left(new.body, 180), false, now());
  end if;
  return new;
end;
$$;

drop trigger if exists cg_message_notification_trigger on public.messages;
create trigger cg_message_notification_trigger
after insert on public.messages
for each row execute function public.cg_notify_message_participant();

-- Ensure realtime is available for both tables. If already in publication, ignore duplicate_object.
do $$ begin
  alter publication supabase_realtime add table public.conversations;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null; when undefined_object then null; end $$;
