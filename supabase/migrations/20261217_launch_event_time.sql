-- Час події: «19:00» або кілька сеансів «15:30, 18:00».
-- Джерело: sheet — графа «Час події» таблиці teatr.org; site — сторінка події на karabas.com; sales — сеанси у звіті продажів.
alter table public.launches
  add column if not exists event_time text,
  add column if not exists event_time_source text check (event_time_source in ('sheet', 'site', 'sales', 'manual'));
