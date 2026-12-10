-- Час останніх успішних імпортів для всіх учасників (журнал дій бачить лише власник).
create or replace function public.sync_freshness()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'sheets', (select max(at) from public.activity_log where action = 'sheets.sync' and details->>'error' is null),
    'sales',  (select max(at) from public.activity_log where action = 'sales.sync'  and details->>'error' is null),
    'spend',  (select max(at) from public.activity_log where action = 'spend.refresh' and details->>'error' is null),
    'stats',  (select max(at) from public.activity_log where action = 'stats.refresh' and details->>'error' is null)
  )
  where (select private.is_member())
$$;
revoke all on function public.sync_freshness() from public, anon;
grant execute on function public.sync_freshness() to authenticated;
