-- Client reminders: 0 = none, 1 = "three days left" was sent, 2 = "expired" was sent.
-- A renewal resets it, so the client is reminded once per period, not once per day.
alter table access_keys add column if not exists reminder_stage int not null default 0;