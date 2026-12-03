-- Коли витрати рядка востаннє синхронізовано з Meta Ads (кнопка «Оновити витрати»)
alter table public.launches add column if not exists spent_synced_at timestamptz;
