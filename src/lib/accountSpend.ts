import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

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

/** Порядок кабінетів: 1 — Karabas, 2 — AdsKarabas. */
export const ACCOUNT_ORDER = ['2561727168288', '1065768749678462']
/** Перший місяць, за який Meta ще віддає статистику. */
export const FIRST_SPEND_MONTH = '2023-10'

/** Дата (YYYY-MM-DD) за київським часом із зсувом на days днів — як «день» у кабінетах Meta. */
export function kyivDay(days = 0) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 86400_000))
}

/** Наступний місяць (YYYY-MM-01) — межа «до» для вибірки за місяць. */
export function nextMonth(month: string) {
  const [y, m] = month.split('-').map(Number)
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
}

const byAccount = (a: AccountSpend, b: AccountSpend) => ACCOUNT_ORDER.indexOf(a.account_id) - ACCOUNT_ORDER.indexOf(b.account_id)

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

  const sorted = rows ? [...rows].sort(byAccount) : null
  const total = sorted ? sorted.reduce((s, r) => s + Number(r.spend), 0) : null
  return { rows: sorted, total, day: sorted?.[0]?.day ?? null, error }
}

/** Витрати, покази й кліки за посиланням по днях місяця (YYYY-MM) по кабінетах Meta. */
export function useDailySpend(month: string) {
  const [state, setState] = useState<{ month: string; rows: AccountSpend[] | null; loading: boolean; error: string | null }>({ month, rows: null, loading: true, error: null })

  useEffect(() => {
    let alive = true
    setState({ month, rows: null, loading: true, error: null })
    ;(async () => {
      const { data: saved } = await supabase.from('account_spend').select('*').gte('day', `${month}-01`).lt('day', nextMonth(month)).order('day')
      if (alive && saved?.length) setState(s => ({ ...s, rows: saved as AccountSpend[] }))
      try {
        const fresh = await invoke({ month })
        if (alive) setState({ month, rows: fresh, loading: false, error: null })
      } catch (e) {
        if (alive) setState(s => ({ ...s, loading: false, error: (e as Error).message }))
      }
    })()
    return () => { alive = false }
  }, [month])

  return state.month === month ? state : { month, rows: null, loading: true, error: null }
}
