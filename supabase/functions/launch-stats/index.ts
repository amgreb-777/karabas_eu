// Статистика групи оголошень запуску з Meta Ads (тільки читання): налаштування групи, підсумок
// і розбивка по днях — витрати, покази, охоплення, кліки по посиланню, покупки (конверсії).
// Тіло запиту: { "launch_id": 123 }. Результат зберігається в launch_stats / launch_daily_stats.
// Викликати може будь-який учасник. Токен Meta (ads_read) — у секреті META_ACCESS_TOKEN.
// Щодня о 9:05 за Києвом pg_cron викликає функцію пакетно (заголовок x-cron-token = app_settings.cron_token, тіло { "cron": true }):
// оновлюються картки подій, у яких покази були за останні BATCH_ACTIVE_DAYS дні або статистику ще не завантажували.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const GRAPH = `https://graph.facebook.com/${Deno.env.get('META_API_VERSION') ?? 'v26.0'}`
const ACCOUNTS: [RegExp, string][] = [
  [/^1202\d{14}$/, '1065768749678462'],
  [/^\d{13,14}$/, '2561727168288'],
]
// Покупки на сайті: беремо перший наявний тип (omni_purchase уже містить пікселеві покупки)
const PURCHASE = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase']

type Action = { action_type: string; value: string }
type Insight = {
  date_start: string
  spend?: string
  impressions?: string
  reach?: string
  inline_link_clicks?: string
  actions?: Action[]
}

class MetaError extends Error {}

async function get(url: string) {
  const res = await fetch(url)
  const body = await res.json()
  if (!res.ok) {
    if (body?.error?.code === 190) throw new MetaError('Токен Meta недійсний або прострочений — оновіть секрет META_ACCESS_TOKEN')
    throw new MetaError(body?.error?.message ?? `HTTP ${res.status}`)
  }
  return body
}

async function getAll(url: string) {
  const out: Insight[] = []
  let next: string | null = url
  while (next) {
    const body = await get(next)
    out.push(...(body.data ?? []))
    next = body.paging?.next ?? null
  }
  return out
}

const num = (v: string | undefined) => (v ? Number(v) : 0)
const purchases = (a: Action[] | undefined) => {
  for (const t of PURCHASE) {
    const hit = a?.find(x => x.action_type === t)
    if (hit) return Number(hit.value)
  }
  return 0
}

/** Паралельно виконує задачі, не більше `n` одночасно. */
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++])
  }))
}

const BATCH_RECENT_DAYS = 14 // минулі події, як у refresh-spend
const BATCH_ACTIVE_DAYS = 3 // покази були не раніше ніж стільки днів тому
const BATCH_CHUNK = 40 // груп в одному запиті статистики
// deno-lint-ignore no-explicit-any
type Admin = ReturnType<typeof createClient<any>>
type Lite = { id: number; adset_id: string; first_impression_date: string | null; last_impression_date: string | null }

/** Пакетне оновлення статистики карток (щоденний запуск): налаштування груп, підсумки й розбивка по днях
 *  одним запитом на пакет груп. Що не встигло до `deadline`, лишається до наступного разу або до відкриття картки. */
