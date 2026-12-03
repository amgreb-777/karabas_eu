-- 1) Імпорт листа «Запуски Карабас 2025» (source = 'sheet_2025') та поле «рік таблиці»
alter table public.launches add column year smallint;
update public.launches set year = case source when 'sheet_2025' then 2025 else 2026 end;
create or replace function private.set_launch_year() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.year is null then
    new.year := extract(year from coalesce(new.task_date, new.start_date, current_date))::smallint;
  end if;
  return new;
end $$;
revoke all on function private.set_launch_year() from public, anon;
create trigger launches_set_year before insert on public.launches for each row execute function private.set_launch_year();
alter table public.launches alter column year set not null;
create index launches_year_idx on public.launches(year);

-- 2) Авторизація через тимчасовий пароль: учасників створює власник через Edge Function `admin-users`,
--    тож запрошення за email більше не потрібні. Тригер лише робить першого користувача власником.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.workspace_members) then
    insert into public.workspace_members(user_id, email, role) values (new.id, lower(new.email), 'owner');
  end if;
  return new;
end $$;
drop table public.workspace_invites;
