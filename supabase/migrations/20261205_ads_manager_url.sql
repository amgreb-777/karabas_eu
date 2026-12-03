-- Посилання на групу оголошень в Ads Manager (колонка AC листа 2026).
-- Для рядків без посилання застосунок формує його з adset_id.
alter table public.launches add column if not exists ads_manager_url text;
