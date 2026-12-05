-- Витрати по рекламних кабінетах Meta за день (для плитки «Зараз у показі» на дашборді).
-- Пише лише edge-функція account-spend (service role), читають усі учасники.
create table public.account_spend (
  account_id text not null,
  day date not null,
  account_name text,
  spend numeric(12, 2) not null default 0,
  currency text,
  synced_at timestamptz not null default now(),
  primary key (account_id, day)
);

alter table public.account_spend enable row level security;
create policy "members read account spend" on public.account_spend for select to authenticated using ((select private.is_member()));
revoke insert, update, delete, truncate on public.account_spend from anon, authenticated;
