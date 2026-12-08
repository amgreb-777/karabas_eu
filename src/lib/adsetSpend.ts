import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

export type AdsetSpend = {
  day: string
  adset_id: string
  account_id: string
  adset_name: string | null
  campaign_name: string | null
  spend: number
}

type State = { month: string | null; rows: AdsetSpend[] | null; since: string | null; until: string | null; loading: boolean; error: string | null }

/** Витрати по групах оголошень по днях за календарні тижні (пн–нд), що перетинають місяць «YYYY-MM». */
export function useAdsetSpend(month: string | null) {
  const [state, setState] = useState<State>({ month, rows: null, since: null, until: null, loading: !!month, error: null })

  useEffect(() => {
    let alive = true
    setState({ month, rows: null, since: null, until: null, loading: !!month, error: null })
    if (!month) return
    ;(async () => {
      const { data, error } = await supabase.functions.invoke('adset-spend', { body: { month } })
      if (!alive) return
      if (error || data?.ok === false) {
        setState(s => ({ ...s, loading: false, error: data?.error ?? error?.message ?? 'Не вдалося отримати дані з Meta' }))
        return
      }
      const rows = ((data?.rows ?? []) as AdsetSpend[]).map(r => ({ ...r, spend: Number(r.spend) }))
      setState({ month, rows, since: data?.since ?? null, until: data?.until ?? null, loading: false, error: null })
    })()
    return () => { alive = false }
  }, [month])

  return state.month === month ? state : { month, rows: null, since: null, until: null, loading: !!month, error: null }
}
