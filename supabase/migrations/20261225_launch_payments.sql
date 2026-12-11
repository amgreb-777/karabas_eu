-- Оплата за запуск: ставка (у валюті оплат, напр. €) і статус «не оплачено → рахунок виставлено → оплачено».
-- Увімкнення, ставка за замовчуванням і валюта — у налаштуваннях робочого простору (workspace_config.payments).
-- За замовчуванням вимкнено: у просторі без оплат нічого не змінюється.

alter table public.launches
  add column if not exists pay_rate numeric(12,2) check (pay_rate is null or pay_rate >= 0),       -- null — ставка за замовчуванням
  add column if not exists pay_status text check (pay_status in ('unpaid', 'invoiced', 'paid', 'free')), -- null — «авто»: до оплати, щойно запущено
  add column if not exists pay_invoice text,       -- рахунок: «№12 від 08.10» — об’єднує запуски в один рахунок
  add column if not exists pay_invoiced_at date,   -- коли виставлено рахунок
  add column if not exists pay_paid_at date;       -- коли оплачено

create index if not exists launches_pay_status_idx on public.launches (pay_status) where pay_status is not null;

-- Налаштування робочого простору (без секретів: їх читають усі учасники, змінює лише власник)
create table if not exists public.workspace_config (
  key text primary key check (key ~ '^[a-z_]{2,40}$'),
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.workspace_config enable row level security;
drop policy if exists workspace_config_read on public.workspace_config;
create policy workspace_config_read on public.workspace_config for select to authenticated using ((select private.is_member()));
drop policy if exists workspace_config_write on public.workspace_config;
create policy workspace_config_write on public.workspace_config for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

insert into public.workspace_config (key, value)
values ('payments', '{"enabled": false, "rate": null, "currency": "EUR"}'::jsonb)
on conflict (key) do nothing;
