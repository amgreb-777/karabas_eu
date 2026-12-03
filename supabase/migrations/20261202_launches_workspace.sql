-- Схема робочого простору «Запуски Карабас» (застосовано до Supabase-проєкту karabas_ukr)

create schema if not exists private;

-- Учасники та запрошення
create table public.workspace_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'editor' check (role in ('owner','editor','viewer')),
  created_at timestamptz not null default now()
);
create table public.workspace_invites (
  email text primary key,
  role text not null default 'editor' check (role in ('owner','editor','viewer')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create function private.is_member() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members m where m.user_id = (select auth.uid())); $$;
create function private.can_edit() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members m where m.user_id = (select auth.uid()) and m.role in ('owner','editor')); $$;
create function private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members m where m.user_id = (select auth.uid()) and m.role = 'owner'); $$;

-- Перший зареєстрований користувач стає власником, решта — лише за запрошенням
create function private.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
declare inv record;
begin
  if not exists (select 1 from public.workspace_members) then
    insert into public.workspace_members(user_id, email, role) values (new.id, lower(new.email), 'owner');
  else
    select * into inv from public.workspace_invites where email = lower(new.email);
    if found then
      insert into public.workspace_members(user_id, email, role) values (new.id, lower(new.email), inv.role);
      delete from public.workspace_invites where email = lower(new.email);
    end if;
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();

-- Запуски
create sequence public.launches_row_no_seq;
create table public.launches (
  id bigint generated always as identity primary key,
  row_no integer not null default nextval('public.launches_row_no_seq'), -- №
  campaign_type text,            -- Тип РК
  task_date date,                -- Задача на запуск
  start_date date,               -- Старт РК
  event_date date,               -- Дата події
  event_name text,               -- Назва події
  city text,                     -- Місто
  event_url text,                -- URL
  adset_id text,                 -- ID групи (ad set)
  status text not null default 'в показе', -- статус: 'в показе' | 'стоп'
  daily_budget numeric(12,2),    -- добовий бюджет, $
  total_budget numeric(12,2),    -- загальний бюджет, $
  budget_note text,              -- нечислові уточнення бюджету
  note text,                     -- примітка
  creative_link text,            -- посилання на крео
  is_launched boolean not null default false, -- Запуск
  is_reported boolean not null default false, -- Звіт
  brief text,                    -- Завдання на запуск
  ad_text text,                  -- Текст
  headline text,                 -- Заголовок
  meta_status text,              -- Статус групи (ad set) у кабінеті META
  meta_ad_link text,             -- Посилання в оголошенні (Meta)
  first_impression_date date,    -- Перший день з показами
  last_impression_date date,     -- Останній день з показами
  spent_usd numeric(12,2),       -- Витрачено, $
  meta_comment text,             -- Примітка (Meta)
  source text not null default 'app',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null
);
alter sequence public.launches_row_no_seq owned by public.launches.row_no;
create index launches_event_date_idx on public.launches(event_date);
create index launches_status_idx on public.launches(status);
create index launches_city_idx on public.launches(city);
create index launches_type_idx on public.launches(campaign_type);
create index launches_created_by_idx on public.launches(created_by);
create index launches_updated_by_idx on public.launches(updated_by);
create index workspace_invites_invited_by_idx on public.workspace_invites(invited_by);

create function private.touch_launch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
create trigger launches_touch before update on public.launches for each row execute function private.touch_launch();

create function public.my_role() returns text language sql stable security invoker set search_path = '' as $$
  select m.role from public.workspace_members m where m.user_id = (select auth.uid()); $$;

-- Доступи
revoke all on function private.is_member(), private.can_edit(), private.is_owner(), private.handle_new_user(), private.touch_launch() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.is_member(), private.can_edit(), private.is_owner() to authenticated;
revoke execute on function public.my_role() from public, anon;
grant execute on function public.my_role() to authenticated;

alter table public.launches enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;

create policy "members read launches" on public.launches for select to authenticated using ((select private.is_member()));
create policy "editors insert launches" on public.launches for insert to authenticated with check ((select private.can_edit()));
create policy "editors update launches" on public.launches for update to authenticated using ((select private.can_edit())) with check ((select private.can_edit()));
create policy "editors delete launches" on public.launches for delete to authenticated using ((select private.can_edit()));
create policy "members read members" on public.workspace_members for select to authenticated using ((select private.is_member()));
create policy "owner update members" on public.workspace_members for update to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));
create policy "owner delete members" on public.workspace_members for delete to authenticated using ((select private.is_owner()) and user_id <> (select auth.uid()));
create policy "members read invites" on public.workspace_invites for select to authenticated using ((select private.is_member()));
create policy "owner insert invites" on public.workspace_invites for insert to authenticated with check ((select private.is_owner()));
create policy "owner delete invites" on public.workspace_invites for delete to authenticated using ((select private.is_owner()));

alter publication supabase_realtime add table public.launches;
