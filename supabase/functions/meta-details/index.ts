// Дані з кабінету Meta по групах оголошень (тільки читання): статус, графік, бюджет,
// перший/останній день з показами, витрати, покупки, посилання з оголошення.
// Тіло запиту: { "ids": ["52607869714349", ...] } (до 100 ID). Викликати можуть власник і редактори.
// Токен Meta (ads_read) — у секреті META_ACCESS_TOKEN.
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
/**
 * Кабінет кожної групи оголошень: з кешу adset_accounts, невідомі — через Graph API (?ids=…&fields=account_id).
 * Повертає лише групи з активних кабінетів «Налаштувань»; решта — в `unknown` з поясненням.
 */
// deno-lint-ignore no-explicit-any
async function accountsOf(admin: any, ids: string[], token: string) {
  const { data: accs, error } = await admin.from('ad_accounts').select('id').eq('active', true)
  if (error) throw new Error('Не вдалося прочитати кабінети з налаштувань: ' + error.message)
  const active = new Set<string>((accs ?? []).map((a: { id: string }) => a.id))
  const known = new Map<string, string>()
  const uniq = [...new Set(ids.filter(id => /^\d+$/.test(id)))]
  for (let i = 0; i < uniq.length; i += 300) {
    const { data } = await admin.from('adset_accounts').select('adset_id,account_id').in('adset_id', uniq.slice(i, i + 300))
    for (const r of (data ?? []) as { adset_id: string; account_id: string }[]) known.set(r.adset_id, r.account_id)
  }
  const found: { adset_id: string; account_id: string }[] = []
  const lookup = async (part: string[]): Promise<void> => {
    const res = await fetch(`${GRAPH}/?${new URLSearchParams({ ids: part.join(','), fields: 'account_id', access_token: token })}`, { signal: AbortSignal.timeout(30_000) }).catch(() => null)
    // deno-lint-ignore no-explicit-any
    const body: any = res ? await res.json().catch(() => null) : null
    if (res?.ok && body) {
      for (const id of part) if (body[id]?.account_id) found.push({ adset_id: id, account_id: String(body[id].account_id) })
      return
    }
    // Пакет падає через одну недоступну групу — ділимо навпіл
    if (part.length > 1 && body?.error?.code !== 190) {
      const h = Math.ceil(part.length / 2)
      await lookup(part.slice(0, h))
      await lookup(part.slice(h))
    }
  }
  const missing = uniq.filter(id => !known.has(id))
  for (let i = 0; i < missing.length; i += 50) await lookup(missing.slice(i, i + 50))
  if (found.length) {
    await admin.from('adset_accounts').upsert(found)
    for (const f of found) known.set(f.adset_id, f.account_id)
  }
  const accOf = new Map<string, string>()
  const unknown: { id: string; error: string }[] = []
  for (const id of ids) {
    const acc = known.get(id)
    if (acc && active.has(acc)) accOf.set(id, acc)
    else unknown.push({ id, error: acc ? `Кабінет ${acc} вимкнено або не додано в «Налаштуваннях»` : 'Групу не знайдено в жодному доступному кабінеті' })
  }
  return { accOf, unknown }
}
const MAX_IDS = 100
const PURCHASE = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase']

type Detail = {
  id: string
  found: boolean
  error?: string
  name?: string
  effective_status?: string
  configured_status?: string
  campaign_status?: string
  start_time?: string
  end_time?: string
  daily_budget?: number
  lifetime_budget?: number
  first_day?: string
  last_day?: string
  spend?: number
  impressions?: number
  clicks?: number
  purchases?: number
  links?: string[]
}

async function get(url: string) {
  const res = await fetch(url)
  const body = await res.json()
  if (!res.ok) {
    if (body?.error?.code === 190) throw new Error('Токен Meta недійсний або прострочений — оновіть секрет META_ACCESS_TOKEN')
    return { error: body?.error?.message ?? `HTTP ${res.status}` }
  }
  return { body }
}

async function getAll(url: string) {
  const data: any[] = []
  let next: string | null = url
  while (next) {
    const r = await get(next)
    if (r.error) return { data, error: r.error }
    data.push(...(r.body.data ?? []))
    next = r.body.paging?.next ?? null
  }
  return { data }
}

function linksOf(creative: any): string[] {
  const out: string[] = []
  const s = creative?.object_story_spec
  const push = (u?: string) => { if (u && !out.includes(u)) out.push(u) }
  push(s?.link_data?.link)
  push(s?.link_data?.call_to_action?.value?.link)
  push(s?.video_data?.call_to_action?.value?.link)
  push(s?.template_data?.link)
  for (const c of s?.link_data?.child_attachments ?? []) push(c?.link)
  for (const l of creative?.asset_feed_spec?.link_urls ?? []) push(l?.website_url)
  push(creative?.link_url)
  return out
}

