import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { accountFor, adAccountsNow } from './accounts'
import { convert, displayCurrency, useMoneyVersion } from './money'

export type AccountSpend = {
  account_id: string
  day: string
  account_name: string | null
  spend: number
  impressions: number
  link_clicks: number
  currency: string | null
  synced_at: string
}


/** Дата (YYYY-MM-DD) за київським часом із зсувом на days днів — як «день» у кабінетах Meta. */
export function kyivDay(days = 0) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 86400_000))
}

/** Наступний місяць (YYYY-MM-01) — межа «до» для вибірки за місяць. */
export function nextMonth(month: string) {
  const [y, m] = month.split('-').map(Number)
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
}

/** Порядок кабінетів — як у «Налаштуваннях»; невідомі — в кінці. */
const rank = (id: string) => {
  const i = (adAccountsNow() ?? []).findIndex(a => a.id === id)
  return i < 0 ? 999 : i
}
/** Витрати у валюті показу (за курсом НБУ на день витрат); spend_native — у валюті кабінету. */
export type ShownSpend = AccountSpend & { spend_native: number; currency_native: string }
function toShown(rows: AccountSpend[] | null): ShownSpend[] | null {
  if (!rows) return null
  const disp = displayCurrency()
  return rows.map(r => {
    const cur = r.currency || accountFor('', r.account_id)?.currency || disp
    const n = Number(r.spend)
    return { ...r, spend: convert(n, cur, r.day, disp), spend_native: n, currency_native: cur }
  })
}
function useShown(rows: AccountSpend[] | null): ShownSpend[] | null {
  const money = useMoneyVersion()
  return useMemo(() => { void money; return toShown(rows) }, [rows, money])
}

const byAccount = (a: AccountSpend, b: AccountSpend) => rank(a.account_id) - rank(b.account_id) || a.account_id.localeCompare(b.account_id)

async function invoke(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('account-spend', { body })
  if (error || data?.ok === false) throw new Error(data?.error ?? error?.message ?? 'Не вдалося отримати дані з Meta')
  return (data?.rows ?? []) as AccountSpend[]
}

/** Витрати за вчора по кабінетах Meta (кеш у базі на 30 хв). */
export function useAccountSpend() {
  const [rows, setRows] = useState<AccountSpend[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const day = kyivDay(-1)
    ;(async () => {
      // Спершу показуємо збережене, потім — актуальне з Meta
      const { data: saved } = await supabase.from('account_spend').select('*').eq('day', day)
      if (alive && saved?.length) setRows(saved as AccountSpend[])
      try {
        const fresh = await invoke({})
        if (alive) { setRows(fresh); setError(null) }
      } catch (e) {
        if (alive) setError((e as Error).message)
      }
    })()
    return () => { alive = false }
  }, [])

  const shown = useShown(rows)
  const sorted = shown ? [...shown].sort(byAccount) : null
  const total = sorted ? sorted.reduce((s, r) => s + Number(r.spend), 0) : null
  return { rows: sorted, total, day: sorted?.[0]?.day ?? null, error }
}

/** Межі періоду: місяць «YYYY-MM» або рік «YYYY» → [перший день, перший день наступного). */
export function periodBounds(period: string): [string, string] {
  if (/^\d{4}$/.test(period)) return [`${period}-01-01`, `${Number(period) + 1}-01-01`]
  return [`${period}-01`, nextMonth(period)]
}

/** Витрати, покази й кліки за посиланням по днях за місяць («YYYY-MM») або рік («YYYY») по кабінетах Meta.
 *  period = null — нічого не завантажувати (порівняння вимкнене). */
export function useDailySpend(period: string | null) {
  type S = { period: string | null; rows: AccountSpend[] | null; loading: boolean; error: string | null }
  const [state, setState] = useState<S>({ period, rows: null, loading: !!period, error: null })

  useEffect(() => {
    let alive = true
    setState({ period, rows: null, loading: !!period, error: null })
    if (!period) return
    ;(async () => {
      const [from, to] = periodBounds(period)
      const { data: saved } = await supabase.from('account_spend').select('*').gte('day', from).lt('day', to).order('day').limit(2000)
      if (alive && saved?.length) setState(s => ({ ...s, rows: saved as AccountSpend[] }))
      try {
        const fresh = await invoke(period.length === 4 ? { year: period } : { month: period })
        if (alive) setState({ period, rows: fresh, loading: false, error: null })
      } catch (e) {
        if (alive) setState(s => ({ ...s, loading: false, error: (e as Error).message }))
      }
    })()
    return () => { alive = false }
  }, [period])

  const cur = state.period === period ? state : { period, rows: null, loading: !!period, error: null }
  const rows = useShown(cur.rows)
  return { ...cur, rows }
}
