-- Планова дата завершення групи оголошень з розкладу Meta (end_time). Заповнює refresh-spend / launch-stats.
alter table public.launches add column if not exists adset_end timestamptz;
comment on column public.launches.adset_end is 'Планове завершення групи оголошень за розкладом Meta (end_time)';

-- Початкове заповнення з кешу карток запусків
update public.launches l set adset_end = s.adset_end
from public.launch_stats s
where s.launch_id = l.id and s.adset_end is not null and l.adset_end is null;
