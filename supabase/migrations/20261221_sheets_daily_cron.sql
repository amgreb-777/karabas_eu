-- Щоденна синхронізація з Google-таблицями о 9:00 за Києвом — першою, щоб нові рядки й змінені бюджети
-- потрапили в оновлення часу подій (9:01), витрат з Meta й продажів (переносяться на 9:02) і графіків (9:05).
-- Cron працює в UTC: задачі стартують о 06:xx і 07:xx UTC, а функції самі пропускають запуск, якщо в Києві не 9-та година.
select cron.unschedule(jobid) from cron.job where jobname = 'sheets-daily-9am-kyiv';
select cron.schedule(
  'sheets-daily-9am-kyiv',
  '0 6,7 * * *',
  $cron$
  select net.http_post(
    url := 'https://yqiidftuekqjidscbfli.supabase.co/functions/v1/sync-sheets',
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
select cron.unschedule(jobid) from cron.job where jobname = 'event-times-daily-9am-kyiv';
select cron.schedule(
  'event-times-daily-9am-kyiv',
  '1 6,7 * * *',
  $cron$
  select net.http_post(
    url := 'https://yqiidftuekqjidscbfli.supabase.co/functions/v1/event-times',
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
select cron.alter_job(jobid, schedule := '2 6,7 * * *') from cron.job where jobname in ('meta-daily-9am-kyiv', 'sales-daily-9am-kyiv');
