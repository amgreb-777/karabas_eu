-- Щоденне оновлення графіків витрат по днях у картках подій (launch_daily_stats, launch_stats) о 9:05 за Києвом —
-- через 5 хвилин після оновлення витрат, щоб дати показів у запусках уже були свіжі.
-- Cron працює в UTC: задача стартує о 06:05 і 07:05 UTC, а функція launch-stats сама пропускає запуск,
-- якщо в Києві не 9-та година. Токен виклику й anon-ключ — у public.app_settings.
select cron.unschedule(jobid) from cron.job where jobname = 'stats-daily-9am-kyiv';
select cron.schedule(
  'stats-daily-9am-kyiv',
  '5 6,7 * * *',
  $cron$
  select net.http_post(
    url := 'https://yqiidftuekqjidscbfli.supabase.co/functions/v1/launch-stats',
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
