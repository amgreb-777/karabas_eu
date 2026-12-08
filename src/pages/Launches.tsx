import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase'
import type { Launch, LaunchDraft } from '../types'
import { metaShort, showEnd } from '../lib/metaStatus'
import { adsManagerUrl, daysUntil, download, fmtDate, fmtDateTime, fmtNum, fmtUsd, launchNo, monthKey, monthLabel, needsReport, TEATR_SOURCE, toCsv, todayISO } from '../lib/format'
import { Icon } from '../components/Icon'
import LaunchEditor from '../components/LaunchEditor'
import ReportButton from '../components/ReportButton'
import type { ReportsApi } from '../lib/useReports'
import { logActivity, type SpendReport, type SyncReport } from '../lib/activity'
import SpendReportDialog from '../components/SpendReport'
import SyncReportDialog from '../components/SyncReport'
import { cardHref, hasCard } from '../lib/launchCard'

type SortKey = 'row_no' | 'event_date' | 'start_date' | 'city' | 'event_name' | 'campaign_type' | 'daily_budget' | 'total_budget' | 'spent_usd' | 'tickets_sold' | 'status'
  | 'meta_status' | 'first_impression_date' | 'show_end'
type Period = 'all' | 'upcoming' | 'past'

/** Розділ «Запуски» показує лише таблицю цього року (попередні роки — на дашборді). */
export const LAUNCHES_YEAR = 2026

/** Перехід з дашборду: відкрити конкретний запуск або таблицю з готовими фільтрами. */
export interface LaunchesIntent {
  openId?: number
  status?: string
  period?: Period
  flag?: '' | 'not_launched' | 'not_reported'
}

interface Props {
  rows: Launch[]
  loading: boolean
  canEdit: boolean
  update: (id: number, p: LaunchDraft) => Promise<Launch>
  create: (d: LaunchDraft) => Promise<Launch>
  remove: (id: number) => Promise<void>
  reports: ReportsApi
  reload?: () => Promise<void> | void
  intent?: LaunchesIntent | null
}

const PAGE_SIZES = [25, 50, 100, 200]

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem('launches-prefs') || '{}')
  } catch {
    return {}
  }
}

