import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabase'
import type { Launch } from '../types'

/** Картка запуску доступна для таблиці 2026 року з датою старту РК від 01.09.2026. */
export const CARD_FROM = '2026-09-01'
export const hasCard = (l: Pick<Launch, 'year' | 'start_date'>) => l.year === 2026 && !!l.start_date && l.start_date >= CARD_FROM
export const cardHref = (id: number) => `#launch/${id}`

export interface LaunchStats {
  launch_id: number
  adset_id: string | null
  adset_name: string | null
  adset_status: string | null
  adset_start: string | null
  adset_end: string | null
  spend: number | null
  impressions: number | null
  reach: number | null
  link_clicks: number | null
  purchases: number | null
  error: string | null
  synced_at: string
}

export interface DailyStat {
  day: string
  spend: number
  impressions: number
  reach: number
  link_clicks: number
  purchases: number
}

export interface CompetitorSearch {
  query: string
  found: number
  matched: number
  error: string | null
  searched_at: string
}

export interface CompetitorAd {
  ad_id: string
  page_id: string | null
  page_name: string | null
  title: string | null
  body: string | null
  start_time: string | null
  stop_time: string | null
  snapshot_url: string | null
  platforms: string[] | null
  date_match: boolean
  city_match: boolean
}

const STALE_MS = 3 * 3600_000 // статистику з Meta оновлюємо автоматично, якщо вона старша за 3 год

async function invoke(name: string, body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (error) {
    let msg = error.message
    try {
      msg = (await (error as { context?: Response }).context?.json())?.error ?? msg
    } catch { /* тіло без JSON */ }
    throw new Error(msg)
  }
  if (data && data.ok === false && data.error) throw new Error(data.error)
  return data
}

/** Дані картки: статистика з Meta (кеш у базі + автооновлення) і реклама конкурентів. */
export function useLaunchCard(launch: Launch | undefined) {
  const id = launch?.id
  const [stats, setStats] = useState<LaunchStats | null>(null)
  const [daily, setDaily] = useState<DailyStat[]>([])
  const [search, setSearch] = useState<CompetitorSearch | null>(null)
  const [ads, setAds] = useState<CompetitorAd[]>([])
  const [loaded, setLoaded] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [searching, setSearching] = useState(false)
  const [statsErr, setStatsErr] = useState<string | null>(null)
  const [searchErr, setSearchErr] = useState<string | null>(null)

  const loadStats = useCallback(async () => {
    if (!id) return null
    const [s, d] = await Promise.all([
      supabase.from('launch_stats').select('*').eq('launch_id', id).maybeSingle(),
      supabase.from('launch_daily_stats').select('day,spend,impressions,reach,link_clicks,purchases').eq('launch_id', id).order('day'),
    ])
    const st = (s.data as LaunchStats | null) ?? null
    setStats(st)
    setDaily(((d.data as DailyStat[] | null) ?? []).map(r => ({ ...r, spend: Number(r.spend) })))
    return st
  }, [id])

  const loadAds = useCallback(async () => {
    if (!id) return null
    const [s, a] = await Promise.all([
      supabase.from('competitor_searches').select('query,found,matched,error,searched_at').eq('launch_id', id).maybeSingle(),
      supabase.from('competitor_ads').select('*').eq('launch_id', id).order('start_time', { ascending: true }),
    ])
    const se = (s.data as CompetitorSearch | null) ?? null
    setSearch(se)
    setAds((a.data as CompetitorAd[] | null) ?? [])
    return se
  }, [id])

  const refreshStats = useCallback(async () => {
    if (!id) return
    setSyncing(true)
    setStatsErr(null)
    try {
      await invoke('launch-stats', { launch_id: id })
    } catch (e) {
      setStatsErr((e as Error).message)
    } finally {
      await loadStats()
      setSyncing(false)
    }
  }, [id, loadStats])

  const runSearch = useCallback(async (query?: string) => {
    if (!id) return
    setSearching(true)
    setSearchErr(null)
    try {
      await invoke('competitor-ads', { launch_id: id, ...(query ? { query } : {}) })
    } catch (e) {
      setSearchErr((e as Error).message)
    } finally {
      await loadAds()
      setSearching(false)
    }
  }, [id, loadAds])

  useEffect(() => {
    if (!id) return
    let alive = true
    setLoaded(false)
    setStats(null); setDaily([]); setSearch(null); setAds([]); setStatsErr(null); setSearchErr(null)
    Promise.all([loadStats(), loadAds()]).then(([st, se]) => {
      if (!alive) return
      setLoaded(true)
      const stale = !st || Date.now() - new Date(st.synced_at).getTime() > STALE_MS
      if (stale && launch?.adset_id) refreshStats()
      if (!se) runSearch()
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  return { stats, daily, search, ads, loaded, syncing, searching, statsErr, searchErr, refreshStats, runSearch }
}

/** Рядки без показів на краях (Meta інколи повертає нулі після зупинки) відкидаємо. */
export function activeDays(rows: DailyStat[]): DailyStat[] {
  const first = rows.findIndex(r => r.impressions > 0 || r.spend > 0)
  if (first < 0) return []
  let last = rows.length - 1
  while (last > first && !(rows[last].impressions > 0 || rows[last].spend > 0)) last--
  return rows.slice(first, last + 1)
}

/** Дні між першим і останнім днем з показами, без пропусків (дні без показів — нулі). */
export function fillDays(all: DailyStat[]): DailyStat[] {
  const rows = activeDays(all)
  if (!rows.length) return []
  const byDay = new Map(rows.map(r => [r.day, r]))
  const out: DailyStat[] = []
  const end = new Date(rows[rows.length - 1].day + 'T00:00:00Z')
  for (let d = new Date(rows[0].day + 'T00:00:00Z'); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const key = d.toISOString().slice(0, 10)
    out.push(byDay.get(key) ?? { day: key, spend: 0, impressions: 0, reach: 0, link_clicks: 0, purchases: 0 })
  }
  return out
}
