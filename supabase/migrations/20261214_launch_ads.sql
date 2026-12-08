-- Подробиці групи оголошень запуску з Meta: налаштування групи і кожне оголошення (статус, тексти, посилання, крео, статистика).
-- Пише лише edge-функція adset-ads (service role), читають усі учасники.
create table public.launch_ads (
  launch_id bigint primary key references public.launches(id) on delete cascade,
  adset_id text,
  adset jsonb,
  ads jsonb not null default '[]'::jsonb,
  error text,
  synced_at timestamptz not null default now()
);

alter table public.launch_ads enable row level security;
create policy "members read launch ads" on public.launch_ads for select to authenticated using ((select private.is_member()));
revoke insert, update, delete, truncate on public.launch_ads from anon, authenticated;
