-- Rate limits for public endpoints: one row per bucket with a fixed window. The helper
-- updates it with a single atomic upsert, so parallel requests cannot bypass the count.
create table if not exists rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  count int not null default 0
);

create index if not exists rate_limits_window_idx on rate_limits (window_start);

-- Pending site orders remember the client IP so one visitor cannot stack many orders.
alter table payments add column if not exists client_ip text;

create index if not exists payments_site_pending_idx
  on payments (client_ip, created_at) where status = 'pending';
