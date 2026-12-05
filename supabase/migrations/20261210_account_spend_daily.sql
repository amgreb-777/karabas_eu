-- Покази та кліки за посиланням по днях для графіка «Витрати по днях» на дашборді.
alter table public.account_spend
  add column impressions bigint not null default 0,
  add column link_clicks bigint not null default 0;
