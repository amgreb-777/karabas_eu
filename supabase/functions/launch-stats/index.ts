// Статистика групи оголошень запуску з Meta Ads (тільки читання): налаштування групи, підсумок
// і розбивка по днях — витрати, покази, охоплення, кліки по посиланню, покупки (конверсії).
// Тіло запиту: { "launch_id": 123 }. Результат зберігається в launch_stats / launch_daily_stats.
// Викликати може будь-який учасник. Токен Meta (ads_read) — у секреті META_ACCESS_TOKEN.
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

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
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
