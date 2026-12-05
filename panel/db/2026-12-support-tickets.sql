-- Тикеты поддержки: история переписок вместо одного config-ключа.
create table if not exists support_tickets (
  id bigint generated always as identity primary key,
  user_chat_id bigint not null,
  user_name text not null default '',
  status text not null default 'open',      -- open | answered | resolved
  subject text not null default '',
  last_message_at timestamptz not null default now(),
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists support_tickets_status_idx on support_tickets (status, last_message_at desc);