async function batchStats(admin: Admin, token: string, started: number) {
  const deadline = started + 110_000
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' })
  const shift = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10)
  const { data: rows, error } = await admin.from('launches')
    .select('id, adset_id, first_impression_date, last_impression_date')
    .gte('event_date', shift(today, -BATCH_RECENT_DAYS))
    .not('adset_id', 'is', null).neq('adset_id', '')
    .not('last_impression_date', 'is', null)
  if (error) throw new Error(error.message)
  const list = (rows ?? []) as Lite[]
  const { data: have } = await admin.from('launch_stats').select('launch_id').in('launch_id', list.map(r => r.id))
  const synced = new Set((have ?? []).map(r => r.launch_id as number))
  const active = shift(today, -BATCH_ACTIVE_DAYS)
  const picked = list.filter(r => (r.last_impression_date ?? '') >= active || !synced.has(r.id))

  // Група -> запуски (одна група може бути в кількох запусках); групи по кабінетах
  const byAdset = new Map<string, Lite[]>()
  for (const r of picked) {
    const id = r.adset_id.trim()
    if (ACCOUNTS.some(([re]) => re.test(id))) byAdset.set(id, [...(byAdset.get(id) ?? []), r])
  }
  const firstOf = (id: string) => byAdset.get(id)!.map(r => r.first_impression_date ?? '').sort()[0] || ''
  const jobs: { acc: string; part: string[] }[] = []
  const byAccount = new Map<string, string[]>()
  for (const id of byAdset.keys()) {
    const acc = ACCOUNTS.find(([re]) => re.test(id))![1]
    byAccount.set(acc, [...(byAccount.get(acc) ?? []), id])
  }
  for (const [acc, ids] of byAccount) {
    // Сортуємо за першим показом — тоді вікно дат кожного пакета вузьке
    const sorted = [...ids].sort((a, b) => firstOf(a).localeCompare(firstOf(b)))
    for (let i = 0; i < sorted.length; i += BATCH_CHUNK) jobs.push({ acc, part: sorted.slice(i, i + BATCH_CHUNK) })
  }

  let launches = 0
  let dayRows = 0
  let failed = 0
  let skipped = 0
  let tokenError = false
  const now = new Date().toISOString()
  await pool(jobs, 3, async ({ acc, part }) => {
    if (Date.now() > deadline || tokenError) return void (skipped += part.length)
    try {
      const firsts = part.map(firstOf)
      const since = firsts.some(f => !f) ? null : shift(firsts.sort()[0], -1)
      const filtering = JSON.stringify([{ field: 'adset.id', operator: 'IN', value: part }])
      const fields = 'adset_id,spend,impressions,reach,inline_link_clicks,actions'
      const [info, totals, days] = await Promise.all([
        get(`${GRAPH}/?${new URLSearchParams({ ids: part.join(','), fields: 'name,effective_status,start_time,end_time', access_token: token })}`).catch(() => ({})),
        getAll(`${GRAPH}/act_${acc}/insights?${new URLSearchParams({ level: 'adset', date_preset: 'maximum', fields, filtering, limit: '500', access_token: token })}`),
        getAll(`${GRAPH}/act_${acc}/insights?${new URLSearchParams({
          level: 'adset', fields, filtering, time_increment: '1', limit: '500', access_token: token,
          ...(since ? { time_range: JSON.stringify({ since, until: today }) } : { date_preset: 'maximum' }),
        })}`),
      ])
      if (Date.now() > deadline + 25_000) return void (skipped += part.length) // не встигнемо записати
      const total = new Map((totals as (Insight & { adset_id?: string })[]).map(t => [t.adset_id, t]))
      const daily = new Map<string, Insight[]>()
      for (const d of days as (Insight & { adset_id?: string })[]) if (d.adset_id) daily.set(d.adset_id, [...(daily.get(d.adset_id) ?? []), d])
      for (const id of part) {
        const ls = byAdset.get(id)!
        const ids = ls.map(r => r.id)
        const t = total.get(id)
        const a = (info as Record<string, { name?: string; effective_status?: string; start_time?: string; end_time?: string }>)[id]
        const rowsFor = (launch_id: number) => (daily.get(id) ?? []).map(d => ({
          launch_id, day: d.date_start, spend: Math.round(num(d.spend) * 100) / 100, impressions: num(d.impressions),
          reach: num(d.reach), link_clicks: num(d.inline_link_clicks), purchases: purchases(d.actions),
        }))
        // Повна заміна розбивки: Meta інколи перераховує минулі дні
        const { error: delErr } = await admin.from('launch_daily_stats').delete().in('launch_id', ids)
        if (delErr) throw new Error(delErr.message)
        const ins = ids.flatMap(rowsFor)
        if (ins.length) {
          const { error: insErr } = await admin.from('launch_daily_stats').insert(ins)
          if (insErr) throw new Error(insErr.message)
        }
        const { error: upErr } = await admin.from('launch_stats').upsert(ids.map(launch_id => ({
          launch_id, adset_id: id, synced_at: now, error: null,
          ...(a ? { adset_name: a.name ?? null, adset_status: a.effective_status ?? null, adset_start: a.start_time ?? null, adset_end: a.end_time ?? null } : {}),
          spend: t ? Math.round(num(t.spend) * 100) / 100 : 0,
          impressions: t ? num(t.impressions) : 0, reach: t ? num(t.reach) : 0,
          link_clicks: t ? num(t.inline_link_clicks) : 0, purchases: t ? purchases(t.actions) : 0,
        })))
        if (upErr) throw new Error(upErr.message)
        launches += ids.length
        dayRows += ins.length
      }
    } catch (e) {
      if (e instanceof MetaError && /META_ACCESS_TOKEN/.test(e.message)) tokenError = true
      console.error('batch', (e as Error).message)
      failed += part.length
    }
  })
  if (tokenError) throw new MetaError('Токен Meta недійсний або прострочений — оновіть секрет META_ACCESS_TOKEN')
  return { candidates: picked.length, adsets: byAdset.size, launches, days: dayRows, failed_adsets: failed, skipped_adsets: skipped }
}

