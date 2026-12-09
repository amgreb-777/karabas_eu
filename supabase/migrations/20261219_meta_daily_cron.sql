-- Щоденне оновлення даних з Meta Ads (витрати, статус групи, дні з показами) о 9:00 за Києвом.
-- Як і для продажів: cron працює в UTC, тому задача стартує о 06:00 і 07:00 UTC, а функція refresh-spend
-- сама пропускає запуск, якщо в Києві не 9-та година. Токен виклику й anon-ключ — у public.app_settings.
select cron.unschedule(jobid) from cron.job where jobname = 'meta-daily-9am-kyiv';
select cron.schedule(
  'meta-daily-9am-kyiv',
  '0 6,7 * * *',
  $cron$
  select net.http_post(
    url := 'https://yqiidftuekqjidscbfli.supabase.co/functions/v1/refresh-spend',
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