export default function Launches({ rows: allRows, loading, canEdit, update, create, remove, reports, reload, intent }: Props) {
  const rows = useMemo(() => allRows.filter(r => r.year === LAUNCHES_YEAR), [allRows])
  const [syncing, setSyncing] = useState(false)
  const [spendReport, setSpendReport] = useState<SpendReport | null>(null)
  const [sheetSync, setSheetSync] = useState(false)
  const [syncReport, setSyncReport] = useState<SyncReport | null>(null)
  const [salesSync, setSalesSync] = useState(false)
  const lastSales = useMemo(() => rows.reduce<string | null>((m, r) => (r.tickets_synced_at && (!m || r.tickets_synced_at > m) ? r.tickets_synced_at : m), null), [rows])
  const lastSync = useMemo(() => rows.reduce<string | null>((m, r) => (r.spent_synced_at && (!m || r.spent_synced_at > m) ? r.spent_synced_at : m), null), [rows])
  const prefs = useMemo(loadPrefs, [])
  const [q, setQ] = useState('')
  const year = String(LAUNCHES_YEAR)
  const [status, setStatus] = useState<string>(intent?.status ?? (intent?.openId ? '' : prefs.status ?? ''))
  const [type, setType] = useState<string>(prefs.type ?? '')
  const [city, setCity] = useState<string>('')
  const [src, setSrc] = useState<'' | 'main' | 'teatr'>(intent?.openId || intent?.flag !== undefined ? '' : prefs.src ?? '')
  const [month, setMonth] = useState<string>('')
  const [startMonth, setStartMonth] = useState<string>('')
  const [hasRep, setHasRep] = useState<'' | 'with' | 'without'>('')
  const [period, setPeriod] = useState<Period>(intent?.period ?? (intent?.openId ? 'all' : prefs.period ?? 'all'))
  const [flag, setFlag] = useState<'' | 'not_launched' | 'not_reported'>(intent?.flag ?? '')
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>(prefs.sort ?? { key: 'row_no', dir: -1 })
  const [pageSize, setPageSize] = useState<number>(prefs.pageSize ?? 50)
  const [page, setPage] = useState(0)
  const [editing, setEditing] = useState<Launch | 'new' | null>(null)
  const [newSeed, setNewSeed] = useState<LaunchDraft | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [showFilters, setShowFilters] = useState(false)

  // Відкрити запуск, обраний на дашборді, щойно він є в даних
  const opened = useRef<LaunchesIntent | null>(null)
  useEffect(() => {
    if (opened.current === intent || !intent?.openId) return
    const r = rows.find(x => x.id === intent.openId)
    if (r) {
      opened.current = intent
      setEditing(r)
    }
  }, [rows, intent])

  useEffect(() => {
    try {
      localStorage.setItem('launches-prefs', JSON.stringify({ status, type, period, sort, pageSize, src }))
    } catch { /* ignore */ }
  }, [status, type, period, sort, pageSize, src])

  useEffect(() => setPage(0), [q, status, type, city, month, startMonth, hasRep, period, flag, sort, pageSize, src])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])

  const types = useMemo(() => uniq(rows.map(r => r.campaign_type)), [rows])
  const cities = useMemo(() => uniq(rows.map(r => r.city)), [rows])
  const events = useMemo(() => uniq(rows.map(r => r.event_name)), [rows])
  // Варіанти у фільтрах — лише з вибраного року і таблиці (основна / teatr.org)
  const scopeRows = useMemo(
    () => rows.filter(r => !src || (r.source === TEATR_SOURCE) === (src === 'teatr')),
    [rows, src],
  )
  const typeOptions = useMemo(() => uniq(scopeRows.map(r => r.campaign_type)), [scopeRows])
  const cityOptions = useMemo(() => uniq(scopeRows.map(r => r.city)), [scopeRows])
  const months = useMemo(() => uniq(scopeRows.map(r => monthKey(r.event_date))), [scopeRows])
  const startMonths = useMemo(() => uniq(scopeRows.map(r => monthKey(r.start_date))), [scopeRows])
  useEffect(() => {
    if (loading) return
    if (type && !typeOptions.includes(type)) setType('')
    if (city && !cityOptions.includes(city)) setCity('')
    if (month && !months.includes(month)) setMonth('')
    if (startMonth && !startMonths.includes(startMonth)) setStartMonth('')
  }, [loading, typeOptions, cityOptions, months, startMonths, type, city, month, startMonth])
  const today = todayISO()
  /** Активний запуск — зелена смужка; подія сьогодні — жовтий фон; подія минула — затемнено. */
  const rowCls = (r: Launch) => [
    r.status === 'в показе' && 'is-active',
    r.event_date === today ? 'is-today' : r.event_date && r.event_date < today ? 'is-past' : '',
  ].filter(Boolean).join(' ')

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const out = rows.filter(r => {
      if (status && r.status !== status) return false
      if (src && (r.source === TEATR_SOURCE) !== (src === 'teatr')) return false
      if (type && r.campaign_type !== type) return false
      if (city && r.city !== city) return false
      if (month && monthKey(r.event_date) !== month) return false
      if (startMonth && monthKey(r.start_date) !== startMonth) return false
      if (hasRep && (reports.byLaunch.get(r.id)?.length ? 'with' : 'without') !== hasRep) return false
      if (period === 'upcoming' && !(r.event_date && r.event_date >= today)) return false
      if (period === 'past' && !(r.event_date && r.event_date < today)) return false
      if (flag === 'not_launched' && r.is_launched) return false
      if (flag === 'not_reported' && (r.is_reported || !r.is_launched || !needsReport(r))) return false
      if (needle) {
        const hay = [launchNo(r), r.event_name, r.city, r.campaign_type, r.adset_id, r.note, r.event_url, r.brief].join(' ').toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
    const { key, dir } = sort
    // Похідні значення для сортування: коротка мітка Meta і дата кінця показів (план або факт)
    const val = (r: Launch): string | number | null =>
      key === 'show_end' ? showEnd(r).date : key === 'meta_status' ? metaShort(r.meta_status)?.label ?? null : (r[key] as string | number | null)
    out.sort((a, b) => {
      const av = val(a)
      const bv = val(b)
      if (av === bv) return (a.row_no - b.row_no) * dir
      if (av === null || av === undefined || av === '') return 1
      if (bv === null || bv === undefined || bv === '') return -1
      return (av < bv ? -1 : 1) * dir
    })
    return out
  }, [rows, q, status, type, city, month, startMonth, hasRep, reports.byLaunch, period, flag, sort, today, src])

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const visible = filtered.slice(page * pageSize, page * pageSize + pageSize)
  const sums = useMemo(
    () => ({
      daily: filtered.reduce((s, r) => s + (r.status === 'в показе' ? r.daily_budget ?? 0 : 0), 0),
      total: filtered.reduce((s, r) => s + (r.total_budget ?? 0), 0),
      spent: filtered.reduce((s, r) => s + (r.spent_usd ?? 0), 0),
      tickets: filtered.reduce((s, r) => s + (r.tickets_sold ?? 0), 0),
      active: filtered.filter(r => r.status === 'в показе').length,
    }),
    [filtered],
  )

  function toggleSort(key: SortKey) {
    setSort(s => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'row_no' ? -1 : 1 }))
  }

  async function quick(r: Launch, patch: LaunchDraft) {
    if (!canEdit) return
    try {
      await update(r.id, patch)
    } catch (e) {
      setToast('Не вдалося зберегти: ' + (e as Error).message)
    }
  }

  async function uploadReport(r: Launch, file: File) {
    await reports.upload(r.id, file)
    if (!r.is_reported) await quick(r, { is_reported: true })
    setToast('Звіт додано')
  }

  async function syncSpend() {
    setSyncing(true)
    try {
      const { data, error } = await supabase.functions.invoke('refresh-spend', { body: {} })
      if (error) {
        let msg = error.message
        try {
          msg = (await (error as { context?: Response }).context?.json())?.error ?? msg
        } catch { /* тіло без JSON */ }
        throw new Error(msg)
      }
      await reload?.()
      setSpendReport(data as SpendReport)
    } catch (e) {
      setToast('Не вдалося оновити витрати: ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  async function syncSheets() {
    setSheetSync(true)
    try {
      const { data, error } = await supabase.functions.invoke('sync-sheets', { body: {} })
      if (error) {
        let msg = error.message
        try {
          msg = (await (error as { context?: Response }).context?.json())?.error ?? msg
        } catch { /* тіло без JSON */ }
        throw new Error(msg)
      }
      await reload?.()
      setSyncReport(data as SyncReport)
    } catch (e) {
      setToast('Не вдалося синхронізувати: ' + (e as Error).message)
    } finally {
      setSheetSync(false)
    }
  }

  async function syncSales() {
    setSalesSync(true)
    try {
      const { data, error } = await supabase.functions.invoke('sync-sales', { body: {} })
      if (error) {
        let msg = error.message
        try {
          msg = (await (error as { context?: Response }).context?.json())?.error ?? msg
        } catch { /* тіло без JSON */ }
        throw new Error(msg)
      }
      if (!data?.ok) throw new Error(data?.error ?? 'невідома помилка')
      await reload?.()
      setToast(`Продажі оновлено: прив’язано ${data.linked_count} запусків` +
        (data.moved_count ? `, з них ${data.moved_count} з іншою датою у звіті` : '') +
        (data.unmatched_count ? ` · ${data.unmatched_count} подій звіту без запуску` : ''))
    } catch (e) {
      setToast('Не вдалося оновити продажі: ' + (e as Error).message)
    } finally {
      setSalesSync(false)
    }
  }

  /** Продаж білетів факт: число + підказка з сеансами звіту; позначка, якщо у звіті інша дата події. */
  const ticketsCell = (r: Launch) => {
    if (r.tickets_sold == null) return <span className="muted" title="Події немає у звіті продажів">—</span>
    const t = r.tickets_detail
    const tip = [
      ...(t?.sessions ?? []).map(x => `${x.session}: ${fmtNum(x.qty)} шт (продано ${fmtNum(x.sold)}, у реалізації ${fmtNum(x.reserved)})`),
      t?.sum ? `Разом: ${fmtNum(Math.round(t.sum))} грн` : null,
      t?.by === 'moved' ? `Увага: у звіті продажів дата події ${fmtDate(t.report_date)}` : null,
      r.tickets_synced_at ? `Звіт продажів Karabas на ${fmtDateTime(r.tickets_synced_at)}` : null,
    ].filter(Boolean).join('\n')
    return (
      <span className="tickets" title={tip}>
        {fmtNum(r.tickets_sold)}
        {t?.by === 'moved' && <span className="plan-tag warn">{fmtDate(t.report_date, true)}</span>}
      </span>
    )
  }

  const reportBtn = (r: Launch, labelled?: boolean) => (
    <ReportButton
      reports={reports.byLaunch.get(r.id)}
      canEdit={canEdit}
      labelled={labelled}
      onUpload={f => uploadReport(r, f)}
      onError={m => setToast('Помилка: ' + m)}
    />
  )

  const adsLink = (r: Launch, labelled?: boolean) => {
    const url = adsManagerUrl(r)
    if (!url)
      return (
        <span className="rep-btn is-empty am-btn" title="Немає ID групи (ad set)" aria-label="Немає посилання на Ads Manager">
          <Icon name="external" size={15} />
          {labelled && <span>Ads Manager</span>}
        </span>
      )
    return (
      <a
        className="rep-btn am-btn"
        href={url}
        target="_blank"
        rel="noreferrer"
        onClick={e => e.stopPropagation()}
        title={`Відкрити в Ads Manager (ad set ${r.adset_id ?? ''})`}
        aria-label="Відкрити в Ads Manager"
      >
        <Icon name="external" size={15} />
        <span>{labelled ? 'Ads Manager' : 'Ads'}</span>
      </a>
    )
  }

  const metaCell = (r: Launch) => {
    const m = metaShort(r.meta_status)
    return m ? <span className={'meta-st ' + m.tone} title={r.meta_status ?? ''}>{m.label}</span> : <span className="muted">—</span>
  }
  const endCell = (r: Launch, short = true) => {
    const e = showEnd(r)
    if (e.plan) return e.date
      ? <span className="end-plan" title="Планове завершення за розкладом групи в Meta">{fmtDate(e.date, short)}<span className="plan-tag">план</span></span>
      : <span className="muted" title="Група показується, дати завершення в розкладі немає">без дати</span>
    return e.date ? <span title="Останній день з показами">{fmtDate(e.date, short)}</span> : <span className="muted">—</span>
  }

  const activeFilters = [status, type, city, month, startMonth, hasRep, flag, src].filter(Boolean).length + (period !== 'all' ? 1 : 0)
  const resetFilters = () => {
    setStatus(''); setType(''); setCity(''); setMonth(''); setStartMonth(''); setHasRep(''); setPeriod('all'); setFlag(''); setSrc(''); setQ('')
  }

  const Th = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <th className={className} aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button className="th-btn" onClick={() => toggleSort(k)}>
        {children}
        <span className="sort-ind">{sort.key === k ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
      </button>
    </th>
  )

  return (
    <div className="page launches">
      <div className="page-head">
        <div>
          <h1>Запуски</h1>
          <p className="muted">{loading ? 'Завантаження…' : `Таблиця ${LAUNCHES_YEAR} · ${fmtNum(filtered.length)} з ${fmtNum(rows.length)} записів`}
            {!loading && lastSync && <span className="hide-sm"> · витрати з Meta: {fmtDateTime(lastSync)}</span>}</p>
        </div>
        <div className="head-actions">
          <button className="btn" onClick={() => {
            const file = `zapusky-karabas-${year}-${today}.csv`
            download(file, toCsv(filtered))
            logActivity('export.csv', null, { file, rows: filtered.length })
          }} title="Експорт відфільтрованих рядків у CSV">
            <Icon name="download" /><span className="hide-sm">CSV</span>
          </button>
          {canEdit && (
            <button
              className={'btn' + (sheetSync ? ' is-busy' : '')}
              disabled={sheetSync}
              onClick={syncSheets}
              aria-label="Синхронізувати з робочими таблицями"
              title={'Підтягнути нові рядки з робочих Google-таблиць «Карабас target UKR» і «запуски teatr.org» та доповнити порожні поля наявних запусків.\nПравки, зроблені в застосунку, не перезаписуються.'}
            >
              <Icon name="table" className={sheetSync ? 'pulse' : undefined} /><span className="hide-sm">{sheetSync ? 'Синхронізую…' : 'Синхронізувати з таблицями'}</span>
            </button>
          )}
          {canEdit && (
            <button
              className={'btn' + (salesSync ? ' is-busy' : '')}
              disabled={salesSync}
              onClick={syncSales}
              aria-label="Оновити продажі квитків"
              title={'Підтягнути фактичний продаж квитків (стовпчик «Разом, шт») з усіх підключених звітів продажів Karabas і прив’язати до запусків за подією, датою й містом' + (lastSales ? `\nОстаннє оновлення: ${fmtDateTime(lastSales)}` : '')}
            >
              <Icon name="ticket" className={salesSync ? 'pulse' : undefined} /><span className="hide-sm">{salesSync ? 'Оновлюю продажі…' : 'Оновити продажі'}</span>
            </button>
          )}
          {canEdit && (
            <button
              className={'btn' + (syncing ? ' is-busy' : '')}
              disabled={syncing}
              onClick={syncSpend}
              aria-label="Оновити витрати з Meta Ads"
              title={'Підтягнути з Meta Ads фактичні витрати, статус групи оголошень і дати першого/останнього показу — для майбутніх подій і тих, що минули за останні 14 днів' + (lastSync ? `\nОстаннє оновлення: ${fmtDateTime(lastSync)}` : '')}
            >
              <Icon name="refresh" className={syncing ? 'spin' : undefined} /><span className="hide-sm">{syncing ? 'Оновлюю…' : 'Оновити витрати'}</span>
            </button>
          )}
          {canEdit && (
            <button className="btn primary" onClick={() => { setNewSeed(null); setEditing('new') }}>
              <Icon name="plus" />Новий запуск
            </button>
          )}
        </div>
      </div>

      <div className="toolbar">
        <label className="search">
          <Icon name="search" size={16} />
          <input type="search" placeholder="Пошук: подія, місто, ID, №…" value={q} onChange={e => setQ(e.target.value)} />
        </label>
        <div className="seg" role="group" aria-label="Період">
          {(['all', 'upcoming', 'past'] as Period[]).map(p => (
            <button key={p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>
              {p === 'all' ? 'Усі' : p === 'upcoming' ? 'Майбутні' : 'Минулі'}
            </button>
          ))}
        </div>
        <button className={'btn filters-toggle' + (activeFilters ? ' has' : '')} onClick={() => setShowFilters(v => !v)}>
          <Icon name="filter" />Фільтри{activeFilters ? ` · ${activeFilters}` : ''}
        </button>
      </div>

      <div className={'filters' + (showFilters ? ' open' : '')}>
        <select value={src} onChange={e => setSrc(e.target.value as typeof src)} aria-label="Таблиця">
          <option value="">Усі таблиці</option>
          <option value="main">Основна таблиця</option>
          <option value="teatr">teatr.org (додаткова)</option>
        </select>
        <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Статус">
          <option value="">Усі статуси</option>
          <option value="в показе">В показі</option>
          <option value="стоп">Стоп</option>
        </select>
        <select value={type} onChange={e => setType(e.target.value)} aria-label="Тип РК">
          <option value="">Усі типи РК</option>
          {typeOptions.map(t => <option key={t}>{t}</option>)}
        </select>
        <select value={city} onChange={e => setCity(e.target.value)} aria-label="Місто">
          <option value="">Усі міста</option>
          {cityOptions.map(t => <option key={t}>{t}</option>)}
        </select>
        <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Місяць події">
          <option value="">Усі місяці події</option>
          {months.map(m => <option key={m} value={m}>Подія: {monthLabel(m, true).toLowerCase()}</option>)}
        </select>
        <select value={startMonth} onChange={e => setStartMonth(e.target.value)} aria-label="Місяць запуску">
          <option value="">Усі місяці запуску</option>
          {startMonths.map(m => <option key={m} value={m}>Запуск: {monthLabel(m, true).toLowerCase()}</option>)}
        </select>
        <select value={hasRep} onChange={e => setHasRep(e.target.value as typeof hasRep)} aria-label="Звіт">
          <option value="">Зі звітом і без</option>
          <option value="with">Є звіт (скріншот)</option>
          <option value="without">Немає звіту</option>
        </select>
        {flag && (
          <button className="chip" onClick={() => setFlag('')} aria-label="Скинути відмітку">
            {flag === 'not_launched' ? 'Не запущено' : 'Запущено, без звіту'}<Icon name="close" size={14} />
          </button>
        )}
        {(activeFilters > 0 || q) && <button className="btn ghost small" onClick={resetFilters}>Скинути все</button>}
      </div>

      <div className="summary-strip">
        <span><b>{fmtNum(sums.active)}</b> у показі</span>
        <span><b>{fmtUsd(sums.daily)}</b> / добу (активні)</span>
        <span><b>{fmtUsd(sums.total)}</b> загальні бюджети</span>
        <span><b>{fmtUsd(Math.round(sums.spent))}</b> витрачено</span>
        {sums.tickets > 0 && <span title={lastSales ? `Звіт продажів Karabas на ${fmtDateTime(lastSales)}` : undefined}><b>{fmtNum(sums.tickets)}</b> квитків продано</span>}
      </div>

      {/* Десктоп: таблиця */}
      <div className="table-wrap card">
        <table className="grid-table">
          <thead>
            <tr>
              <Th k="row_no" className="c-no">№</Th>
              <Th k="campaign_type">Тип РК</Th>
              <Th k="start_date">Старт</Th>
              <Th k="event_date">Подія</Th>
              <Th k="event_name">Назва події</Th>
              <Th k="city">Місто</Th>
              <Th k="status">Статус</Th>
              <Th k="meta_status" className="c-meta">Meta</Th>
              <Th k="first_impression_date" className="th-wrap">Перший показ</Th>
              <Th k="show_end" className="th-wrap">Кінець показів</Th>
              <Th k="daily_budget" className="num">Добовий</Th>
              <Th k="total_budget" className="num">Загальний</Th>
              <Th k="spent_usd" className="num">Витрачено</Th>
              <Th k="tickets_sold" className="num th-wrap">Продаж білетів факт</Th>
              <th className="c-check">Запуск</th>
              <th className="c-check">Звіт</th>
              <th className="c-rep" title="Посилання на групу оголошень в Ads Manager">Кабінет</th>
              <th className="c-rep">Скачати</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(r => {
              const d = daysUntil(r.event_date)
              return (
                <tr key={r.id} onClick={() => setEditing(r)} className={rowCls(r)}>
                  <td className="c-no muted">
                    {hasCard(r)
                      ? <a className="no-link" href={cardHref(r.id)} onClick={e => e.stopPropagation()} title="Відкрити картку запуску">{launchNo(r)}</a>
                      : launchNo(r)}
                  </td>
                  <td><span className="type-tag" title={r.campaign_type ?? ''}>{r.campaign_type ?? '—'}</span></td>
                  <td className="nowrap">{fmtDate(r.start_date, true)}</td>
                  <td className="nowrap">
                    {fmtDate(r.event_date)}
                    {d !== null && d >= 0 && d <= 30 && <span className={'dleft' + (d <= 3 ? ' soon' : '')}>{d === 0 ? 'сьогодні' : `${d} дн`}</span>}
                  </td>
                  <td className="c-event">
                    <span className="clamp" title={r.event_name ?? ''}>{r.event_name}</span>
                    {r.event_url && (
                      <a href={r.event_url} target="_blank" rel="noreferrer" className="ext" onClick={e => e.stopPropagation()} title="Відкрити сторінку події" aria-label="Відкрити сторінку події">
                        <Icon name="external" size={14} />
                      </a>
                    )}
                  </td>
                  <td className="c-city">{r.city}</td>
                  <td onClick={e => e.stopPropagation()}>
                    <StatusPill status={r.status} disabled={!canEdit} onClick={() => quick(r, { status: r.status === 'в показе' ? 'стоп' : 'в показе' })} />
                  </td>
                  <td className="c-meta">{metaCell(r)}</td>
                  <td className="nowrap">{fmtDate(r.first_impression_date, true)}</td>
                  <td className="nowrap">{endCell(r)}</td>
                  <td className="num">{r.daily_budget != null ? fmtUsd(r.daily_budget) : r.budget_note ? <span className="muted" title={r.budget_note}>…</span> : '—'}</td>
                  <td className="num">{fmtUsd(r.total_budget)}</td>
                  <td className="num">{fmtUsd(r.spent_usd)}</td>
                  <td className="num">{ticketsCell(r)}</td>
                  <td className="c-check" onClick={e => e.stopPropagation()}>
                    <input type="checkbox" checked={r.is_launched} disabled={!canEdit} onChange={e => quick(r, { is_launched: e.target.checked })} aria-label="Запуск" />
                  </td>
                  <td className="c-check" onClick={e => e.stopPropagation()}>
                    {needsReport(r)
                      ? <input type="checkbox" checked={r.is_reported} disabled={!canEdit} onChange={e => quick(r, { is_reported: e.target.checked })} aria-label="Звіт" />
                      : <span className="muted" title="Для таблиці teatr.org звіт не потрібен">—</span>}
                  </td>
                  <td className="c-rep">{adsLink(r)}</td>
                  <td className="c-rep">{reportBtn(r)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!loading && visible.length === 0 && <div className="empty-table">Нічого не знайдено за цими фільтрами.</div>}
      </div>

      {/* Мобільний: картки */}
      <ul className="cards">
        {visible.map(r => {
          const d = daysUntil(r.event_date)
          return (
            <li key={r.id} className={'lcard card ' + rowCls(r)} onClick={() => setEditing(r)}>
              <div className="lcard-top">
                <span className="muted small">
                  {hasCard(r)
                    ? <a className="no-link" href={cardHref(r.id)} onClick={e => e.stopPropagation()}>№{launchNo(r)}</a>
                    : <>№{launchNo(r)}</>} · {r.campaign_type}
                </span>
                <span onClick={e => e.stopPropagation()}>
                  <StatusPill status={r.status} disabled={!canEdit} onClick={() => quick(r, { status: r.status === 'в показе' ? 'стоп' : 'в показе' })} />
                </span>
              </div>
              <b className="lcard-title">{r.event_name}</b>
              <div className="lcard-meta">
                <span>{r.city}</span>
                <span>{fmtDate(r.event_date)}{d !== null && d >= 0 && d <= 30 ? ` · ${d === 0 ? 'сьогодні' : d + ' дн'}` : ''}</span>
              </div>
              {(r.meta_status || r.first_impression_date) && (
                <div className="lcard-meta lcard-shows">
                  {metaCell(r)}
                  {r.first_impression_date && <span>покази {fmtDate(r.first_impression_date, true)} → {endCell(r)}</span>}
                </div>
              )}
              <div className="lcard-bottom">
                <span className="money">
                  {r.daily_budget != null && <>{fmtUsd(r.daily_budget)}<small>/д</small></>}
                  {r.total_budget != null && <> {fmtUsd(r.total_budget)}<small> заг.</small></>}
                  {r.spent_usd != null && <> · {fmtUsd(r.spent_usd)}<small> витр.</small></>}
                  {r.tickets_sold != null && <> · {fmtNum(r.tickets_sold)}<small> квит.</small></>}
                </span>
                <span className="checks" onClick={e => e.stopPropagation()}>
                  <label><input type="checkbox" checked={r.is_launched} disabled={!canEdit} onChange={e => quick(r, { is_launched: e.target.checked })} />Запуск</label>
                  {needsReport(r) && <label><input type="checkbox" checked={r.is_reported} disabled={!canEdit} onChange={e => quick(r, { is_reported: e.target.checked })} />Звіт</label>}
                </span>
              </div>
              <div className="lcard-rep">{adsLink(r, true)}{reportBtn(r, true)}</div>
            </li>
          )
        })}
        {!loading && visible.length === 0 && <li className="empty-table">Нічого не знайдено за цими фільтрами.</li>}
      </ul>

      <div className="pager">
        <button className="btn icon-only" disabled={page === 0} onClick={() => setPage(p => p - 1)} aria-label="Попередня сторінка"><Icon name="arrowLeft" /></button>
        <span>Сторінка <b>{page + 1}</b> з {pages}</span>
        <button className="btn icon-only" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)} aria-label="Наступна сторінка"><Icon name="arrowRight" /></button>
        <select value={pageSize} onChange={e => setPageSize(Number(e.target.value))} aria-label="Рядків на сторінці">
          {PAGE_SIZES.map(n => <option key={n} value={n}>{n} / стор.</option>)}
        </select>
      </div>

      {canEdit && (
        <button className="fab" onClick={() => { setNewSeed(null); setEditing('new') }} aria-label="Новий запуск"><Icon name="plus" size={24} /></button>
      )}

      {editing && (
        <LaunchEditor
          launch={editing === 'new' ? null : editing}
          seed={editing === 'new' ? newSeed : null}
          canEdit={canEdit}
          reports={editing === 'new' ? undefined : reports.byLaunch.get(editing.id)}
          onUploadReport={editing === 'new' ? undefined : f => uploadReport(editing, f)}
          onRemoveReport={reports.removeReport}
          suggestions={{ types, cities, events }}
          onClose={() => setEditing(null)}
          onSave={async draft => {
            if (editing === 'new') {
              const created = await create(draft)
              setToast(`Запуск №${launchNo(created)} створено`)
            } else {
              await update(editing.id, draft)
              setToast('Зміни збережено')
            }
            setEditing(null)
          }}
          onDelete={editing === 'new' ? undefined : async () => {
            await remove(editing.id)
            setToast('Запис видалено')
            setEditing(null)
          }}
          onDuplicate={editing === 'new' ? undefined : () => {
            const { id: _i, row_no: _r, year: _y, created_at: _c, updated_at: _u, adset_id: _a, ads_manager_url: _am, spent_usd: _s, spent_synced_at: _ss, first_impression_date: _f, last_impression_date: _l, adset_end: _ae, tickets_sold: _ts, tickets_detail: _td, tickets_synced_at: _tsa, meta_status: _m, meta_comment: _mc, meta_ad_link: _ml, ...rest } = editing
            setNewSeed({ ...rest, is_launched: false, is_reported: false, status: 'в показе', task_date: todayISO(), source: 'app' })
            setEditing('new')
          }}
        />
      )}

      {spendReport && (
        <SpendReportDialog
          report={spendReport}
          onClose={() => setSpendReport(null)}
          onOpen={id => {
            const r = rows.find(x => x.id === id)
            if (!r) return
            setSpendReport(null)
            setEditing(r)
          }}
        />
      )}
      {syncReport && (
        <SyncReportDialog
          report={syncReport}
          onClose={() => setSyncReport(null)}
          onOpen={l => {
            const r = rows.find(x => (l.id !== undefined && x.id === l.id) || (x.source === l.source && x.row_no === l.row_no))
            if (!r) return
            setSyncReport(null)
            setEditing(r)
          }}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}

function StatusPill({ status, onClick, disabled }: { status: string; onClick: () => void; disabled?: boolean }) {
  const on = status === 'в показе'
  return (
    <button className={'pill ' + (on ? 'pill-on' : 'pill-off')} onClick={onClick} disabled={disabled} title={disabled ? status : 'Натисніть, щоб змінити статус'}>
      <Icon name={on ? 'play' : 'pause'} size={11} />
      {on ? 'в показі' : 'стоп'}
    </button>
  )
}

function uniq(arr: (string | null)[]) {
  return [...new Set(arr.filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'uk'))
}
