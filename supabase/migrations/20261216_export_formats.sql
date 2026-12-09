-- Журнал: експорт у XLSX і PDF (крім CSV); підсумок «Експорти» рахує всі формати
create or replace function public.log_activity(p_action text, p_launch_id bigint default null, p_details jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  l public.launches;
  d jsonb := coalesce(p_details, '{}'::jsonb);
begin
  if uid is null or not private.is_member() then raise exception 'not a member'; end if;
  if p_action not in ('auth.login', 'app.open', 'password.change', 'report.download', 'report.view', 'export.csv', 'export.xlsx', 'export.pdf') then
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

create or replace function public.activity_summary(p_since timestamptz default null)
returns table (user_id uuid, actor_email text, last_at timestamptz, total bigint, logins bigint, launch_changes bigint, report_uploads bigint, report_reads bigint, exports bigint)
language sql stable security invoker set search_path = '' as $$
  select a.user_id, max(a.actor_email), max(a.at), count(*),
         count(*) filter (where a.action in ('auth.login', 'app.open')),
         count(*) filter (where a.action like 'launch.%' or a.action = 'spend.refresh'),
         count(*) filter (where a.action in ('report.upload', 'report.delete')),
         count(*) filter (where a.action in ('report.download', 'report.view')),
         count(*) filter (where a.action like 'export.%')
  from public.activity_log a
  where p_since is null or a.at >= p_since
  group by a.user_id; $$;
