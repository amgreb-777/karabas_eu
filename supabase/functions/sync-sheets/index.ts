// Синхронізація з робочими Google-таблицями: основна «Карабас target UKR» (аркуш «Запуски Карабас 2026»)
// і додаткова «запуски teatr.org» (аркуш «Karabas»).
// • нові рядки таблиць, яких ще немає в базі, додаються як запуски;
// • в наявних запусках (події не старші за FILL_DAYS днів) заповнюються лише ПОРОЖНІ поля —
//   правки, зроблені в застосунку, ніколи не перезаписуються.
// Таблиці читаються як CSV-експорт, тож для кожної потрібен доступ «Усі, хто має посилання — читач».
// • з { "overwrite_from": "YYYY-MM-DD" } у запусках з датою старту РК від цієї дати (або, якщо старту немає, з подією від неї)
//   поля таблиці перезаписуються значеннями з таблиці (таблиця — джерело правди); порожні клітинки нічого не стирають.
//   Статуси, галочки «Запуск» / «Звіт», примітки й дані з Meta не чіпаються. Поля, які змінювали вручну в застосунку
//   (launch.update у журналі), теж лишаються як є — вони потрапляють у звіт як kept_app_edits. { "dry_run": true } — лише показати зміни.
// Викликати можуть власник і редактори, а також сервісний виклик із заголовком x-cron-token = app_settings.cron_token.
// Щодня о 9:00 за Києвом pg_cron викликає функцію з { "cron": true }: нові рядки, дозаповнення й перезапис із таблиць
// для запусків зі стартом РК за останні CRON_OVERWRITE_DAYS днів і пізніше (ручні правки в застосунку зберігаються).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const YEAR = 2026
const NEW_WINDOW = 150 // нові рядки шукаємо серед останніх N номерів таблиці
const FILL_DAYS = 45 // дозаповнюємо запуски з подіями від (сьогодні − N днів)
const CRON_OVERWRITE_DAYS = 60 // щоденний запуск перезаписує з таблиць запуски зі стартом РК від (сьогодні − N днів)

type Sheet = { key: 'main' | 'teatr'; source: string; label: string; id: string; gid: string; url: string }
const SHEETS: Sheet[] = [
  {
    key: 'main', source: 'sheet_2026', label: 'Карабас target UKR',
    id: '1yDGi700W4LJoU-e_b11-I5Yc9B2A1HrPI4VVCdz6gdQ', gid: '1629498957',
    url: 'https://docs.google.com/spreadsheets/d/1yDGi700W4LJoU-e_b11-I5Yc9B2A1HrPI4VVCdz6gdQ/edit#gid=1629498957',
  },
  {
    key: 'teatr', source: 'sheet_teatr', label: 'запуски teatr.org',
    id: '1QE9nhxw9qzhxIL-qoq6gaGj21SOEyGgLr1ZVGMqQHCU', gid: '0',
    url: 'https://docs.google.com/spreadsheets/d/1QE9nhxw9qzhxIL-qoq6gaGj21SOEyGgLr1ZVGMqQHCU/edit#gid=0',
  },
]

type L = Record<string, unknown> & { row_no: number }

/** RFC 4180: лапки, коми й переноси рядків усередині клітинок. */
function parseCsv(t: string): string[][] {
  const out: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) {
      if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      row.push(cell); out.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell || row.length) { row.push(cell); out.push(row) }
  return out
}

