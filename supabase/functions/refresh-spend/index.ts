// Оновлення колонки «Витрачено» з Meta Ads для майбутніх подій (event_date >= сьогодні).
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

const GRAPH = `https://graph.facebook.com/${Deno.env.get('META_API_VERSION') ?? 'v23.0'}`
const CHUNK = 50 // ліміт Graph API на кількість ids в одному запиті

type Insights = { insights?: { data?: { spend?: string }[] } }

/** Витрати за весь час по групах оголошень: id -> USD. Недоступні групи потрапляють у failed. */
async function fetchSpend(ids: string[], token: string) {
  const spend = new Map<string, number>()
  const failed: { id: string; error: string }[] = []
  const url = (list: string[]) =>
    `${GRAPH}/?ids=${list.join(',')}&fields=${encodeURIComponent('insights.date_preset(maximum){spend}')}&access_token=${encodeURIComponent(token)}`
  const take = (id: string, row: Insights) => spend.set(id, Number(row?.insights?.data?.[0]?.spend ?? 0))

  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK)
    const res = await fetch(url(part))
    const body = await res.json()
    if (res.ok) {
      for (const id of part) if (body[id]) take(id, body[id])
      continue
    }
    if (body?.error?.code === 190) throw new Error('Токен Meta недійсний або прострочений — оновіть секрет META_ACCESS_TOKEN')
    // Одна недоступна група валить весь пакет — перепитуємо поштучно
    for (const id of part) {
      const r = await fetch(url([id]))
      const b = await r.json()
      if (r.ok && b[id]) take(id, b[id])
      else failed.push({ id, error: b?.error?.message ?? `HTTP ${r.status}` })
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
  const { data: me } = await admin.from('workspace_members').select('role').eq('user_id', caller.id).maybeSingle()
  if (me?.role !== 'owner' && me?.role !== 'editor') return json({ error: 'Оновлювати витрати можуть власник і редактори' }, 403)

  const token = Deno.env.get('META_ACCESS_TOKEN')
  if (!token) return json({ error: 'Не налаштовано доступ до Meta: додайте секрет META_ACCESS_TOKEN у Supabase' }, 500)

  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' })
  const { data: rows, error } = await admin
    .from('launches')
    .select('id, adset_id, spent_usd')
    .gte('event_date', today)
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
  let updated = 0
  let total = 0
  for (const r of rows) {
    const v = result.spend.get(r.adset_id!.trim())
    if (v === undefined) continue
    const spent = Math.round(v * 100) / 100
    total += spent
    const patch: Record<string, unknown> = { spent_synced_at: now }
    if (Number(r.spent_usd) !== spent || r.spent_usd === null) {
      patch.spent_usd = spent
      updated++
    }
    const { error: upErr } = await admin.from('launches').update(patch).eq('id', r.id)
    if (upErr) return json({ error: upErr.message }, 500)
  }

  return json({ checked: rows.length, adsets: ids.length, updated, total: Math.round(total * 100) / 100, failed: result.failed, synced_at: now })
})
