-- Офіційні курси НБУ для перерахунку сум між валютами (перемикач валюти в застосунку).
-- uah — скільки гривень коштує 1 одиниця валюти на дату (UAH = 1, тому в таблиці не зберігається).
-- Заповнює edge-функція fx-rates: щодня з pg_cron і на вимогу (дозавантаження історії — власник).
create table if not exists public.fx_rates (
  code text not null check (code ~ '^[A-Z]{3}$'),
  day date not null,
  uah numeric not null check (uah > 0),
  fetched_at timestamptz not null default now(),
  primary key (code, day)
);
alter table public.fx_rates enable row level security;
drop policy if exists fx_rates_read on public.fx_rates;
create policy fx_rates_read on public.fx_rates for select to authenticated using ((select private.is_member()));

-- НБУ встановлює курс на наступний день близько 15:30–16:00 за Києвом.
-- Запуски о 06:07, 13:07 і 14:07 UTC: ранковий добирає пропущене, один із денних — свіжий курс на завтра.
select cron.unschedule(jobid) from cron.job where jobname = 'fx-rates-daily';
select cron.schedule(
  'fx-rates-daily',
  '7 6,13,14 * * *',
  $cron$
  select net.http_post(
    url := 'https://yqiidftuekqjidscbfli.supabase.co/functions/v1/fx-rates',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select value from public.app_settings where key = 'anon_key'),
      'x-cron-token', (select value from public.app_settings where key = 'cron_token')
    ),
    body := '{"cron": true}'::jsonb,
    timeout_milliseconds := 120000
  );
  $cron$
);
