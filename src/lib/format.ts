import type { Launch } from '../types'
import { kyivDate } from './metaStatus'
import { reservedOf, soldOf } from './tickets'

export const MONTHS_SHORT = ['січ', 'лют', 'бер', 'квіт', 'трав', 'черв', 'лип', 'серп', 'вер', 'жовт', 'лист', 'груд']
export const MONTHS_FULL = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень']

export function todayISO(): string {
  const d = new Date()
  const off = d.getTimezoneOffset()
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10)
}

export function fmtDate(iso: string | null | undefined, short = false): string {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return short ? `${d}.${m}` : `${d}.${m}.${y}`
}

/** Додаткова таблиця teatr.org веде власну нумерацію — показуємо її з префіксом «Т». */
export const TEATR_SOURCE = 'sheet_teatr'
export function launchNo(l: Pick<Launch, 'row_no' | 'source'>): string {
  return l.source === TEATR_SOURCE ? `Т${l.row_no}` : String(l.row_no)
}

/** Для запусків з таблиці teatr.org звіт не потрібен — вони не входять у метрики звітів. */
export function needsReport(l: Pick<Launch, 'source'>): boolean {
  return l.source !== TEATR_SOURCE
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function daysUntil(iso: string | null): number | null {
  if (!iso) return null
  const a = new Date(todayISO() + 'T00:00:00Z').getTime()
  const b = new Date(iso + 'T00:00:00Z').getTime()
  return Math.round((b - a) / 86400000)
}

export function monthKey(iso: string | null): string | null {
  return iso ? iso.slice(0, 7) : null
}

export function monthLabel(key: string, full = false): string {
  const [y, m] = key.split('-')
  const name = (full ? MONTHS_FULL : MONTHS_SHORT)[Number(m) - 1]
  if (full) return `${name} ${y}`
  return m === '01' ? `${name}'${y.slice(2)}` : name
}

const nf0 = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 })
const nf2 = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 })

export function fmtNum(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  return digits ? nf2.format(n) : nf0.format(n)
}

export function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  return '$' + nf2.format(n)
}

/** Сума в доларах завжди з центами: $518,40 (для звітів про зміни, де важлива точність). */
const nfCents = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function fmtUsdCents(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  return '$' + nfCents.format(n)
}

export function campaignName(l: Partial<Launch>): string {
  return [l.campaign_type ?? '', l.city ?? '', fmtDate(l.event_date ?? null).replace('—', ''), l.event_name ?? ''].join(' / ')
}

/** Рекламні кабінети: старі ID груп (13–14 цифр) — «Karabas», нові 18-значні 1202…0409 — другий кабінет. */
function adsAccount(id: string): [act: string, biz: string] | null {
  if (/^1202\d{14}$/.test(id)) return ['1065768749678462', '913433918767137']
  if (/^\d{13,14}$/.test(id)) return ['2561727168288', '1224174387620852']
  return null
}

/** Посилання на групу оголошень в Ads Manager; збережене — пріоритетніше, якщо воно на той самий ad set. */
export function adsManagerUrl(l: Pick<Launch, 'adset_id' | 'ads_manager_url'> | Partial<Launch>): string | null {
  const id = (l.adset_id ?? '').trim()
  const saved = (l.ads_manager_url ?? '').trim() || null
  if (saved && (!id || saved.includes(id))) return saved
  const acc = id ? adsAccount(id) : null
  if (!acc) return saved
  return (
    `https://adsmanager.facebook.com/adsmanager/manage/adsets?act=${acc[0]}&business_id=${acc[1]}` +
    `&date=2023-10-30_${todayISO()}%2Cmaximum&filter_set=SEARCH_BY_CAMPAIGN_IDS-STRING_SET%1EANY%1E%5B%22${id}%22%5D&selected_adset_ids=${id}`
  )
}

export function toCsv(rows: Launch[]): string {
  const cols: [string, (l: Launch) => unknown][] = [
    ['Рік', l => l.year],
    ['№', l => launchNo(l)],
    ['Таблиця', l => (l.source === TEATR_SOURCE ? 'teatr.org' : 'основна')],
    ['Тип РК', l => l.campaign_type],
    ['Задача на запуск', l => fmtDate(l.task_date)],
    ['Старт РК', l => fmtDate(l.start_date)],
    ['Дата події', l => fmtDate(l.event_date)],
    ['Час події', l => l.event_time ?? ''],
    ['Назва події', l => l.event_name],
    ['Місто', l => l.city],
    ['URL', l => l.event_url],
    ['Назва в рекламному кабінеті', l => campaignName(l)],
    ['ID групи (ad set)', l => l.adset_id],
    ['Ads Manager', l => adsManagerUrl(l)],
    ['Статус', l => l.status],
    ['Добовий бюджет', l => l.daily_budget],
    ['Загальний бюджет', l => l.total_budget],
    ['Бюджет (примітка)', l => l.budget_note],
    ['Примітка', l => l.note],
    ['Посилання на крео', l => l.creative_link],
    ['Запуск', l => (l.is_launched ? 'TRUE' : 'FALSE')],
    ['Звіт', l => (l.is_reported ? 'TRUE' : 'FALSE')],
    ['Завдання на запуск', l => l.brief],
    ['Текст', l => l.ad_text],
    ['Заголовок', l => l.headline],
    ['Статус групи у кабінеті META', l => l.meta_status],
    ['Посилання в оголошенні (Meta)', l => l.meta_ad_link],
    ['Перший день з показами', l => fmtDate(l.first_impression_date)],
    ['Останній день з показами', l => fmtDate(l.last_impression_date)],
    ['Планове завершення (Meta)', l => (l.adset_end ? fmtDate(kyivDate(l.adset_end)) : null)],
    ['Витрати META, $', l => l.spent_usd],
    ['Квитків продано, шт', l => soldOf(l)],
    ['У реалізації, шт', l => (l.tickets_sold != null ? reservedOf(l) : null)],
    ['Разом у звіті, шт', l => l.tickets_sold],
    ['Примітка Meta', l => l.meta_comment],
  ]
  const esc = (v: unknown) => {
    if (v === null || v === undefined || v === '—') return ''
    const s = String(v)
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  const lines = [cols.map(c => esc(c[0])).join(',')]
  for (const r of rows) lines.push(cols.map(c => esc(c[1](r))).join(','))
  return '﻿' + lines.join('\n')
}

export function download(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const blob = new Blob([text], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

const EVENT_TIME_SRC: Record<string, string> = {
  sheet: 'з таблиці teatr.org',
  site: 'зі сторінки події на karabas.com',
  sales: 'зі звіту продажів',
  manual: 'внесено вручну',
}
/** Підказка, звідки взято час події. */
export const eventTimeSource = (src: string | null | undefined) => (src ? EVENT_TIME_SRC[src] ?? src : '')
