import { useMemo, useState } from 'react'
import { StackedColumnChart, type StackDatum, type StackSeries } from './Charts'
import { Icon } from './Icon'
import { fmtNum, fmtUsd, monthLabel } from '../lib/format'
import { ACCOUNT_ORDER, kyivDay, useDailySpend, type AccountSpend } from '../lib/accountSpend'

const COLORS = ['var(--acc-1)', 'var(--acc-2)']
const WD = new Intl.DateTimeFormat('uk-UA', { weekday: 'short', timeZone: 'UTC' })
const DM = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const KEEP_MONTHS = 37 // Meta віддає статистику лише за останні 37 місяців

type Metric = 'spend' | 'impressions' | 'link_clicks'
const METRICS: Metric[] = ['spend', 'impressions', 'link_clicks']

const isYear = (p: string) => p.length === 4
const daysIn = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}
function shiftMonth(month: string, by: number) {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7)
}
const shiftPeriod = (p: string, by: number) => (isYear(p) ? String(Number(p) + by) : shiftMonth(p, by))
const periodName = (p: string) => (isYear(p) ? `${p} рік` : monthLabel(p, true))
const dayHint = (day: string, today: string) => {
  const date = new Date(day + 'T00:00:00Z')
  return `${DM.format(date)} ${day.slice(0, 4)}, ${WD.format(date)}${day === today ? ' · сьогодні, неповний день' : ''}`
}

/** Компактні підписи осі: 500k, 1,5M. */
const compact = (n: number) =>
  n >= 1e6 ? (n / 1e6).toLocaleString('uk-UA', { maximumFractionDigits: 1 }) + 'M' : n >= 1e4 ? fmtNum(n / 1000) + 'k' : fmtNum(n)
const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(2).replace('.', ',') + '%' : '—')
const delta = (a: number, b: number) => (b ? `${a >= b ? '+' : '−'}${Math.abs(Math.round(((a - b) / b) * 100))}%` : '')
const usd0 = (n: number) => '$' + fmtNum(n)

/** Сума метрик по кабінетах для кожного «слота» (день місяця або місяць року). */
function bucket(rows: AccountSpend[], slotOf: (day: string) => string | null) {
  const m = new Map<string, Map<string, Record<Metric, number>>>()
  for (const r of rows) {
    const k = slotOf(r.day)
    if (!k) continue
    const byAcc = m.get(k) ?? new Map()
    const v = byAcc.get(r.account_id) ?? { spend: 0, impressions: 0, link_clicks: 0 }
    for (const f of METRICS) v[f] += Number(r[f] ?? 0)
    byAcc.set(r.account_id, v)
    m.set(k, byAcc)
  }
  return m
}
function datum(key: string, label: string, hint: string, cell: Map<string, Record<Metric, number>> | undefined, f: Metric): StackDatum {
  const values: Record<string, number> = {}
  let total = 0
  for (const id of ACCOUNT_ORDER) {
    const v = cell?.get(id)?.[f] ?? 0
    values[id] = f === 'spend' ? Math.round(v) : v
    total += v
  }
  return { key, label, hint, values, total: f === 'spend' ? Math.round(total) : total }
}
const sum = (rows: AccountSpend[], f: Metric, id?: string) => rows.filter(r => !id || r.account_id === id).reduce((s, r) => s + Number(r[f] ?? 0), 0)

