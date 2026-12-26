-- Platega: automatic payments. A payment row remembers the Platega transaction,
-- its checkout URL and the chosen method so status checks and callbacks stay
-- idempotent and never credit the same order twice.
alter table payments add column if not exists platega_id text;
alter table payments add column if not exists platega_url text;
alter table payments add column if not exists platega_status text;
alter table payments add column if not exists payment_method text;

create unique index if not exists payments_platega_id_idx
  on payments (platega_id) where platega_id is not null;