const purchasesOf = (actions?: { action_type: string; value: string }[]) => {
  for (const t of PURCHASE) {
    const a = actions?.find(x => x.action_type === t)
    if (a) return Number(a.value)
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
  if (!authData?.user) return json({ error: 'Потрібно увійти' }, 401)
  const { data: me } = await admin.from('workspace_members').select('role').eq('user_id', authData.user.id).maybeSingle()
  if (me?.role !== 'owner' && me?.role !== 'editor') return json({ error: 'Доступно власнику і редакторам' }, 403)

  const token = Deno.env.get('META_ACCESS_TOKEN')
  if (!token) return json({ error: 'Не налаштовано секрет META_ACCESS_TOKEN' }, 500)

  const { ids: raw } = await req.json().catch(() => ({ ids: [] }))
  const ids = [...new Set(((raw ?? []) as string[]).map(s => String(s).trim()).filter(s => /^\d{10,20}$/.test(s)))]
  if (!ids.length || ids.length > MAX_IDS) return json({ error: `Передайте від 1 до ${MAX_IDS} ID груп` }, 400)

  const out = new Map<string, Detail>(ids.map(id => [id, { id, found: false }]))
  try {
    // 1. Налаштування групи і посилання з оголошень
    for (let i = 0; i < ids.length; i += 50) {
      const part = ids.slice(i, i + 50)
      const fields =
        'id,name,effective_status,configured_status,start_time,end_time,daily_budget,lifetime_budget,campaign{effective_status},' +
        'ads.limit(25){effective_status,creative{object_story_spec,asset_feed_spec{link_urls},link_url}}'
      const r = await get(`${GRAPH}/?${new URLSearchParams({ ids: part.join(','), fields, access_token: token })}`)
      if (r.error) {
        // Якщо пакет впав через одну групу — пробуємо поштучно
        for (const id of part) {
          const one = await get(`${GRAPH}/${id}?${new URLSearchParams({ fields, access_token: token })}`)
          if (one.error) out.get(id)!.error = one.error
          else Object.assign(out.get(id)!, parse(one.body))
        }
      } else for (const id of part) if (r.body[id]) Object.assign(out.get(id)!, parse(r.body[id]))
    }

    // 2. Статистика: підсумок і дні з показами
    const { accOf } = await accountsOf(admin, ids, token)
    const byAcc = new Map<string, string[]>()
    for (const id of ids) {
      const acc = accOf.get(id)
      if (acc) byAcc.set(acc, [...(byAcc.get(acc) ?? []), id])
    }
    for (const [acc, list] of byAcc) {
      const filtering = JSON.stringify([{ field: 'adset.id', operator: 'IN', value: list }])
      const base = { level: 'adset', date_preset: 'maximum', filtering, limit: '500', access_token: token }
      const total = await getAll(
        `${GRAPH}/act_${acc}/insights?${new URLSearchParams({ ...base, fields: 'adset_id,spend,impressions,clicks,actions' })}`,
      )
      for (const r of total.data) {
        const d = out.get(r.adset_id)
        if (!d) continue
        d.spend = Number(r.spend ?? 0)
        d.impressions = Number(r.impressions ?? 0)
        d.clicks = Number(r.clicks ?? 0)
        d.purchases = purchasesOf(r.actions)
      }
      const daily = await getAll(
        `${GRAPH}/act_${acc}/insights?${new URLSearchParams({ ...base, fields: 'adset_id,impressions', time_increment: '1' })}`,
      )
      for (const r of daily.data) {
        const d = out.get(r.adset_id)
        if (!d || !(Number(r.impressions) > 0)) continue
        if (!d.first_day || r.date_start < d.first_day) d.first_day = r.date_start
        if (!d.last_day || r.date_start > d.last_day) d.last_day = r.date_start
      }
      const err = total.error ?? daily.error
      if (err) for (const id of list) out.get(id)!.error ??= err
    }
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
  return json({ items: [...out.values()] })
})

function parse(a: any): Partial<Detail> {
  const links: string[] = []
  for (const ad of a.ads?.data ?? []) for (const l of linksOf(ad.creative)) if (!links.includes(l)) links.push(l)
  return {
    found: true,
    name: a.name,
    effective_status: a.effective_status,
    configured_status: a.configured_status,
    campaign_status: a.campaign?.effective_status,
    start_time: a.start_time,
    end_time: a.end_time,
    daily_budget: a.daily_budget ? Number(a.daily_budget) / 100 : undefined,
    lifetime_budget: a.lifetime_budget ? Number(a.lifetime_budget) / 100 : undefined,
    links,
  }
}
