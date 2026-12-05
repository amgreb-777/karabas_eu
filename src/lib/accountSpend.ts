import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

export type AccountSpend = { account_id: string; day: string; account_name: string | null; spend: number; currency: string | null; synced_at: string }

/** Порядок і підписи кабінетів: 1 — Karabas, 2 — AdsKarabas. */
export const ACCOUNT_ORDER = ['2561727168288', '1065768749678462']

/** Витрати за вчора по кабінетах Meta (функція account-spend, кеш у базі на 30 хв). */
export function useAccountSpend() {
  const [rows, setRows] = useState<AccountSpend[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      // Спершу показуємо збережене, потім — актуальне з Meta
      const { data: saved } = await supabase.from('account_spend').select('*').order('day', { ascending: false }).limit(ACCOUNT_ORDER.length)
      if (alive && saved?.length) setRows(saved.filter(r => r.day === saved[0].day) as AccountSpend[])
      const { data, error: err } = await supabase.functions.invoke('account-spend', { body: {} })
      if (!alive) return
      if (err || data?.ok === false) setError(data?.error ?? err?.message ?? 'Не вдалося отримати витрати з Meta')
      else if (data?.rows) { setRows(data.rows as AccountSpend[]); setError(null) }
    })()
    return () => { alive = false }
  }, [])

  const sorted = rows ? [...rows].sort((a, b) => ACCOUNT_ORDER.indexOf(a.account_id) - ACCOUNT_ORDER.indexOf(b.account_id)) : null
  const total = sorted ? sorted.reduce((s, r) => s + Number(r.spend), 0) : null
  return { rows: sorted, total, day: sorted?.[0]?.day ?? null, error }
}
