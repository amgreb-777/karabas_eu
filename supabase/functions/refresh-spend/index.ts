// Оновлення колонки «Витрачено» з Meta Ads для майбутніх подій і тих, що минули за останні RECENT_DAYS днів.
// Викликати можуть власник і редактори. Токен Meta (ads_read) — у секреті META_ACCESS_TOKEN.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
}

const GRAPH = `https://graph.facebook.com/${Deno.env.get('META_API_VERSION') ?? 'v26.0'}`
const CHUNK = 100 // ID груп в одному фільтрі
const RECENT_DAYS = 14 // минулі події, по яких ще дотягуємо витрати

// Рекламні кабінети за форматом ID групи (як і в посиланнях на Ads Manager)
const ACCOUNTS: [RegExp, string][] = [
  [/^1202\d{14}$/, '1065768749678462'],
  [/^\d{13,14}$/, '2561727168288'],
]

type Row = { adset_id?: string; spend?: string }

/** Витрати за весь час по групах оголошень: id -> USD (групи без показів у відповідь не потрапляють). */
async function fetchSpend(ids: string[], token: string) {
  const spend = new Map<string, number>()
  const failed: { id: string; error: string }[] = []
  const byAccount = new Map<string, string[]>()
  for (const id of ids) {
    const acc = ACCOUNTS.find(([re]) => re.test(id))?.[1]
    if (!acc) failed.push({ id, error: 'Невідомий рекламний кабінет' })
    else byAccount.set(acc, [...(byAccount.get(acc) ?? []), id])
  }

  for (const [acc, list] of byAccount) {
    for (let i = 0; i < list.length; i += CHUNK) {
      const part = list.slice(i, i + CHUNK)
      const params = new URLSearchParams({
        level: 'adset',
        date_preset: 'maximum',
        fields: 'adset_id,spend',
        filtering: JSON.stringify([{ field: 'adset.id', operator: 'IN', value: part }]),
        limit: '500',
        access_token: token,
      })
      let next: string | null = `${GRAPH}/act_${acc}/insights?${params}`
      while (next) {
        const res = await fetch(next)
        const body = await res.json()
        if (!res.ok) {
          if (body?.error?.code === 190) throw new Error('Токен Meta недійсний або прострочений — оновіть секрет META_ACCESS_TOKEN')
          const error = body?.error?.message ?? `HTTP ${res.status}`
          for (const id of part) failed.push({ id, error })
          break
        }
        for (const r of (body.data ?? []) as Row[]) if (r.adset_id) spend.set(r.adset_id, Number(r.spend ?? 0))
        next = body.paging?.next ?? null
      }
    }
  }
  return { spend, failed }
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
  const { data: me } = await admin.from('workspace_members').select('role, email').eq('user_id', caller.id).maybeSingle()
  if (me?.role !== 'owner' && me?.role !== 'editor') return json({ error: 'Оновлювати витрати можуть власник і редактори' }, 403)

  const token = Deno.env.get('META_ACCESS_TOKEN')
  if (!token) return json({ error: 'Не налаштовано доступ до Meta: додайте секрет META_ACCESS_TOKEN у Supabase' }, 500)

  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' })
  const from = new Date(Date.parse(today) - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10)
  const { data: rows, error } = await admin
    .from('launches')
    .select('id, row_no, source, event_name, city, event_date, adset_id, spent_usd')
    .gte('event_date', from)
    .not('adset_id', 'is', null)
    .neq('adset_id', '')
  if (error) return json({ error: error.message }, 500)

  const ids = [...new Set(rows.map(r => r.adset_id!.trim()).filter(id => /^\d{10,20}$/.test(id)))]
  let result
  try {
    result = await fetchSpend(ids, token)
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }

  const now = new Date().toISOString()
  const snap = (r: (typeof rows)[number]) => ({ id: r.id, row_no: r.row_no, source: r.source, event_name: r.event_name, city: r.city, event_date: r.event_date })
  const changes: (ReturnType<typeof snap> & { from: number | null; to: number })[] = []
  let total = 0
  let before = 0
  let noImpressions = 0
  for (const r of rows) {
    const id = r.adset_id!.trim()
    if (result.failed.some(f => f.id === id)) continue
    // Немає рядка в статистиці = показів ще не було; наявну ненульову суму не затираємо
    const v = result.spend.get(id)
    if (v === undefined && Number(r.spent_usd) > 0) continue
    if (v === undefined) noImpressions++
    const spent = Math.round((v ?? 0) * 100) / 100
    total += spent
    before += Number(r.spent_usd ?? 0)
    const patch: Record<string, unknown> = { spent_synced_at: now }
    if (Number(r.spent_usd) !== spent || r.spent_usd === null) {
      patch.spent_usd = spent
      changes.push({ ...snap(r), from: r.spent_usd === null ? null : Number(r.spent_usd), to: spent })
    }
    const { error: upErr } = await admin.from('launches').update(patch).eq('id', r.id)
    if (upErr) return json({ error: upErr.message }, 500)
  }

  if (ids.length && result.failed.length === ids.length)
    return json({ error: `Meta не повернула дані: ${result.failed[0].error}`, failed: result.failed }, 502)

  const round = (n: number) => Math.round(n * 100) / 100
  changes.sort((a, b) => Math.abs(b.to - (b.from ?? 0)) - Math.abs(a.to - (a.from ?? 0)))
  // Групи, яких Meta не віддала, — з подіями, до яких вони прив'язані
  const failed = result.failed.map(f => ({ ...f, launches: rows.filter(r => r.adset_id!.trim() === f.id).map(snap) }))
  const report = {
    from,
    checked: rows.length,
    adsets: ids.length,
    updated: changes.length,
    no_impressions: noImpressions,
    total: round(total),
    delta: round(total - before),
    changes,
    failed,
    synced_at: now,
  }

  // Журнал дій: міні-звіт оновлення (окремі рядки, змінені сервісом, тригер не пише)
  const { error: logErr } = await admin.from('activity_log').insert({
    user_id: caller.id,
    actor_email: me?.email ?? caller.email,
    action: 'spend.refresh',
    details: { ...report, failed: failed.length, changes: changes.slice(0, 200), failed_items: failed.slice(0, 50) },
  })
  if (logErr) console.error('activity_log', logErr.message)
  return json(report)
})
