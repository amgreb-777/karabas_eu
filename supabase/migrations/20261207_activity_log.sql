-- Журнал дій учасників команди. Читає лише власник; записи тільки додаються (змінити чи видалити їх не можна).
-- Зміни даних пишуть тригери (запуски, звіти, ролі), дії без змін у базі (вхід, скачування, експорт) —
-- функція log_activity, адміністративні дії (учасники, оновлення витрат з Meta) — edge-функції.

create table public.activity_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,              -- без FK: історія лишається і після видалення учасника
  actor_email text,
  action text not null,
  launch_id bigint,          -- без FK: запис лишається і після видалення запуску
  details jsonb not null default '{}'::jsonb
);
create index activity_log_at_idx on public.activity_log (at desc);
create index activity_log_user_at_idx on public.activity_log (user_id, at desc);
create index activity_log_launch_idx on public.activity_log (launch_id) where launch_id is not null;

alter table public.activity_log enable row level security;
create policy "owner reads activity" on public.activity_log for select to authenticated using ((select private.is_owner()));
revoke insert, update, delete, truncate on public.activity_log from anon, authenticated;

create function private.actor_email(uid uuid) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select m.email from public.workspace_members m where m.user_id = uid), (select u.email from auth.users u where u.id = uid)); $$;

-- Короткий знімок запуску, щоб запис було зрозуміло і після змін чи видалення
create function private.launch_snap(l public.launches) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('row_no', l.row_no, 'source', l.source, 'event_name', l.event_name, 'city', l.city, 'event_date', l.event_date); $$;

create function private.log_launch() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  ch jsonb;
begin
  if uid is null then return null; end if; -- службові оновлення (імпорт, синхронізація) логуються окремо
  if tg_op = 'INSERT' then
    insert into public.activity_log(user_id, actor_email, action, launch_id, details)
    values (uid, private.actor_email(uid), 'launch.create', new.id, jsonb_build_object('launch', private.launch_snap(new)));
  elsif tg_op = 'DELETE' then
    insert into public.activity_log(user_id, actor_email, action, launch_id, details)
    values (uid, private.actor_email(uid), 'launch.delete', old.id,
            jsonb_build_object('launch', private.launch_snap(old), 'row', to_jsonb(old)));
  else
    select jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)) into ch
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
    where n.value is distinct from o.value
      and n.key not in ('updated_at', 'updated_by', 'created_at', 'created_by', 'spent_synced_at', 'year');
    if ch is null then return null; end if;
    insert into public.activity_log(user_id, actor_email, action, launch_id, details)
    values (uid, private.actor_email(uid), 'launch.update', new.id, jsonb_build_object('launch', private.launch_snap(new), 'changes', ch));
  end if;
  return null;
end $$;
create trigger launches_activity after insert or update or delete on public.launches
  for each row execute function private.log_launch();

create function private.log_report() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  r public.launch_reports := case when tg_op = 'DELETE' then old else new end;
  l public.launches;
begin
  if uid is null then return null; end if;
  select * into l from public.launches where id = r.launch_id;
  insert into public.activity_log(user_id, actor_email, action, launch_id, details)
  values (uid, private.actor_email(uid), case when tg_op = 'DELETE' then 'report.delete' else 'report.upload' end, r.launch_id,
          jsonb_build_object('file_name', r.file_name, 'report_id', r.id) || case when l.id is null then '{}'::jsonb else jsonb_build_object('launch', private.launch_snap(l)) end);
  return null;
end $$;
create trigger launch_reports_activity after insert or delete on public.launch_reports
  for each row execute function private.log_report();

create function private.log_member() returns trigger language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return null; end if; -- створення/видалення пише edge-функція admin-users
  if new.role is distinct from old.role then
    insert into public.activity_log(user_id, actor_email, action, details)
    values (uid, private.actor_email(uid), 'member.role',
            jsonb_build_object('email', new.email, 'member_id', new.user_id, 'from', old.role, 'to', new.role));
  end if;
  return null;
end $$;
create trigger workspace_members_activity after update on public.workspace_members
  for each row execute function private.log_member();

-- Дії, що не змінюють дані: вхід, відкриття, скачування/перегляд звіту, експорт CSV, зміна власного пароля
create function public.log_activity(p_action text, p_launch_id bigint default null, p_details jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  l public.launches;
  d jsonb := coalesce(p_details, '{}'::jsonb);
begin
  if uid is null or not private.is_member() then raise exception 'not a member'; end if;
  if p_action not in ('auth.login', 'app.open', 'password.change', 'report.download', 'report.view', 'export.csv') then
    raise exception 'unknown action %', p_action;
  end if;
  if length(d::text) > 4000 then d := '{}'::jsonb; end if;
  if p_launch_id is not null then
    select * into l from public.launches where id = p_launch_id;
    if l.id is not null then d := d || jsonb_build_object('launch', private.launch_snap(l)); end if;
  end if;
  insert into public.activity_log(user_id, actor_email, action, launch_id, details)
  values (uid, private.actor_email(uid), p_action, p_launch_id, d);
end $$;

-- Підсумок по учасниках за період (RLS: бачить лише власник)
create function public.activity_summary(p_since timestamptz default null)
returns table (user_id uuid, actor_email text, last_at timestamptz, total bigint, logins bigint, launch_changes bigint, report_uploads bigint, report_reads bigint, exports bigint)
language sql stable security invoker set search_path = '' as $$
  select a.user_id, max(a.actor_email), max(a.at), count(*),
         count(*) filter (where a.action in ('auth.login', 'app.open')),
         count(*) filter (where a.action like 'launch.%' or a.action = 'spend.refresh'),
         count(*) filter (where a.action in ('report.upload', 'report.delete')),
         count(*) filter (where a.action in ('report.download', 'report.view')),
         count(*) filter (where a.action = 'export.csv')
  from public.activity_log a
  where p_since is null or a.at >= p_since
  group by a.user_id; $$;

revoke all on function private.actor_email(uuid), private.launch_snap(public.launches), private.log_launch(), private.log_report(), private.log_member() from public, anon, authenticated;
revoke execute on function public.log_activity(text, bigint, jsonb), public.activity_summary(timestamptz) from public, anon;
grant execute on function public.log_activity(text, bigint, jsonb), public.activity_summary(timestamptz) to authenticated;
