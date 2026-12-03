-- Звіти (скриншоти Ads Manager) до запусків: таблиця метаданих + приватне сховище файлів.

create table if not exists public.launch_reports (
  id            bigint generated always as identity primary key,
  launch_id     bigint references public.launches(id) on delete cascade,
  file_name     text not null,
  storage_path  text not null unique,
  mime_type     text not null default 'image/png',
  size_bytes    integer,
  period_start  date,
  period_end    date,
  ongoing       boolean not null default false,
  spent_usd     numeric(12,2),
  is_mobile     boolean not null default false,
  drive_file_id text unique,
  uploaded_by   uuid default auth.uid(),
  created_at    timestamptz not null default now()
);

create index if not exists launch_reports_launch_idx on public.launch_reports (launch_id, period_end desc);

alter table public.launch_reports enable row level security;

create policy "members read reports"   on public.launch_reports for select to authenticated using (private.is_member());
create policy "editors insert reports" on public.launch_reports for insert to authenticated with check (private.can_edit());
create policy "editors update reports" on public.launch_reports for update to authenticated using (private.can_edit()) with check (private.can_edit());
create policy "editors delete reports" on public.launch_reports for delete to authenticated using (private.can_edit());

grant select, insert, update, delete on public.launch_reports to authenticated;

alter publication supabase_realtime add table public.launch_reports;

-- Приватний бакет: читати можуть лише учасники простору, змінювати — редактори.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reports', 'reports', false, 10485760, array['image/png','image/jpeg','image/webp','application/pdf'])
on conflict (id) do nothing;

create policy "members read report files" on storage.objects for select to authenticated
  using (bucket_id = 'reports' and private.is_member());
create policy "editors upload report files" on storage.objects for insert to authenticated
  with check (bucket_id = 'reports' and private.can_edit());
create policy "editors update report files" on storage.objects for update to authenticated
  using (bucket_id = 'reports' and private.can_edit()) with check (bucket_id = 'reports' and private.can_edit());
create policy "editors delete report files" on storage.objects for delete to authenticated
  using (bucket_id = 'reports' and private.can_edit());
