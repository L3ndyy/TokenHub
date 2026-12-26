-- Telegram retries an update when the webhook answer is slow. Acting on the same update
-- twice would create two payments or extend a subscription twice, so every update_id is
-- claimed once before any work happens.
create table if not exists processed_updates (
  update_id bigint primary key,
  received_at timestamptz not null default now()
);

create index if not exists processed_updates_received_idx on processed_updates (received_at);