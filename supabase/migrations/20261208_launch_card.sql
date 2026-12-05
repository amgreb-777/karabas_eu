-- Картка запуску: статистика групи оголошень з Meta (підсумок і по днях) та реклама конкурентів
-- з бібліотеки реклами Meta. Пишуть лише edge-функції (service role), читають усі учасники.

create table public.launch_stats (
  launch_id bigint primary key references public.launches(id) on delete cascade,
  adset_id text,
  adset_name text,
  adset_status text,
  adset_start timestamptz,
  adset_end timestamptz,
  spend numeric(12, 2),
  impressions bigint,
  reach bigint,
  link_clicks bigint,
  purchases bigint,
  error text,
  synced_at timestamptz not null default now()
);

create table public.launch_daily_stats (
  launch_id bigint not null references public.launches(id) on delete cascade,
  day date not null,
  spend numeric(12, 2) not null default 0,
  impressions bigint not null default 0,
  reach bigint not null default 0,
  link_clicks bigint not null default 0,
  purchases bigint not null default 0,
  primary key (launch_id, day)
);

create table public.competitor_searches (
  launch_id bigint primary key references public.launches(id) on delete cascade,
  query text not null,
  found integer not null default 0,
  matched integer not null default 0,
  error text,
  searched_at timestamptz not null default now()
);

create table public.competitor_ads (
  launch_id bigint not null references public.launches(id) on delete cascade,
  ad_id text not null,
  page_id text,
  page_name text,
  title text,
  body text,
  start_time timestamptz,
  stop_time timestamptz,
  snapshot_url text,
  platforms text[],
  date_match boolean not null default false,
  city_match boolean not null default false,
  primary key (launch_id, ad_id)
);
create index competitor_ads_launch_idx on public.competitor_ads (launch_id, start_time);

alter table public.launch_stats enable row level security;
alter table public.launch_daily_stats enable row level security;
alter table public.competitor_searches enable row level security;
alter table public.competitor_ads enable row level security;

create policy "members read launch stats" on public.launch_stats for select to authenticated using ((select private.is_member()));
create policy "members read daily stats" on public.launch_daily_stats for select to authenticated using ((select private.is_member()));
create policy "members read competitor searches" on public.competitor_searches for select to authenticated using ((select private.is_member()));
create policy "members read competitor ads" on public.competitor_ads for select to authenticated using ((select private.is_member()));

revoke insert, update, delete, truncate on public.launch_stats, public.launch_daily_stats, public.competitor_searches, public.competitor_ads from anon, authenticated;
