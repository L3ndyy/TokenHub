-- Telegram clients: a Telegram chat can own an access key, and an order remembers
-- who placed it so the bot can send the key or the renewal straight back.
alter table access_keys add column if not exists telegram_id bigint;
alter table payments add column if not exists telegram_id bigint;
alter table payments add column if not exists telegram_username text default ''::text;

create index if not exists access_keys_telegram_idx
  on access_keys (telegram_id) where telegram_id is not null;

create index if not exists payments_telegram_idx
  on payments (telegram_id) where telegram_id is not null;

create index if not exists payments_paid_at_idx
  on payments (paid_at) where paid_at is not null;