Deno.serve(async req => {
  const started = Date.now()
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  // Щоденний пакетний запуск з pg_cron (о 06:05 і 07:05 UTC — одна з них 9:05 у Києві)
  const cronToken = req.headers.get('x-cron-token')
  if (cronToken) {
    const body = await req.json().catch(() => ({}))
    const { data: t } = await admin.from('app_settings').select('value').eq('key', 'cron_token').maybeSingle()
    if (!t?.value || t.value !== cronToken) return json({ error: 'Невірний токен' }, 401)
    const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', hourCycle: 'h23' }))
    if (body?.force !== true && hour !== 9) return json({ ok: true, skipped: true, reason: `у Києві ${hour}:00, оновлення о 9:05` })
    const token = Deno.env.get('META_ACCESS_TOKEN')
    if (!token) return json({ error: 'Не налаштовано доступ до Meta: додайте секрет META_ACCESS_TOKEN у Supabase' }, 500)
    try {
      const report = await batchStats(admin, token, started)
      console.log(`batch: ${JSON.stringify(report)} in ${Date.now() - started} ms`)
      const { error: logErr } = await admin.from('activity_log').insert({
        user_id: null, actor_email: 'Автоматично · щодня о 9:00', action: 'stats.refresh', details: { mode: 'cron', ...report },
      })
      if (logErr) console.error('activity_log', logErr.message)
      return json({ ok: true, ...report })
    } catch (e) {
      return json({ error: (e as Error).message }, e instanceof MetaError ? 502 : 500)
    }
  }

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: authData } = await admin.auth.getUser(jwt)
  const caller = authData?.user
  if (!caller) return json({ error: 'Потрібно увійти' }, 401)
  const { data: me } = await admin.from('workspace_members').select('role').eq('user_id', caller.id).maybeSingle()
  if (!me) return json({ error: 'Немає доступу до робочого простору' }, 403)

  const token = Deno.env.get('META_ACCESS_TOKEN')
  if (!token) return json({ error: 'Не налаштовано доступ до Meta: додайте секрет META_ACCESS_TOKEN у Supabase' }, 500)

  const { launch_id } = await req.json().catch(() => ({}))
  if (!Number.isInteger(launch_id)) return json({ error: 'Потрібен launch_id' }, 400)
  const { data: launch } = await admin.from('launches').select('id, adset_id').eq('id', launch_id).maybeSingle()
  if (!launch) return json({ error: 'Запуск не знайдено' }, 404)

  const adset = (launch.adset_id ?? '').trim()
  const account = ACCOUNTS.find(([re]) => re.test(adset))?.[1]
  const now = new Date().toISOString()
  const save = async (row: Record<string, unknown>) => {
    const { error } = await admin.from('launch_stats').upsert({ launch_id, adset_id: adset || null, synced_at: now, ...row })
    if (error) throw new Error(error.message)
  }

  if (!account) {
    await save({ error: adset ? 'Невідомий формат ID групи' : 'У запуску немає ID групи' })
    return json({ ok: false, error: adset ? 'Невідомий формат ID групи' : 'У запуску немає ID групи' })
  }

  try {
    const info = await get(`${GRAPH}/${adset}?${new URLSearchParams({
      fields: 'name,effective_status,start_time,end_time',
      access_token: token,
    })}`)
    const base = {
      level: 'adset',
      date_preset: 'maximum',
      fields: 'spend,impressions,reach,inline_link_clicks,actions',
      filtering: JSON.stringify([{ field: 'adset.id', operator: 'IN', value: [adset] }]),
      access_token: token,
    }
    const [total] = await getAll(`${GRAPH}/act_${account}/insights?${new URLSearchParams(base)}`)
    const days = await getAll(`${GRAPH}/act_${account}/insights?${new URLSearchParams({ ...base, time_increment: '1', limit: '500' })}`)

    const daily = days.map(d => ({
      launch_id,
      day: d.date_start,
      spend: Math.round(num(d.spend) * 100) / 100,
      impressions: num(d.impressions),
      reach: num(d.reach),
      link_clicks: num(d.inline_link_clicks),
      purchases: purchases(d.actions),
    }))
    // Повна заміна розбивки: Meta інколи перераховує минулі дні
    const { error: delErr } = await admin.from('launch_daily_stats').delete().eq('launch_id', launch_id)
    if (delErr) throw new Error(delErr.message)
    if (daily.length) {
      const { error: insErr } = await admin.from('launch_daily_stats').insert(daily)
      if (insErr) throw new Error(insErr.message)
    }
    await save({
      adset_name: info.name ?? null,
      adset_status: info.effective_status ?? null,
      adset_start: info.start_time ?? null,
      adset_end: info.end_time ?? null,
      spend: total ? Math.round(num(total.spend) * 100) / 100 : 0,
      impressions: total ? num(total.impressions) : 0,
      reach: total ? num(total.reach) : 0,
      link_clicks: total ? num(total.inline_link_clicks) : 0,
      purchases: total ? purchases(total.actions) : 0,
      error: null,
    })
    // Планове завершення — і в рядок запуску, щоб бачити його в загальній таблиці
    await admin.from('launches').update({ adset_end: info.end_time ? new Date(info.end_time).toISOString() : null }).eq('id', launch_id)
    return json({ ok: true, days: daily.length })
  } catch (e) {
    const msg = (e as Error).message
    if (e instanceof MetaError) {
      await save({ error: msg }).catch(() => {})
      return json({ ok: false, error: msg })
    }
    return json({ error: msg }, 500)
  }
})