const str = (x?: string) => { const s = (x ?? '').replace(/\r\n/g, '\n').trim(); return s || null }
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)
function ymd(y: number, m: number, d: number) {
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt : null
}
function fullDate(x?: string) {
  const m = (x ?? '').trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/)
  return m ? ymd(+m[3], +m[2], +m[1]) : null
}
function plainNum(x?: string) {
  const s = (x ?? '').trim().replace(/[\s ]/g, '').replace(',', '.')
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null
}
function money(x?: string) {
  const s = (x ?? '').trim()
  if (!s.startsWith('$')) return null
  const n = Number(s.slice(1).replace(/[\s ]/g, '').replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}
const DAY = 86_400_000

/** «05.12» основної таблиці: рік події, а якщо виходить > 60 днів після події — попередній рік. */
function shortMain(x: string | undefined, ev: Date | null) {
  const m = (x ?? '').trim().match(/^(\d{1,2})[.\-/](\d{1,2})$/)
  if (!m) return null
  const y = ev ? ev.getUTCFullYear() : YEAR
  let d = ymd(y, +m[2], +m[1])
  if (d && ev && (d.getTime() - ev.getTime()) / DAY > 60) d = ymd(y - 1, +m[2], +m[1])
  return d
}
/** «05.12» / «05.12.26» таблиці teatr.org: найближча дата, не пізніша за подію. */
function shortTeatr(x: string | undefined, ev: Date | null) {
  const m = (x ?? '').trim().match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?$/)
  if (!m) return null
  if (m[3]) { const y = +m[3]; return ymd(y < 100 ? y + 2000 : y, +m[2], +m[1]) }
  if (!ev) return ymd(YEAR, +m[2], +m[1])
  for (const y of [ev.getUTCFullYear(), ev.getUTCFullYear() - 1]) {
    const c = ymd(y, +m[2], +m[1])
    if (c && c <= ev) return c
  }
  return ymd(ev.getUTCFullYear(), +m[2], +m[1])
}

function mainRow(r: string[]): L | null {
  if (!/^\d+$/.test((r[0] ?? '').trim()) || !(str(r[1]) || str(r[7]))) return null
  const ev = fullDate(r[4])
  const notes: string[] = []
  const daily = plainNum(r[13]), total = plainNum(r[14])
  if (str(r[13]) && daily === null) notes.push('Добовий: ' + str(r[13]))
  if (str(r[14]) && total === null) notes.push('Загальний: ' + str(r[14]))
  const head = (r[21] ?? '').trim().toUpperCase()
  return {
    row_no: Number(r[0]), year: YEAR, source: 'sheet_2026',
    campaign_type: str(r[1]), task_date: iso(shortMain(r[2], ev)), start_date: iso(shortMain(r[3], ev)),
    event_date: iso(ev), event_name: str(r[7]), city: str(r[8]), event_url: str(r[9]),
    adset_id: str(r[11]), status: str(r[12]) ?? 'стоп',
    daily_budget: daily, total_budget: total, budget_note: notes.join('\n') || null,
    note: str(r[15]), creative_link: str(r[16]),
    is_launched: (r[17] ?? '').trim().toUpperCase() === 'TRUE',
    is_reported: (r[18] ?? '').trim().toUpperCase() === 'TRUE',
    brief: str(r[19]), ad_text: str(r[20]), headline: ['TRUE', 'FALSE', ''].includes(head) ? null : str(r[21]),
  }
}

function teatrRow(r: string[]): L | null {
  if (!/^\d+$/.test((r[0] ?? '').trim()) || !(str(r[1]) || str(r[11]) || str(r[6]))) return null
  const ev = fullDate(r[4])
  const notes: string[] = []
  if (str(r[18])) notes.push(str(r[18])!)
  if (str(r[7])) notes.push('Час події: ' + str(r[7]))
  const daily = plainNum(r[13])
  if (str(r[13]) && daily === null) notes.push(str(r[13])!)
  const aid = str(r[11])
  return {
    row_no: Number(r[0]), year: YEAR, source: 'sheet_teatr',
    campaign_type: str(r[1]), task_date: iso(shortTeatr(r[2], ev)), start_date: iso(shortTeatr(r[3], ev)),
    event_date: iso(ev), event_name: str(r[6]), city: str(r[8]), event_url: str(r[9]),
    adset_id: aid, status: str(r[12]) ?? 'стоп',
    daily_budget: daily, total_budget: plainNum(r[14]), budget_note: str(r[17]),
    note: notes.join('\n') || null, creative_link: str(r[19]),
    brief: str(r[20]), ad_text: str(r[21]),
    is_launched: !!aid, is_reported: false,
    spent_usd: money(r[16]) ?? money(r[15]),
  }
}

