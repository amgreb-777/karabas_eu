import type { Launch } from '../types'
import { metaRunning, showEnd } from '../lib/metaStatus'
import { todayISO } from '../lib/format'

/** Тонка смужка-інфобар під значенням у клітинці таблиці: частка від 0 до 1 (більше 1 — обрізається, тон «over»). */
export function InfoBar({ ratio, tone, label }: { ratio: number; tone?: 'over' | 'done' | 'good'; label: string }) {
  const pct = Math.max(0, Math.min(1, ratio)) * 100
  return (
    <span className={'ibar' + (tone ? ' ' + tone : '')} role="img" aria-label={label}>
      <span style={{ width: `${pct > 0 ? Math.max(pct, 3) : 0}%` }} />
    </span>
  )
}

const DAY = 86_400_000
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY)

/** Бюджет запуску для порівняння з витратами: загальний або добовий × дні показів (від першого показу/старту до кінця). */
export function budgetOf(r: Launch): { amount: number; derived: boolean; days?: number } | null {
  if (r.total_budget) return { amount: r.total_budget, derived: false }
  if (!r.daily_budget) return null
  const from = r.first_impression_date ?? r.start_date
  const end = showEnd(r).date ?? (metaRunning(r) ? null : r.last_impression_date)
  if (!from || !end) return null
  const days = daysBetween(from, end) + 1
  return days > 0 ? { amount: r.daily_budget * days, derived: true, days } : null
}

/** Прогрес періоду показів: скільки днів минуло з першого показу до кінця (планового або фактичного). */
export function flight(r: Launch): { done: number; total: number } | null {
  const e = showEnd(r)
  if (!r.first_impression_date || !e.date) return null
  const total = daysBetween(r.first_impression_date, e.date) + 1
  if (total <= 0) return null
  const today = e.plan ? todayISO() : e.date
  const done = Math.max(0, Math.min(total, daysBetween(r.first_impression_date, today) + 1))
  return { done, total }
}
