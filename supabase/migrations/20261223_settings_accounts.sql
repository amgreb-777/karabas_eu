-- Налаштування робочого простору: рекламні кабінети Meta і посилання на звіти продажів Karabas.
-- Редагує лише власник (сторінка «Налаштування»). Самі значення в репозиторій не потрапляють —
-- їх додають через застосунок, тож ця міграція підходить для будь-якого підрозділу.

-- Рекламні кабінети Meta, з яких беруться витрати, покази й кліки
create table if not exists public.ad_accounts (
  id text primary key check (id ~ '^[0-9]{5,20}$'),       -- ID кабінету без «act_»
  name text not null default '',
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  business_id text check (business_id is null or business_id ~ '^[0-9]{5,20}$'), -- для посилань на Ads Manager
  position int not null default 0,                          -- порядок: «Кабінет 1», «Кабінет 2»…
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ad_accounts enable row level security;
drop policy if exists ad_accounts_read on public.ad_accounts;
create policy ad_accounts_read on public.ad_accounts for select to authenticated using ((select private.is_member()));
drop policy if exists ad_accounts_write on public.ad_accounts;
create policy ad_accounts_write on public.ad_accounts for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

-- Посилання на звіти продажів Karabas (sale.karabas.com/Link.aspx?view=…)
create table if not exists public.sales_report_links (
  id bigint generated always as identity primary key,
  url text not null unique check (url ~ '^https://'),
  label text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
alter table public.sales_report_links enable row level security;
drop policy if exists sales_report_links_owner on public.sales_report_links;
create policy sales_report_links_owner on public.sales_report_links for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

-- Кеш «група оголошень → кабінет»: заповнюють edge-функції через Graph API (?ids=…&fields=account_id)
create table if not exists public.adset_accounts (
  adset_id text primary key,
  account_id text not null,
  resolved_at timestamptz not null default now()
);
alter table public.adset_accounts enable row level security;
drop policy if exists adset_accounts_read on public.adset_accounts;
create policy adset_accounts_read on public.adset_accounts for select to authenticated using ((select private.is_member()));

-- Кабінет запуску — для посилань на Ads Manager і розрізів по кабінетах
alter table public.launches add column if not exists ad_account_id text;

create or replace function private.launch_account() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.adset_id is null then
    new.ad_account_id := null;
  elsif tg_op = 'INSERT' or new.adset_id is distinct from old.adset_id then
    new.ad_account_id := (select a.account_id from public.adset_accounts a where a.adset_id = new.adset_id);
  end if;
  return new;
end $$;
drop trigger if exists launches_account on public.launches;
create trigger launches_account before insert or update of adset_id on public.launches
  for each row execute function private.launch_account();

create or replace function private.adset_account_sync() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.launches set ad_account_id = new.account_id
  where adset_id = new.adset_id and ad_account_id is distinct from new.account_id;
  return null;
end $$;
drop trigger if exists adset_accounts_sync on public.adset_accounts;
create trigger adset_accounts_sync after insert or update on public.adset_accounts
  for each row execute function private.adset_account_sync();

-- Службове поле кабінету не засмічує журнал змін запуску
create or replace function private.log_launch()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  uid uuid := auth.uid();
  ch jsonb;
begin
  if uid is null then return null; end if; -- службові оновлення (імпорт, синхронізація) логуються окремо
  if tg_op = 'INSERT' then
    insert into public.activity_log(user_id, actor_email, action, launch_id, details)
    values (uid, private.actor_email(uid), 'launch.create', new.id, jsonb_build_object('launch', private.launch_snap(new)));
  elsif tg_op = 'DELETE' then
    insert into public.activity_log(user_id, actor_email, action, launch_id, details)
    values (uid, private.actor_email(uid), 'launch.delete', old.id,
            jsonb_build_object('launch', private.launch_snap(old), 'row', to_jsonb(old)));
  else
    select jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)) into ch
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
    where n.value is distinct from o.value
      and n.key not in ('updated_at', 'updated_by', 'created_at', 'created_by', 'spent_synced_at', 'year', 'ad_account_id');
    if ch is null then return null; end if;
    insert into public.activity_log(user_id, actor_email, action, launch_id, details)
    values (uid, private.actor_email(uid), 'launch.update', new.id, jsonb_build_object('launch', private.launch_snap(new), 'changes', ch));
  end if;
  return null;
end $function$;