/** Витрати Meta з обох кабінетів по днях місяця або по місяцях року, з порівнянням з іншим періодом. */
export default function DailySpend() {
  const today = kyivDay()
  const curMonth = today.slice(0, 7)
  const curYear = today.slice(0, 4)
  const [period, setPeriod] = useState(curMonth) // за замовчуванням — поточний місяць
  const [cmp, setCmp] = useState<string>('') // період для порівняння ('' — без порівняння)
  const main = useDailySpend(period)
  const other = useDailySpend(cmp || null)

  const { months, years } = useMemo(() => {
    const floor = shiftMonth(curMonth, -KEEP_MONTHS)
    const months: string[] = []
    for (let m = curMonth; m >= floor; m = shiftMonth(m, -1)) months.push(m)
    const years: string[] = []
    for (let y = Number(curYear); y >= Number(floor.slice(0, 4)); y--) years.push(String(y))
    return { months, years }
  }, [curMonth, curYear])

  const choosePeriod = (p: string) => {
    setPeriod(p)
    // Порівнюємо однакові періоди: місяць з місяцем, рік з роком
    if (cmp && (isYear(cmp) !== isYear(p) || cmp === p)) setCmp('')
  }
  const cmpOptions = (isYear(period) ? years : months).filter(p => p !== period)

  const view = useMemo(() => {
    const rows = main.rows ?? []
    const cRows = other.rows ?? []
    const series: StackSeries[] = ACCOUNT_ORDER.map((id, i) => {
      const name = [...rows, ...cRows].find(r => r.account_id === id)?.account_name
      return { key: id, label: `Кабінет ${i + 1}${name ? ` · ${name}` : ''}`, color: COLORS[i] }
    })
    const charts: Record<Metric, { data: StackDatum[]; compare: (StackDatum | null)[] | null }> = {
      spend: { data: [], compare: cmp ? [] : null },
      impressions: { data: [], compare: cmp ? [] : null },
      link_clicks: { data: [], compare: cmp ? [] : null },
    }
    if (isYear(period)) {
      const lastMain = period === curYear ? Number(today.slice(5, 7)) : 12
      const mb = bucket(rows, d => d.slice(5, 7))
      const cb = bucket(cRows, d => d.slice(5, 7))
      for (let i = 1; i <= 12; i++) {
        const mm = String(i).padStart(2, '0')
        const k = `${period}-${mm}`
        const hint = monthLabel(k, true) + (k === curMonth ? ' · неповний місяць' : '')
        for (const f of METRICS) {
          charts[f].data.push(datum(k, monthLabel(k), i <= lastMain ? hint : monthLabel(k, true), i <= lastMain ? mb.get(mm) : undefined, f))
          if (cmp) {
            const ck = `${cmp}-${mm}`
            charts[f].compare!.push(datum(ck, ck, monthLabel(ck, true) + (ck === curMonth ? ' · неповний місяць' : ''), cb.get(mm), f))
          }
        }
      }
    } else {
      const lastMain = period === curMonth ? Number(today.slice(8, 10)) : daysIn(period)
      const slots = Math.max(lastMain, cmp ? daysIn(cmp) : 0)
      const mb = bucket(rows, d => d.slice(8, 10))
      const cb = bucket(cRows, d => d.slice(8, 10))
      for (let i = 1; i <= slots; i++) {
        const dd = String(i).padStart(2, '0')
        const day = `${period}-${dd}`
        const inMain = i <= lastMain
        for (const f of METRICS) {
          charts[f].data.push(datum(day, String(i), inMain ? dayHint(day, today) : `${i} число`, inMain ? mb.get(dd) : undefined, f))
          if (cmp) {
            const cday = `${cmp}-${dd}`
            charts[f].compare!.push(i <= daysIn(cmp) ? datum(cday, String(i), dayHint(cday, today), cb.get(dd), f) : null)
          }
        }
      }
    }
    // Підсумки порівняння — за ті самі дні, якщо основний період ще триває (1–5 грудня проти 1–5 листопада)
    const running = period === curMonth || period === curYear
    const cutoff = isYear(period) ? today.slice(5) : today.slice(8)
    const cSame = running ? cRows.filter(r => (isYear(period) ? r.day.slice(5) : r.day.slice(8)) <= cutoff) : cRows
    return {
      series,
      charts,
      running,
      totals: Object.fromEntries(METRICS.map(f => [f, sum(rows, f)])) as Record<Metric, number>,
      perAccount: ACCOUNT_ORDER.map(id => sum(rows, 'spend', id)),
      cTotals: Object.fromEntries(METRICS.map(f => [f, sum(cSame, f)])) as Record<Metric, number>,
    }
  }, [main.rows, other.rows, period, cmp, today, curMonth, curYear])

  const t = view.totals
  const c = view.cTotals
  const ready = !!main.rows
  const cmpReady = !!cmp && !!other.rows
  const cmpLine = (f: Metric, fmt: (n: number) => string) =>
    cmpReady ? `${periodName(cmp)}${view.running ? ' (ті ж дні)' : ''}: ${fmt(c[f])}${c[f] ? ` · ${delta(t[f], c[f])}` : ''}` : null
  const canPrev = (isYear(period) ? years : months).includes(shiftPeriod(period, -1))
  const canNext = (isYear(period) ? years : months).includes(shiftPeriod(period, 1))
  const name = periodName(period)
  const unit = isYear(period) ? 'по місяцях' : 'по днях'
  const cmpLabel = cmp ? periodName(cmp) : undefined

  return (
    <section className="card">
      <div className="card-head ds-head">
        <h3>Обидва кабінети Meta, $ <span className="muted small">· {unit}</span></h3>
        <div className="ds-controls">
          <div className="ds-month">
            <button type="button" className="btn small icon-only" onClick={() => choosePeriod(shiftPeriod(period, -1))} disabled={!canPrev} aria-label="Попередній період">
              <Icon name="arrowLeft" size={16} />
            </button>
            <select value={period} onChange={e => choosePeriod(e.target.value)} aria-label="Період">
              <optgroup label="Місяць">
                {months.map(m => <option key={m} value={m}>{monthLabel(m, true)}</option>)}
              </optgroup>
              <optgroup label="Рік цілком">
                {years.map(y => <option key={y} value={y}>{y} рік</option>)}
              </optgroup>
            </select>
            <button type="button" className="btn small icon-only" onClick={() => choosePeriod(shiftPeriod(period, 1))} disabled={!canNext} aria-label="Наступний період">
              <Icon name="arrowRight" size={16} />
            </button>
          </div>
          <select className="ds-cmp" value={cmp} onChange={e => setCmp(e.target.value)} aria-label="Порівняти з періодом">
            <option value="">Без порівняння</option>
            {cmpOptions.map(p => <option key={p} value={p}>Порівняти з: {periodName(p).toLowerCase()}</option>)}
          </select>
        </div>
      </div>

      <div className="ds-stats" aria-busy={main.loading && !ready}>
        <div className="ds-stat">
          <span className="ds-stat-label">Витрачено · {name.toLowerCase()}</span>
          <span className="ds-stat-value">{ready ? fmtUsd(Math.round(t.spend * 100) / 100) : '…'}</span>
          <span className="ds-stat-sub">{ready ? view.perAccount.map((v, i) => `К${i + 1}: ${usd0(Math.round(v))}`).join(' · ') : ' '}</span>
          {cmp && <span className="ds-stat-cmp">{cmpLine('spend', n => usd0(Math.round(n))) ?? 'Порівняння…'}</span>}
        </div>
        <div className="ds-stat">
          <span className="ds-stat-label">Покази</span>
          <span className="ds-stat-value">{ready ? fmtNum(t.impressions) : '…'}</span>
          <span className="ds-stat-sub">{ready ? `CPM ${t.impressions ? fmtUsd(Math.round((t.spend / t.impressions) * 100000) / 100) : '—'}` : ' '}</span>
          {cmp && <span className="ds-stat-cmp">{cmpLine('impressions', fmtNum) ?? 'Порівняння…'}</span>}
        </div>
        <div className="ds-stat">
          <span className="ds-stat-label">Кліки за посиланням</span>
          <span className="ds-stat-value">{ready ? fmtNum(t.link_clicks) : '…'}</span>
          <span className="ds-stat-sub">{ready ? `CTR ${pct(t.link_clicks, t.impressions)} · CPC ${t.link_clicks ? fmtUsd(Math.round((t.spend / t.link_clicks) * 100) / 100) : '—'}` : ' '}</span>
          {cmp && <span className="ds-stat-cmp">{cmpLine('link_clicks', fmtNum) ?? 'Порівняння…'}</span>}
        </div>
      </div>

      <StackedColumnChart
        data={view.charts.spend.data}
        compare={view.charts.spend.compare}
        compareLabel={cmpLabel}
        series={view.series}
        height={260}
        format={usd0}
        emptyText={main.loading ? 'Завантаження з Meta…' : 'Немає витрат за цей період'}
        ariaLabel={`Витрати Meta ${unit} за ${name} з розбивкою за кабінетами${cmpLabel ? `, порівняння з ${cmpLabel}` : ''}`}
      />

      <div className="ds-sub">
        <div>
          <h4>Покази</h4>
          <StackedColumnChart
            data={view.charts.impressions.data}
            compare={view.charts.impressions.compare}
            series={view.series}
            height={170}
            legend={false}
            format={n => fmtNum(n)}
            tickFormat={compact}
            emptyText={main.loading ? 'Завантаження…' : 'Немає показів'}
            ariaLabel={`Покази ${unit} за ${name} з розбивкою за кабінетами`}
          />
        </div>
        <div>
          <h4>Кліки за посиланням</h4>
          <StackedColumnChart
            data={view.charts.link_clicks.data}
            compare={view.charts.link_clicks.compare}
            series={view.series}
            height={170}
            legend={false}
            format={n => fmtNum(n)}
            tickFormat={compact}
            emptyText={main.loading ? 'Завантаження…' : 'Немає кліків'}
            ariaLabel={`Кліки за посиланням ${unit} за ${name} з розбивкою за кабінетами`}
          />
        </div>
      </div>
      {(main.error || other.error) && (
        <p className="muted small ds-note">Не вдалося оновити з Meta: {main.error ?? other.error}{main.rows ? ' · показано збережені дані' : ''}</p>
      )}
    </section>
  )
}
