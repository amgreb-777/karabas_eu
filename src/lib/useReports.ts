import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { baseCurrency, withSymbol } from './money'
import type { LaunchReport } from '../types'
import { logActivity } from './activity'

const PAGE = 1000
const BUCKET = 'reports'
const COLS = 'id,launch_id,file_name,storage_path,mime_type,size_bytes,period_start,period_end,ongoing,spent_usd,is_mobile,created_at'

/** Найсвіжіший повний (не мобільний) звіт — першим. */
function byRelevance(a: LaunchReport, b: LaunchReport) {
  if (a.is_mobile !== b.is_mobile) return a.is_mobile ? 1 : -1
  const pe = (b.period_end ?? '').localeCompare(a.period_end ?? '')
  if (pe) return pe
  return b.created_at.localeCompare(a.created_at)
}

export function useReports(enabled: boolean) {
  const [reports, setReports] = useState<LaunchReport[]>([])

  const load = useCallback(async () => {
    const all: LaunchReport[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from('launch_reports').select(COLS).order('id').range(from, from + PAGE - 1)
      if (error) break
      all.push(...(data as LaunchReport[]))
      if (!data || data.length < PAGE) break
    }
    setReports(all)
  }, [])

  useEffect(() => {
    if (!enabled) return
    load()
    const ch = supabase
      .channel('reports-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'launch_reports' }, payload => {
        setReports(prev => {
          if (payload.eventType === 'DELETE') return prev.filter(r => r.id !== (payload.old as LaunchReport).id)
          const row = payload.new as LaunchReport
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

  const byLaunch = useMemo(() => {
    const m = new Map<number, LaunchReport[]>()
    for (const r of reports) {
      if (r.launch_id == null) continue
      const list = m.get(r.launch_id)
      if (list) list.push(r)
      else m.set(r.launch_id, [r])
    }
    for (const list of m.values()) list.sort(byRelevance)
    return m
  }, [reports])

  const upload = useCallback(async (launchId: number, file: File) => {
    const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png'
    const path = `launch/${launchId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
    const type = file.type || 'image/png'
    const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: type })
    if (up.error) throw up.error
    const { data, error } = await supabase
      .from('launch_reports')
      .insert({ launch_id: launchId, file_name: file.name, storage_path: path, mime_type: type, size_bytes: file.size })
      .select(COLS)
      .single()
    if (error) {
      await supabase.storage.from(BUCKET).remove([path])
      throw error
    }
    setReports(prev => (prev.some(r => r.id === data.id) ? prev : [...prev, data as LaunchReport]))
    return data as LaunchReport
  }, [])

  const removeReport = useCallback(async (rep: LaunchReport) => {
    const { error } = await supabase.from('launch_reports').delete().eq('id', rep.id)
    if (error) throw error
    await supabase.storage.from(BUCKET).remove([rep.storage_path])
    setReports(prev => prev.filter(r => r.id !== rep.id))
  }, [])

  return { reports, byLaunch, upload, removeReport }
}

export type ReportsApi = ReturnType<typeof useReports>

export async function downloadReport(rep: LaunchReport) {
  const { data, error } = await supabase.storage.from(BUCKET).download(rep.storage_path)
  if (error || !data) throw error ?? new Error('Не вдалося завантажити файл')
  logActivity('report.download', rep.launch_id, { file_name: rep.file_name, report_id: rep.id })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(data)
  a.download = rep.file_name
  document.body.appendChild(a)
  a.click()
  a.parentNode?.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}

export async function openReport(rep: LaunchReport) {
  // Вікно відкриваємо до await, інакше мобільні браузери блокують popup
  const win = window.open('', '_blank')
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(rep.storage_path, 300)
  if (error || !data) {
    win?.close()
    throw error ?? new Error('Не вдалося відкрити файл')
  }
  logActivity('report.view', rep.launch_id, { file_name: rep.file_name, report_id: rep.id })
  if (win) win.location.href = data.signedUrl
  else window.location.href = data.signedUrl
}

export function reportLabel(r: LaunchReport) {
  const fmt = (d: string | null) => (d ? d.slice(8, 10) + '.' + d.slice(5, 7) : '…')
  const parts: string[] = []
  if (r.period_start || r.period_end) parts.push(`${fmt(r.period_start)}–${fmt(r.period_end)}${r.ongoing ? ' (триває)' : ''}`)
  if (r.spent_usd != null) parts.push(withSymbol(Number(r.spent_usd).toFixed(2), baseCurrency())) // сума зі скріну — у валюті кабінету
  if (r.is_mobile) parts.push('моб.')
  return parts.join(' · ') || r.file_name
}

/** Підпис звіту в списку; однакові підписи розрізняємо часом додавання. */
export function uniqueLabel(list: LaunchReport[], i: number) {
  const label = reportLabel(list[i])
  if (list.filter(r => reportLabel(r) === label).length < 2) return label
  const d = new Date(list[i].created_at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${label} · дод. ${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`
}
