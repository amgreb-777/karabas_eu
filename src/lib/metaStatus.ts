import type { Launch } from '../types'

const KYIV_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' })
/** Дата (YYYY-MM-DD) моменту часу за київським часом. */
export const kyivDate = (iso: string) => KYIV_DAY.format(new Date(iso))

export type MetaTone = 'on' | 'off' | 'warn'

// «Статус показа» з колонки «Статус групи у кабінеті META» → коротка українська мітка
const SHOW: Record<string, [string, MetaTone]> = {
  'Активно': ['активна', 'on'],
  'Обучение': ['навчання', 'on'],
  'Запланирована': ['запланована', 'on'],
  'На проверке': ['на перевірці', 'on'],
  'Выкл.': ['вимкнена', 'off'],
  'Завершена': ['завершена', 'off'],
  'Показ кампании прекращен': ['кампанія стоп', 'off'],
  'В архиве': ['в архіві', 'off'],
  'Удалено': ['видалена', 'off'],
  'Ошибка': ['помилка', 'warn'],
  'Отклонено': ['відхилена', 'warn'],
}

/** Коротка мітка статусу групи в Meta для таблиці. */
export function metaShort(text: string | null): { label: string; tone: MetaTone } | null {
  if (!text) return null
  if (text.startsWith('Не знайдено')) return { label: 'не знайдено', tone: 'warn' }
  const m = /Статус показа:\s*([^)]+)\)/.exec(text)
  const hit = m && SHOW[m[1].trim()]
  if (hit) return { label: hit[0], tone: hit[1] }
  return { label: (m?.[1] ?? text).toLowerCase(), tone: text.startsWith('Активна') ? 'on' : 'off' }
}

/** Група в Meta зараз показується (або чекає старту / перевірки). */
export const metaRunning = (l: Pick<Launch, 'meta_status'>) => !!l.meta_status?.startsWith('Активна')

/**
 * Кінець показів: для групи, що ще показується, — планове завершення з розкладу Meta (plan),
 * для зупиненої — останній день з показами.
 */
export function showEnd(l: Pick<Launch, 'meta_status' | 'adset_end' | 'last_impression_date'>): { date: string | null; plan: boolean } {
  if (metaRunning(l)) return { date: l.adset_end ? kyivDate(l.adset_end) : null, plan: true }
  return { date: l.last_impression_date, plan: false }
}
