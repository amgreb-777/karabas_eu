-- Щоденні знімки продажу квитків по подіях (звіт продажів Karabas).
-- Один рядок на запуск і день (київський час): останнє оновлення за день перезаписує попереднє.
-- Продано за день = знімок дня − попередній знімок. Пише лише edge-функція sync-sales (service role).
create table if not exists public.launch_ticket_snapshots (
  launch_id bigint not null references public.launches(id) on delete cascade,
  day date not null,
  tickets_sold integer not null,
  sold integer not null default 0,
  reserved integer not null default 0,
  sum numeric(12, 2) not null default 0,
  source text not null check (source in ('cron', 'manual', 'launch')),
  taken_at timestamptz not null default now(),
  primary key (launch_id, day)
);
comment on table public.launch_ticket_snapshots is 'Продаж квитків по днях: знімок «Разом, шт» зі звіту продажів на кожен день (cron о 9:00 за Києвом, ручне оновлення)';
comment on column public.launch_ticket_snapshots.source is 'cron — щоденне оновлення о 9:00; manual — кнопка «Оновити продажі» над таблицею; launch — кнопка в картці події';

alter table public.launch_ticket_snapshots enable row level security;
revoke all on public.launch_ticket_snapshots from anon;
create policy "members read ticket snapshots" on public.launch_ticket_snapshots
  for select to authenticated using ((select private.is_member()));

-- Щоденне оновлення продажів о 9:00 за Києвом. Cron працює в UTC, а Київ — UTC+2 взимку і UTC+3 влітку,
-- тому задача стартує о 06:00 і 07:00 UTC, а функція сама пропускає запуск, якщо в Києві не 9-та година.
-- Токен виклику й anon-ключ лежать у public.app_settings (cron_token, anon_key) і додаються окремо, не в міграції.
create extension if not exists pg_net;
create extension if not exists pg_cron;

select cron.unschedule(jobid) from cron.job where jobname = 'sales-daily-9am-kyiv';
select cron.schedule(
  'sales-daily-9am-kyiv',
  '0 6,7 * * *',
  $cron$
  select net.http_post(
    url := 'https://yqiidftuekqjidscbfli.supabase.co/functions/v1/sync-sales',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select value from public.app_settings where key = 'anon_key'),
      'x-cron-token', (select value from public.app_settings where key = 'cron_token')
    ),
    body := '{"cron": true}'::jsonb,
    timeout_milliseconds := 170000
  );
  $cron$
);
