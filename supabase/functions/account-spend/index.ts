// Витрати за вчора по рекламних кабінетах Meta (тільки читання) — для плитки на дашборді.
// Кабінет 1 — Karabas (старі 13–14-значні ID груп), кабінет 2 — AdsKarabas (ID 1202…).
// «Вчора» — за часовим поясом кабінету. Результат кешується в account_spend на 30 хв.
// Тіло запиту: { "force": true } — оновити з Meta без кешу. Викликати може будь-який учасник.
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
const ACCOUNTS = ['2561727168288', '1065768749678462']
const CACHE_MS = 30 * 60_000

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

/** Дата «вчора» в часовому поясі кабінету (YYYY-MM-DD). */
function yesterdayIn(tz: string) {
  const d = new Date(Date.now() - 86400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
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

  const { force } = await req.json().catch(() => ({}))

  // Свіжий кеш — повертаємо без звернення до Meta
  if (!force) {
    const { data: cached } = await admin.from('account_spend').select('*').order('day', { ascending: false }).limit(ACCOUNTS.length)
    const day = cached?.[0]?.day
    const rows = (cached ?? []).filter(r => r.day === day)
    if (rows.length === ACCOUNTS.length && rows.every(r => Date.now() - Date.parse(r.synced_at) < CACHE_MS)) {
      return json({ ok: true, cached: true, rows })
    }
  }

  const token = Deno.env.get('META_ACCESS_TOKEN')
  if (!token) return json({ error: 'Не налаштовано доступ до Meta: додайте секрет META_ACCESS_TOKEN у Supabase' }, 500)

  try {
    const now = new Date().toISOString()
    const rows = await Promise.all(
      ACCOUNTS.map(async id => {
        const acc = await get(`${GRAPH}/act_${id}?${new URLSearchParams({ fields: 'name,currency,timezone_name', access_token: token })}`)
        const day = yesterdayIn(acc.timezone_name ?? 'Europe/Kyiv')
        const ins = await get(`${GRAPH}/act_${id}/insights?${new URLSearchParams({
          level: 'account',
          fields: 'spend',
          time_range: JSON.stringify({ since: day, until: day }),
          access_token: token,
        })}`)
        const spend = Number(ins.data?.[0]?.spend ?? 0)
        return { account_id: id, day, account_name: acc.name ?? null, currency: acc.currency ?? null, spend: Math.round(spend * 100) / 100, synced_at: now }
      }),
    )
    const { error } = await admin.from('account_spend').upsert(rows)
    if (error) throw new Error(error.message)
    return json({ ok: true, cached: false, rows })
  } catch (e) {
    const msg = (e as Error).message
    return json(e instanceof MetaError ? { ok: false, error: msg } : { error: msg }, e instanceof MetaError ? 200 : 500)
  }
})
