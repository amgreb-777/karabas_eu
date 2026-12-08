-- Витрати по групах оголошень Meta за день (розділ «Тижні × тип бюджету» на вкладці «Динаміка»).
-- Пише лише edge-функція adset-spend (service role), читають усі учасники.
create table public.adset_spend (
  day date not null,
  adset_id text not null,
  account_id text not null,
  adset_name text,
  campaign_name text,
  spend numeric(12, 2) not null default 0,
  synced_at timestamptz not null default now(),
  primary key (day, adset_id)
);

alter table public.adset_spend enable row level security;
create policy "members read adset spend" on public.adset_spend for select to authenticated using ((select private.is_member()));
revoke insert, update, delete, truncate on public.adset_spend from anon, authenticated;
