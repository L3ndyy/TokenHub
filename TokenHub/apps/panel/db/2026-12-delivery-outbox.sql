-- Track whether the client actually received the key/renewal message in Telegram.
-- Payments that are paid but not delivered are retried by the daily cron.
alter table payments add column if not exists delivered_at timestamptz;
alter table payments add column if not exists delivery_attempts integer not null default 0;

-- Existing paid orders were already handled before this column existed.
update payments
   set delivered_at = coalesce(paid_at, created_at, now())
 where status = 'paid'
   and delivered_at is null;
