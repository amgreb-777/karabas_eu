import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import type { Launch, LaunchDraft } from '../types'
import { displayCurrency, toDisplay, useMoneyVersion } from './money'

const PAGE = 1000

export function useLaunches(enabled: boolean) {
  const [rows, setRows] = useState<Launch[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const all: Launch[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('launches')
        .select('*')
        .order('row_no', { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) {
        setError(error.message)
        break
      }
      all.push(...(data as Launch[]))
      if (!data || data.length < PAGE) break
    }
    setRows(all)
    setLoading(false)
  }, [])

  useEffect(() => {
    if (!enabled) return
    load()
    // Живе оновлення: зміни колег одразу з'являються в таблиці
    const ch = supabase
      .channel('launches-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'launches' }, payload => {
        setRows(prev => {
          if (payload.eventType === 'DELETE') return prev.filter(r => r.id !== (payload.old as Launch).id)
          const row = payload.new as Launch
          const i = prev.findIndex(r => r.id === row.id)
          if (i === -1) return [...prev, row]
          const next = prev.slice()
          next[i] = row
          return next
        })
      })
      .subscribe()
    return () => {
      supabase.removeChannel(ch)
    }
  }, [enabled, load])

  const update = useCallback(async (id: number, patch: LaunchDraft) => {
    let before: Launch | undefined
    setRows(prev => prev.map(r => (r.id === id ? ((before = r), { ...r, ...patch } as Launch) : r)))
    const { data, error } = await supabase.from('launches').update(patch).eq('id', id).select().single()
    if (error) {
      if (before) setRows(prev => prev.map(r => (r.id === id ? before! : r)))
      throw error
    }
    setRows(prev => prev.map(r => (r.id === id ? (data as Launch) : r)))
    return data as Launch
  }, [])

  const create = useCallback(async (draft: LaunchDraft) => {
    const { data, error } = await supabase.from('launches').insert(draft).select().single()
    if (error) throw error
    setRows(prev => (prev.some(r => r.id === data.id) ? prev : [...prev, data as Launch]))
    return data as Launch
  }, [])

  const remove = useCallback(async (id: number) => {
    const { error } = await supabase.from('launches').delete().eq('id', id)
    if (error) throw error
    setRows(prev => prev.filter(r => r.id !== id))
  }, [])

  // Суми — у вибраній валюті показу (перераховуються при перемиканні валюти й завантаженні курсів)
  const money = useMoneyVersion()
  const shown = useMemo(() => {
    void money
    const disp = displayCurrency()
    return rows.map(r => toDisplay(r, disp))
  }, [rows, money])

  return { rows: shown, loading, error, reload: load, update, create, remove }
}
