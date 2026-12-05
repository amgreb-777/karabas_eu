// Реклама конкурентів з бібліотеки реклами Meta (Ad Library API, оголошення з показами в Україні).
// Шукає за назвою події, відкидає сторінки Karabas і позначає оголошення, де згадано дату й місто
// концерту. Тіло запиту: { "launch_id": 123, "query"?: "свій пошуковий запит" }.
// Результат зберігається в competitor_searches / competitor_ads. Викликати може будь-який учасник.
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
const MAX_PAGES = 4 // до 400 оголошень на пошук
const MAX_SAVED = 200
const WINDOW_DAYS = 180 // оголошення, що крутились за пів року до події

// Власні сторінки (рекламні кабінети Karabas) — це не конкуренти
const OWN_PAGES = new Set([
  '162346650446018', '114534488312031', '1115859911873675', '252333987963857', '319873644537720', '254786477716582',
  '229579880246058', '300906189772239', '321064397749122', '281919248346961', '174462145760609', '283201751548384',
  '246872688519923', '307371125790608', '309976715530891', '249949578211175', '210834208785862', '261027813759918',
  '715088182289729', '259733967213545', '316500158207709', '313011725224272', '460715458098315', '257618420772056',
  '289655727567260', '314217021768293', '238869749302063', '330117886842847', '254390791100839',
])
const isOwn = (id: string, name: string) => OWN_PAGES.has(id) || /karabas|карабас/i.test(name)

// Слова, з яких не варто починати пошук («Акустичний концерт «Rock залежність»» → «Rock залежність»)
const GENERIC = /^(концерт|акустичний|сольний|великий|ювілейний|новорічний|різдвяний|вистава|шоу|тур|програма|вечір|show|live|the)$/i

