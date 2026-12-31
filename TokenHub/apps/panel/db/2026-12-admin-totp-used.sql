-- One-time TOTP steps for the admin login: a code (or one step in its drift window)
-- cannot be replayed after a successful login.
create table if not exists admin_totp_used (
  step bigint primary key,
  used_at timestamptz not null default now()
);

create index if not exists admin_totp_used_used_at_idx on admin_totp_used (used_at);
