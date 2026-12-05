-- Login attempt throttle for the panel: five failed tries in a quarter of an hour lock the
-- door, so a leaked or guessed password does not get thousands of chances.
create table if not exists login_attempts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  ip text not null default '',
  ok boolean not null default false
);

create index if not exists login_attempts_at_idx on login_attempts (at);