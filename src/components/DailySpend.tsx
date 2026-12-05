import { useMemo, useState } from 'react'
import { StackedColumnChart, type StackDatum, type StackSeries } from './Charts'
import { Icon } from './Icon'
import { fmtNum, fmtUsd, monthLabel } from '../lib/format'
import { ACCOUNT_ORDER, FIRST_SPEND_MONTH, kyivDay, useDailySpend } from '../lib/accountSpend'

const COLORS = ['var(--acc-1)', 'var(--acc-2)']
const WD = new Intl.DateTimeFormat('uk-UA', { weekday: 'short', timeZone: 'UTC' })
const DM = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', timeZone: 'UTC' })

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + by, 1))
  return d.toISOString().slice(0, 7)
}
/** Компактні підписи осі: 500k, 1,5M. */
const compact = (n: number) =>
  n >= 1e6 ? (n / 1e6).toLocaleString('uk-UA', { maximumFractionDigits: 1 }) + 'M' : n >= 1e4 ? fmtNum(n / 1000) + 'k' : fmtNum(n)
const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(2).replace('.', ',') + '%' : '—')

/** Витрати Meta по днях місяця з обох кабінетів + покази й кліки за посиланням. */
export default function DailySpend() {
  const today = kyivDay()
  const current = today.slice(0, 7)
  const [month, setMonth] = useState(current) // за замовчуванням — поточний місяць
  const { rows, loading, error } = useDailySpend(month)

  const months = useMemo(() => {
    const out: string[] = []
    for (let m = current; m >= FIRST_SPEND_MONTH; m = shiftMonth(m, -1)) out.push(m)
    return out
  }, [current])

  const view = useMemo(() => {
    const list = rows ?? []
    const series: StackSeries[] = ACCOUNT_ORDER.map((id, i) => {
      const name = list.find(r => r.account_id === id)?.account_name
      return { key: id, label: `Кабінет ${i + 1}${name ? ` · ${name}` : ''}`, color: COLORS[i] }
    })
    const [y, m] = month.split('-').map(Number)
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const lastDay = month === current ? Number(today.slice(8, 10)) : daysInMonth
    const byDay = new Map<string, Map<string, (typeof list)[number]>>()
    for (const r of list) {
      const d = byDay.get(r.day) ?? new Map()
      d.set(r.account_id, r)
      byDay.set(r.day, d)
    }
    const spend: StackDatum[] = []
    const impressions: StackDatum[] = []
    const clicks: StackDatum[] = []
    for (let d = 1; d <= lastDay; d++) {
      const day = `${month}-${String(d).padStart(2, '0')}`
      const date = new Date(day + 'T00:00:00Z')
      const hint = `${DM.format(date)}, ${WD.format(date)}${day === today ? ' · сьогодні, неповний день' : ''}`
      const cell = byDay.get(day)
      const pick = (f: 'spend' | 'impressions' | 'link_clicks', round = false) => {
        const values: Record<string, number> = {}
        let total = 0
        for (const id of ACCOUNT_ORDER) {
          const v = Number(cell?.get(id)?.[f] ?? 0)
          values[id] = round ? Math.round(v) : v
          total += v
        }
        return { key: day, label: String(d), hint, values, total: round ? Math.round(total) : total }
      }
      spend.push(pick('spend', true))
      impressions.push(pick('impressions'))
      clicks.push(pick('link_clicks'))
    }
    const sum = (f: 'spend' | 'impressions' | 'link_clicks', id?: string) =>
      list.filter(r => !id || r.account_id === id).reduce((s, r) => s + Number(r[f] ?? 0), 0)
    return {
      series,
      spend,
      impressions,
      clicks,
      totals: {
        spend: sum('spend'),
        impressions: sum('impressions'),
        clicks: sum('link_clicks'),
        perAccount: ACCOUNT_ORDER.map(id => ({ id, spend: sum('spend', id), impressions: sum('impressions', id), clicks: sum('link_clicks', id) })),
      },
    }
  }, [rows, month, current, today])

  const t = view.totals
  const canPrev = month > FIRST_SPEND_MONTH
  const canNext = month < current
  const usd0 = (n: number) => '$' + fmtNum(n)

  return (
    <section className="card">
      <div className="card-head ds-head">
        <h3>Обидва кабінети Meta, $</h3>
        <div className="ds-month">
          <button type="button" className="btn small icon-only" onClick={() => setMonth(shiftMonth(month, -1))} disabled={!canPrev} aria-label="Попередній місяць">
            <Icon name="arrowLeft" size={16} />
          </button>
          <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Місяць">
            {months.map(m => <option key={m} value={m}>{monthLabel(m, true)}</option>)}
          </select>
          <button type="button" className="btn small icon-only" onClick={() => setMonth(shiftMonth(month, 1))} disabled={!canNext} aria-label="Наступний місяць">
            <Icon name="arrowRight" size={16} />
          </button>
        </div>
      </div>

      <div className="ds-stats" aria-busy={loading && !rows}>
        <div className="ds-stat">
          <span className="ds-stat-label">Витрачено</span>
          <span className="ds-stat-value">{rows ? fmtUsd(Math.round(t.spend * 100) / 100) : '…'}</span>
          <span className="ds-stat-sub">{rows ? t.perAccount.map((a, i) => `К${i + 1}: ${usd0(Math.round(a.spend))}`).join(' · ') : '\u00a0'}</span>
        </div>
        <div className="ds-stat">
          <span className="ds-stat-label">Покази</span>
          <span className="ds-stat-value">{rows ? fmtNum(t.impressions) : '…'}</span>
          <span className="ds-stat-sub">{!rows ? '\u00a0' : <>CPM {t.impressions ? fmtUsd(Math.round((t.spend / t.impressions) * 100000) / 100) : '—'}</>}</span>
        </div>
        <div className="ds-stat">
          <span className="ds-stat-label">Кліки за посиланням</span>
          <span className="ds-stat-value">{rows ? fmtNum(t.clicks) : '…'}</span>
          <span className="ds-stat-sub">{rows ? `CTR ${pct(t.clicks, t.impressions)} · CPC ${t.clicks ? fmtUsd(Math.round((t.spend / t.clicks) * 100) / 100) : '—'}` : '\u00a0'}</span>
        </div>
      </div>

      <StackedColumnChart
        data={view.spend}
        series={view.series}
        height={260}
        format={usd0}
        emptyText={loading ? 'Завантаження з Meta…' : 'Немає витрат за цей місяць'}
        ariaLabel={`Витрати Meta по днях за ${monthLabel(month, true)} з розбивкою за кабінетами`}
      />

      <div className="ds-sub">
        <div>
          <h4>Покази</h4>
          <StackedColumnChart
            data={view.impressions}
            series={view.series}
            height={170}
            legend={false}
            format={n => fmtNum(n)}
            tickFormat={compact}
            emptyText={loading ? 'Завантаження…' : 'Немає показів'}
            ariaLabel={`Покази по днях за ${monthLabel(month, true)} з розбивкою за кабінетами`}
          />
        </div>
        <div>
          <h4>Кліки за посиланням</h4>
          <StackedColumnChart
            data={view.clicks}
            series={view.series}
            height={170}
            legend={false}
            format={n => fmtNum(n)}
            tickFormat={compact}
            emptyText={loading ? 'Завантаження…' : 'Немає кліків'}
            ariaLabel={`Кліки за посиланням по днях за ${monthLabel(month, true)} з розбивкою за кабінетами`}
          />
        </div>
      </div>
      {error && <p className="muted small ds-note">Не вдалося оновити з Meta: {error}{rows ? ' · показано збережені дані' : ''}</p>}
    </section>
  )
}
