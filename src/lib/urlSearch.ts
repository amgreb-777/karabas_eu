// Пошук запуску за посиланням на подію. Те саме посилання буває записане по-різному:
// http/https, www., мітка мови (/ua/, /ru/, /en/), /order/ у кінці, ?utm…, слеш у кінці, інший піддомен karabas.com
// (kiev / kyiv / місто). Тому порівнюємо нормалізовані адреси, а для karabas.com — ще й назву події з адреси (slug).

const LANG = new Set(['ua', 'uk', 'ru', 'en'])

/** Схоже на посилання: є протокол, www. або домен зі шляхом («kyiv.karabas.com/…»). */
export function looksLikeUrl(s: string): boolean {
  const t = s.trim()
  return /^(https?:\/\/|www\.)/i.test(t) || /^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*/i.test(t) || /karabas\.com/i.test(t)
}

function safeDecode(s: string) {
  try { return decodeURI(s) } catch { return s }
}

/** Розбір адреси: хост без www і шлях без мітки мови, /order, міток utm і слешів по краях. */
function parts(u: string): { host: string; segs: string[] } {
  const t = safeDecode(u.trim().toLowerCase())
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^www\./, '')
    .replace(/#.*$/, '')
  const [path, query = ''] = t.split('?')
  const [host, ...rest] = path.split('/')
  const segs = rest.filter(Boolean).filter((x, i) => !(i === 0 && LANG.has(x)))
  if (segs[segs.length - 1] === 'order') segs.pop()
  // Параметри важливі лише поза karabas.com (facebook.com/story.php?story_fbid=…); мітки utm/fbclid відкидаємо
  const params = /(^|\.)karabas\.com$/.test(host) ? '' : query.split('&').filter(p => p && !/^(utm_|fbclid|gclid|igsh)/.test(p)).join('&')
  if (params) segs.push('?' + params)
  return { host, segs }
}

/** Нормалізована адреса: «kyiv.karabas.com/epoch-of-rock-3». */
export function urlKey(u: string | null | undefined): string {
  if (!u) return ''
  const { host, segs } = parts(u)
  return [host, ...segs].join('/')
}

/** Назва події в адресі karabas.com («epoch-of-rock-3»); для інших сайтів — порожньо. */
export function karabasSlug(u: string | null | undefined): string {
  if (!u) return ''
  const { host, segs } = parts(u)
  return /(^|\.)karabas\.com$/.test(host) && segs.length ? segs[segs.length - 1] : ''
}

/** Чи підходить посилання запуску під пошуковий запит-посилання (повне або частина адреси). */
export function urlMatches(eventUrl: string | null | undefined, needle: string): boolean {
  if (!eventUrl) return false
  const n = urlKey(needle)
  if (!n) return false
  const k = urlKey(eventUrl)
  if (k.includes(n)) return true
  // Той самий захід на karabas.com з іншим піддоменом або міткою мови
  const slug = karabasSlug(needle)
  return !!slug && slug === karabasSlug(eventUrl)
}
