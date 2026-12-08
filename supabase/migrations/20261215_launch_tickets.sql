-- Фактичний продаж квитків по події зі звіту продажів Karabas («Разом, шт»). Заповнює edge-функція sync-sales.
alter table public.launches
  add column if not exists tickets_sold integer,
  add column if not exists tickets_detail jsonb,
  add column if not exists tickets_synced_at timestamptz;

comment on column public.launches.tickets_sold is 'Продаж білетів факт: «Разом, шт» зі звіту продажів Karabas (продано + у реалізації), сума по сеансах події';
comment on column public.launches.tickets_detail is 'Рядки звіту продажів, прив’язані до запуску: сеанси, продано, у реалізації, суми, спосіб зіставлення';
comment on column public.launches.tickets_synced_at is 'Коли продажі востаннє оновлено зі звіту';

-- Службові налаштування (посилання на звіт продажів тощо). Лише для edge-функцій (service role): RLS без політик.
create table if not exists public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
comment on table public.app_settings is 'Службові налаштування для edge-функцій; клієнтам недоступні';
-- Значення sales_report_url додається окремо (не в міграції): посилання дає доступ до звіту продажів.
