-- Промокоды и тарифы, плюс дневной расход ключей для графиков.
create table if not exists promo_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  discount_pct int not null default 0,
  max_uses int,
  used int not null default 0,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists promo_codes_code_uidx on promo_codes (upper(code));

alter table payments add column if not exists promo_code text;
alter table payments add column if not exists discount_pct int not null default 0;

-- Ежедневный снимок расхода по каждому аккаунту (заполняет cron раз в день).
create table if not exists usage_daily (
  day date not null,
  access_key_id uuid not null,
  requests int not null default 0,
  failures int not null default 0,
  primary key (day, access_key_id)
);