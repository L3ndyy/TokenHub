-- Additional (second) key attached to an account: the assignment itself carries the paid
-- expiry, so it can be renewed without touching the main access key's valid_until.
alter table key_assignments add column if not exists expires_at timestamptz;

-- Marks a payment that buys or renews the additional key instead of access/renewal.
alter table payments add column if not exists extra_key boolean not null default false;

create index if not exists key_assignments_expires_idx
  on key_assignments (expires_at) where expires_at is not null;
