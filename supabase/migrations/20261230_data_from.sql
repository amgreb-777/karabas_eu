-- Дані робочого простору показуються лише з дати workspace_config.data_from (напр. "2026-01-01").
-- Старіші запуски, витрати й статистика лишаються в базі, але їх не бачить ніхто з користувачів:
-- правила доступу (RLS) відсікають їх для всіх ролей, включно з власником. Без ключа — обмеження немає.

create or replace function private.data_from()
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select (value #>> '{}')::date from public.workspace_config where key = 'data_from'),
    '-infinity'::date
  )
$$;

-- Рік запуску — як на сайті: за датою старту РК, а поки її немає — рік рядка.
create or replace function private.launch_visible(p_launch_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.launches l
    where l.id = p_launch_id
      and coalesce(l.start_date, make_date(l.year::int, 1, 1), 'infinity'::date) >= private.data_from()
  )
$$;

revoke all on function private.data_from() from public;
revoke all on function private.launch_visible(bigint) from public;
grant execute on function private.data_from() to authenticated;
grant execute on function private.launch_visible(bigint) to authenticated;

drop policy if exists "members read launches" on public.launches;
create policy "members read launches" on public.launches for select to authenticated
  using ((select private.is_member())
         and coalesce(start_date, make_date(year::int, 1, 1), 'infinity'::date) >= (select private.data_from()));

drop policy if exists "members read account spend" on public.account_spend;
create policy "members read account spend" on public.account_spend for select to authenticated
  using ((select private.is_member()) and day >= (select private.data_from()));

drop policy if exists "members read adset spend" on public.adset_spend;
create policy "members read adset spend" on public.adset_spend for select to authenticated
  using ((select private.is_member()) and day >= (select private.data_from()));

drop policy if exists "members read daily stats" on public.launch_daily_stats;
create policy "members read daily stats" on public.launch_daily_stats for select to authenticated
  using ((select private.is_member()) and day >= (select private.data_from()) and private.launch_visible(launch_id));

drop policy if exists "members read launch stats" on public.launch_stats;
create policy "members read launch stats" on public.launch_stats for select to authenticated
  using ((select private.is_member()) and private.launch_visible(launch_id));

drop policy if exists "members read launch ads" on public.launch_ads;
create policy "members read launch ads" on public.launch_ads for select to authenticated
  using ((select private.is_member()) and private.launch_visible(launch_id));

drop policy if exists "members read ticket snapshots" on public.launch_ticket_snapshots;
create policy "members read ticket snapshots" on public.launch_ticket_snapshots for select to authenticated
  using ((select private.is_member()) and private.launch_visible(launch_id));

drop policy if exists "members read reports" on public.launch_reports;
create policy "members read reports" on public.launch_reports for select to authenticated
  using (private.is_member() and private.launch_visible(launch_id));

-- EU: показуємо лише з 2026 року.
insert into public.workspace_config (key, value, updated_at)
values ('data_from', '"2026-01-01"'::jsonb, now())
on conflict (key) do update set value = excluded.value, updated_at = now();