/** Пошуковий запит з назви події: перша змістовна частина назви або текст у лапках. */
export function autoQuery(name: string): string {
  const quoted = name.match(/[«"“„]([^»"”“]{3,})[»"”“]/)?.[1]?.trim()
  const head = name.split(/[.«"“„(—–]|\s-\s|\//)[0].replace(/[`'’]/g, '’').trim()
  const meaningful = head.split(/\s+/).filter(w => w.length > 1 && !GENERIC.test(w))
  const q = meaningful.length ? head : quoted ?? name
  return q.replace(/\s+/g, ' ').slice(0, 100)
}

const MONTHS: [string, string][] = [
  ['січ', 'январ'], ['лют', 'феврал'], ['берез', 'март'], ['квіт', 'апрел'], ['трав', 'ма[яй]'], ['черв', 'июн'],
  ['лип', 'июл'], ['серп', 'август'], ['верес', 'сентябр'], ['жовт', 'октябр'], ['листопад', 'ноябр'], ['груд', 'декабр'],
]

/** Регулярний вираз для дати події: «25.11», «25/11», «25 листопада», «25-го ноября». */
function dateRe(iso: string) {
  const [, m, d] = iso.split('-').map(Number)
  const [ua, ru] = MONTHS[m - 1]
  return new RegExp(
    `(?<!\\d)0?${d}\\s*[./]\\s*0?${m}(?!\\d)|(?<!\\d)0?${d}(?:\\s*-?\\s*(?:го|е))?\\s+(?:${ua}|${ru})`,
    'iu',
  )
}

const RU_CITY: Record<string, string> = {
  'київ': 'киев', 'львів': 'львов', 'харків': 'харьков', 'дніпро': 'днепр', 'одеса': 'одесс', 'запоріжжя': 'запорож',
  'вінниця': 'винниц', 'миколаїв': 'николаев', 'кривий ріг': 'кривой рог', 'чернівці': 'черновц', 'рівне': 'ровно',
  'хмельницький': 'хмельниц', 'тернопіль': 'тернопол', 'івано-франківськ': 'ивано-франковск', 'луцьк': 'луцк',
  'черкаси': 'черкасс', 'чернігів': 'чернигов', 'біла церква': 'белая церков', 'кам’янське': 'каменск',
}

/** Основи назв міст події (у полі може бути кілька міст через кому). */
function cityStems(city: string | null): string[] {
  if (!city) return []
  const out: string[] = []
  for (const raw of city.toLowerCase().replace(/['`]/g, '’').split(/[,;/]/)) {
    const c = raw.trim()
    if (c.length < 3) continue
    out.push(c.length > 5 ? c.slice(0, c.length - 2) : c.slice(0, Math.max(3, c.length - 1)))
    if (RU_CITY[c]) out.push(RU_CITY[c])
  }
  return out
}

type AdRow = {
  id: string
  page_id?: string
  page_name?: string
  ad_creative_bodies?: string[]
  ad_creative_link_titles?: string[]
  ad_creative_link_captions?: string[]
  ad_creative_link_descriptions?: string[]
  ad_delivery_start_time?: string
  ad_delivery_stop_time?: string
  publisher_platforms?: string[]
}

class MetaError extends Error {}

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

  const body = await req.json().catch(() => ({}))
  const launchId = body.launch_id
  if (!Number.isInteger(launchId)) return json({ error: 'Потрібен launch_id' }, 400)
  const { data: launch } = await admin.from('launches').select('id, event_name, city, event_date').eq('id', launchId).maybeSingle()
  if (!launch) return json({ error: 'Запуск не знайдено' }, 404)

  const query = String(body.query ?? '').trim().slice(0, 100) || autoQuery(launch.event_name ?? '')
  if (!query) return json({ error: 'Немає назви події для пошуку' }, 400)

  const saveSearch = (row: Record<string, unknown>) =>
    admin.from('competitor_searches').upsert({ launch_id: launchId, query, searched_at: new Date().toISOString(), ...row })

  const params: Record<string, string> = {
    search_terms: query,
    ad_reached_countries: JSON.stringify(['UA']),
    ad_type: 'ALL',
    ad_active_status: 'ALL',
    fields: 'id,page_id,page_name,ad_creative_bodies,ad_creative_link_titles,ad_creative_link_captions,ad_creative_link_descriptions,ad_delivery_start_time,ad_delivery_stop_time,publisher_platforms',
    limit: '100',
    access_token: token,
  }
  if (launch.event_date) {
    const ev = Date.parse(launch.event_date)
    params.ad_delivery_date_min = new Date(ev - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10)
    const today = new Date().toISOString().slice(0, 10)
    params.ad_delivery_date_max = launch.event_date < today ? launch.event_date : today
  }

  const fetchAll = async (searchType: string) => {
    const out: AdRow[] = []
    let next: string | null = `${GRAPH}/ads_archive?${new URLSearchParams({ ...params, search_type: searchType })}`
    for (let page = 0; next && page < MAX_PAGES; page++) {
      const res = await fetch(next)
      const data = await res.json()
      if (!res.ok) {
        if (data?.error?.code === 190) throw new MetaError('Токен Meta недійсний або прострочений — оновіть секрет META_ACCESS_TOKEN')
        throw new MetaError(data?.error?.error_user_msg ?? data?.error?.message ?? `HTTP ${res.status}`)
      }
      out.push(...(data.data ?? []))
      next = data.paging?.next ?? null
    }
    return out
  }

  // Meta шукає і в прихованому тексті (написи на картинках, субтитри відео), тож у видачу потрапляє
  // реклама, де нашої події немає. Лишаємо тільки оголошення, у тексті чи назві сторінки яких є
  // кожне змістовне слово запиту (за основою слова, щоб «відьма» знаходило й «відьми»).
  const norm = (t: string) => t.toLowerCase().replace(/[`'ʼ’]/g, '’').replace(/ё/g, 'е')
  const stems = norm(query).split(/[^\p{L}\p{N}’-]+/u)
    .filter(w => w.length > 2 && !GENERIC.test(w))
    .map(w => (w.length > 5 ? w.slice(0, w.length - 2) : w))
  // Усі слова мають бути в одному тексті (разом з назвою сторінки), а не розкидані по різних варіантах
  const relevant = (a: AdRow) =>
    [...(a.ad_creative_bodies ?? []), ...(a.ad_creative_link_titles ?? []),
      ...(a.ad_creative_link_captions ?? []), ...(a.ad_creative_link_descriptions ?? [])]
      .some(t => { const hay = norm(`${a.page_name ?? ''} ${t ?? ''}`); return stems.every(w => hay.includes(w)) })

  // Збіг назви ще не означає подію (напр., бомбер «Конотопська відьма»): потрібна ознака заходу/квитків
  const EVENT_RE = /квит|білет|билет|ticket|вистав|спектакл|концерт|concert|театр|theat|сцен[іиау]|гастрол|турне|афіш|шоу|show|стендап|stand-?up|фестив|festiv|прем[’']?єр|прем[’']?ьер|філармон|filarmon|оркестр|orchestr|свічках|candlelight|бронюй/i
  const isEvent = (a: AdRow) => EVENT_RE.test([a.page_name, ...(a.ad_creative_bodies ?? []), ...(a.ad_creative_link_titles ?? []),
    ...(a.ad_creative_link_captions ?? []), ...(a.ad_creative_link_descriptions ?? [])].join(' '))

  let ads: AdRow[] = []
  let exact = true
  try {
    // Спершу точна фраза, якщо нічого — усі слова в будь-якому порядку
    ads = (await fetchAll('KEYWORD_EXACT_PHRASE')).filter(a => relevant(a) && isEvent(a))
    if (!ads.some(a => !isOwn(a.page_id ?? '', a.page_name ?? ''))) {
      exact = false
      ads = (await fetchAll('KEYWORD_UNORDERED')).filter(a => relevant(a) && isEvent(a))
    }
  } catch (e) {
    const msg = (e as Error).message
    await saveSearch({ error: msg })
    return json({ ok: false, error: msg })
  }

  const dre = launch.event_date ? dateRe(launch.event_date) : null
  const cityS = cityStems(launch.city)
  const others = ads.filter(a => !isOwn(a.page_id ?? '', a.page_name ?? ''))
  const rows = others
    .map(a => {
      // У динамічних креативах кілька варіантів тексту — показуємо той, де згадано подію
      const score = (t: string) => stems.filter(w => norm(t).includes(w)).length
      const hit = (list?: string[]) =>
        (list ?? []).filter(Boolean).reduce<string | null>((best, t) => (best === null || score(t) > score(best) ? t : best), null)
      const title = hit(a.ad_creative_link_titles)
      const text = [
        ...(a.ad_creative_bodies ?? []), ...(a.ad_creative_link_titles ?? []),
        ...(a.ad_creative_link_captions ?? []), ...(a.ad_creative_link_descriptions ?? []),
      ].join('\n')
      const low = text.toLowerCase().replace(/['`]/g, '’')
      return {
        launch_id: launchId,
        ad_id: a.id,
        page_id: a.page_id ?? null,
        page_name: a.page_name ?? null,
        title,
        body: (hit(a.ad_creative_bodies) ?? '').slice(0, 1500) || null,
        start_time: a.ad_delivery_start_time ?? null,
        stop_time: a.ad_delivery_stop_time ?? null,
        // ad_snapshot_url з API містить токен доступу — зберігаємо лише публічне посилання бібліотеки
        snapshot_url: `https://www.facebook.com/ads/library/?id=${a.id}`,
        platforms: a.publisher_platforms ?? null,
        date_match: !!dre && dre.test(text),
        city_match: cityS.some(s => low.includes(s)),
      }
    })
    // Спершу оголошення, що згадують дату концерту, далі — місто, далі решта
    .sort((a, b) => Number(b.date_match) - Number(a.date_match) || Number(b.city_match) - Number(a.city_match))
    .slice(0, MAX_SAVED)

  const { error: delErr } = await admin.from('competitor_ads').delete().eq('launch_id', launchId)
  if (delErr) return json({ error: delErr.message }, 500)
  if (rows.length) {
    const { error: insErr } = await admin.from('competitor_ads').insert(rows)
    if (insErr) return json({ error: insErr.message }, 500)
  }
  const matched = rows.filter(r => r.date_match).length
  await saveSearch({ found: others.length, matched, error: null })
  return json({ ok: true, query, exact, found: others.length, saved: rows.length, matched })
})