// Поля, які дозаповнюємо в наявних запусках, якщо в базі вони порожні
const FILL = ['campaign_type', 'task_date', 'start_date', 'event_date', 'event_name', 'city', 'event_url', 'adset_id',
  'daily_budget', 'total_budget', 'creative_link', 'brief', 'ad_text', 'headline'] as const
// Поля, які перезаписуємо з таблиці в режимі overwrite_from
const OVERWRITE = [...FILL, 'budget_note'] as const
const NUMERIC = new Set(['daily_budget', 'total_budget'])
/** Значення однакові? Числа порівнюємо як числа, текст — без пробілів по краях. */
function same(f: string, a: unknown, b: unknown) {
  if (a === null || a === undefined || a === '') return b === null || b === undefined || b === ''
  if (b === null || b === undefined || b === '') return false
  if (NUMERIC.has(f)) return Number(a) === Number(b)
  return String(a).replace(/\r\n/g, '\n').trim() === String(b).replace(/\r\n/g, '\n').trim()
}

async function fetchSheet(s: Sheet): Promise<string[][]> {
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${s.id}/export?format=csv&gid=${s.gid}`, {
    redirect: 'follow', signal: AbortSignal.timeout(40_000),
  })
  const type = res.headers.get('content-type') ?? ''
  if (!res.ok || !type.includes('text/csv')) {
    await res.body?.cancel()
    throw new Error(res.status === 404 ? 'таблицю не знайдено' : 'немає доступу')
  }
  return parseCsv(await res.text()).slice(1)
}

Deno.serve(async req => {
  const started = Date.now()
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const body = await req.json().catch(() => ({}))
  const cronToken = req.headers.get('x-cron-token')
  let caller: { id: string; email?: string } | null = null
  let me: { role: string; email: string | null } | null = null
  if (cronToken) {
    const { data: t } = await admin.from('app_settings').select('value').eq('key', 'cron_token').maybeSingle()
    if (!t?.value || t.value !== cronToken) return json({ error: 'Невірний токен' }, 401)
    const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', hourCycle: 'h23' }))
    if (body?.cron === true && body?.force !== true && hour !== 9) return json({ ok: true, skipped: true, reason: `у Києві ${hour}:00, синхронізація о 9:00` })
  } else {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: authData } = await admin.auth.getUser(jwt)
    caller = authData?.user ?? null
    if (!caller) return json({ error: 'Потрібно увійти' }, 401)
    const { data: m } = await admin.from('workspace_members').select('role, email').eq('user_id', caller.id).maybeSingle()
    me = m
    if (me?.role !== 'owner' && me?.role !== 'editor') return json({ error: 'Синхронізувати можуть власник і редактори' }, 403)
  }
  const dry = body?.dry_run === true // перевірка без запису
  const isCron = !!cronToken && body?.cron === true
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' })
  const overwriteFrom = typeof body?.overwrite_from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.overwrite_from)
    ? body.overwrite_from as string
    : isCron ? new Date(Date.parse(today) - CRON_OVERWRITE_DAYS * DAY).toISOString().slice(0, 10) : null
  const fillFrom = new Date(Date.parse(today) - FILL_DAYS * DAY).toISOString().slice(0, 10)

  // Що вже є в базі (з пагінацією: PostgREST віддає до 1000 рядків за раз)
  const existing: L[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from('launches')
      .select('id, row_no, source, adset_id, event_url, event_date, budget_note, ' + FILL.join(', '))
      .range(from, from + 999)
    if (error) return json({ error: error.message }, 500)
    existing.push(...(data as unknown as L[]))
    if (!data || data.length < 1000) break
  }
  const adsets = new Set(existing.map(l => l.adset_id).filter(Boolean) as string[])
  const urlDates = new Set(existing.filter(l => l.event_url && l.event_date).map(l => `${l.event_url}|${l.event_date}`))

  // Видалені в застосунку рядки таблиць не повертаємо
  const { data: deleted } = await admin.from('activity_log').select('details').eq('action', 'launch.delete').limit(5000)
  const deletedKeys = new Set((deleted ?? []).map(d => {
    const row = (d.details as { row?: { source?: string; row_no?: number } } | null)?.row
    return row?.source ? `${row.source}|${row.row_no}` : ''
  }))

  // Поля, змінені вручну в застосунку: id запуску -> назви полів (у режимі перезапису їх не чіпаємо)
  const appEdits = new Map<number, Set<string>>()
  if (overwriteFrom) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from('activity_log').select('launch_id, details')
        .eq('action', 'launch.update').not('launch_id', 'is', null).range(from, from + 999)
      if (error) return json({ error: error.message }, 500)
      for (const a of data ?? []) {
        const ch = (a.details as { changes?: Record<string, unknown> } | null)?.changes ?? {}
        const set = appEdits.get(a.launch_id as number) ?? new Set<string>()
        for (const k of Object.keys(ch)) set.add(k)
        appEdits.set(a.launch_id as number, set)
      }
      if (!data || data.length < 1000) break
    }
  }
  const keptAppEdits: { id: number; row_no: number; source: string; event_name: unknown; field: string; app: unknown; sheet: unknown }[] = []

  const sheets: Record<string, unknown>[] = []
  const added: { row_no: number; source: string; event_name: unknown; city: unknown; event_date: unknown }[] = []
  const filled: { id: number; row_no: number; source: string; event_name: unknown; city: unknown; fields: string[] }[] = []
  type Diff = Record<string, { from: unknown; to: unknown }>
  const overwritten: { id: number; row_no: number; source: string; event_name: unknown; city: unknown; event_date: unknown; changes: Diff }[] = []
  const blankInSheet: { id: number; row_no: number; source: string; event_name: unknown; fields: string[] }[] = []
  const now = new Date().toISOString()

  for (const s of SHEETS) {
    let raw: string[][]
    try { raw = await fetchSheet(s) } catch (e) {
      sheets.push({ key: s.key, label: s.label, url: s.url, ok: false, error: (e as Error).message, added: 0, filled: 0 })
      continue
    }
    const rows = raw.map(s.key === 'main' ? mainRow : teatrRow).filter(Boolean) as L[]
    const mine = new Map(existing.filter(l => l.source === s.source).map(l => [l.row_no, l]))
    const maxNo = Math.max(0, ...mine.keys())
    const toInsert: L[] = []
    let dupSkipped = 0
    const fills: { id: number; patch: Record<string, unknown>; over?: boolean }[] = []

    for (const r of rows) {
      const cur = mine.get(r.row_no)
      if (!cur) {
        if (r.row_no <= maxNo - NEW_WINDOW || deletedKeys.has(`${s.source}|${r.row_no}`)) continue
        const aid = r.adset_id as string | null
        if ((aid && adsets.has(aid)) || (!aid && r.event_url && r.event_date && urlDates.has(`${r.event_url}|${r.event_date}`))) {
          dupSkipped++
          continue
        }
        toInsert.push(r)
        if (aid) adsets.add(aid)
        continue
      }
      // Перезапис із таблиці: дата старту РК (з таблиці або бази) від overwriteFrom; без старту — дата події
      const startKey = (r.start_date ?? cur.start_date ?? null) as string | null
      const eventKey = (r.event_date ?? cur.event_date ?? null) as string | null
      if (overwriteFrom && (startKey ? startKey >= overwriteFrom : (eventKey ?? '') >= overwriteFrom)) {
        const patch: Record<string, unknown> = {}
        const diff: Diff = {}
        const blank: string[] = []
        for (const f of OVERWRITE) {
          if (r[f] === undefined) continue // поля немає в цій таблиці
          if (r[f] === null) { if (!same(f, cur[f], null) && f !== 'headline' && f !== 'budget_note') blank.push(f); continue }
          if (same(f, cur[f], r[f])) continue
          if (appEdits.get(cur.id as number)?.has(f)) {
            keptAppEdits.push({ id: cur.id as number, row_no: cur.row_no, source: s.source, event_name: cur.event_name, field: f, app: cur[f] ?? null, sheet: r[f] })
            continue
          }
          if (f === 'adset_id' && adsets.has(r[f] as string)) continue // група вже в іншому запуску
          patch[f] = r[f]
          diff[f] = { from: cur[f] ?? null, to: r[f] }
        }
        if (patch.adset_id) { patch.is_launched = true; adsets.add(patch.adset_id as string) }
        if (Object.keys(diff).length) {
          fills.push({ id: cur.id as number, patch, over: true })
          overwritten.push({ id: cur.id as number, row_no: cur.row_no, source: s.source, event_name: cur.event_name, city: cur.city, event_date: cur.event_date, changes: diff })
        }
        if (blank.length) blankInSheet.push({ id: cur.id as number, row_no: cur.row_no, source: s.source, event_name: cur.event_name, fields: blank })
        continue
      }
      if (!cur.event_date || (cur.event_date as string) < fillFrom) continue
      const patch: Record<string, unknown> = {}
      for (const f of FILL) {
        if ((cur[f] === null || cur[f] === undefined || cur[f] === '') && r[f] !== null && r[f] !== undefined) {
          if (f === 'adset_id' && adsets.has(r[f] as string)) continue
          patch[f] = r[f]
        }
      }
      if (patch.adset_id) { patch.is_launched = true; adsets.add(patch.adset_id as string) }
      if (Object.keys(patch).length) fills.push({ id: cur.id as number, patch })
    }

    let insertError: string | null = null
    if (dry) {
      added.push(...toInsert.map(r => ({ row_no: r.row_no, source: s.source, event_name: r.event_name, city: r.city, event_date: r.event_date })))
      for (const f of fills.filter(x => !x.over)) {
        const cur = existing.find(l => l.id === f.id)!
        filled.push({ id: f.id, row_no: cur.row_no, source: s.source, event_name: cur.event_name, city: cur.city, fields: Object.keys(f.patch) })
      }
    } else if (toInsert.length) {
      const { data, error } = await admin.from('launches').insert(toInsert).select('row_no, source, event_name, city, event_date')
      if (error) insertError = error.message
      else added.push(...(data ?? []))
    }
    let fillCount = 0
    let overCount = 0
    for (const f of dry ? [] : fills) {
      const { error } = await admin.from('launches').update({ ...f.patch, updated_at: now }).eq('id', f.id)
      if (error) { console.error('fill', f.id, error.message); continue }
      if (f.over) { overCount++; continue }
      fillCount++
      const cur = existing.find(l => l.id === f.id)!
      filled.push({ id: f.id, row_no: cur.row_no, source: s.source, event_name: cur.event_name ?? f.patch.event_name, city: cur.city ?? f.patch.city, fields: Object.keys(f.patch).filter(k => k !== 'is_launched') })
    }
    sheets.push({
      key: s.key, label: s.label, url: s.url, ok: !insertError, error: insertError,
      rows: rows.length, last_row: Math.max(0, ...rows.map(r => r.row_no)),
      added: insertError ? 0 : toInsert.length, filled: dry ? fills.filter(x => !x.over).length : fillCount, duplicates: dupSkipped,
      ...(overwriteFrom ? { overwritten: dry ? fills.filter(x => x.over).length : overCount } : {}),
    })
  }

  const report = {
    dry_run: dry, mode: isCron ? 'cron' : cronToken ? 'service' : 'manual', sheets, added, filled, synced_at: now, ms: Date.now() - started,
    ...(overwriteFrom ? { overwrite_from: overwriteFrom, overwritten, overwritten_count: overwritten.length, blank_in_sheet: blankInSheet, kept_app_edits: keptAppEdits } : {}),
  }
  console.log('sync-sheets', JSON.stringify({ ms: report.ms, sheets }))
  if (dry) return json(report)
  const { error: logErr } = await admin.from('activity_log').insert({
    user_id: caller?.id ?? null,
    actor_email: caller ? me?.email ?? caller.email : isCron ? 'Автоматично · щодня о 9:00' : 'Сервісне оновлення',
    action: 'sheets.sync',
    details: {
      ...report, added: added.slice(0, 200), filled: filled.slice(0, 200), added_count: added.length, filled_count: filled.length,
      ...(overwriteFrom ? { overwritten: overwritten.slice(0, 300), blank_in_sheet: blankInSheet.slice(0, 100) } : {}),
    },
  })
  if (logErr) console.error('activity_log', logErr.message)
  return json(report)
})
