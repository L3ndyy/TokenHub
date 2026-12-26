-- Каждый бот ведёт свою очередь update_id: у разных ботов номера могут совпадать,
-- поэтому ключ идемпотентности становится (update_id, bot).
alter table processed_updates add column if not exists bot text not null default 'main';
alter table processed_updates drop constraint if exists processed_updates_pkey;
alter table processed_updates add primary key (update_id, bot);