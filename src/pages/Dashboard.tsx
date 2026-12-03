import { useMemo, useState } from 'react'
import type { Launch } from '../types'
import { BarList, ColumnChart, Meter, StackedColumnChart, type Datum, type StackDatum } from '../components/Charts'
import { daysUntil, fmtDate, fmtNum, fmtUsd, monthKey, monthLabel, todayISO } from '../lib/format'
import { Icon } from '../components/Icon'
import { BUDGET_CATEGORIES, budgetCategory } from '../lib/budget'

function group(rows: Launch[], key: (l: Launch) => string | null, val: (l: Launch) => number = () => 1) {
  const m = new Map<string, number>()
  for (const r of rows) {
    const k = key(r)
    if (!k) continue
    m.set(k, (m.get(k) ?? 0) + val(r))
  }
  return m
}

export default function Dashboard({ rows: allRows, loading, onOpenLaunches }: { rows: Launch[]; loading: boolean; onOpenLaunches: () => void }) {
  const years = useMemo(() => [...new Set(allRows.map(r => r.year))].sort((a, b) => b - a), [allRows])
  const [yearSel, setYearSel] = useState<string>('auto')
  const year = yearSel === 'auto' ? String(years[0] ?? '') : yearSel
  const rows = useMemo(() => (year ? allRows.filter(r => String(r.year) === year) : allRows), [allRows, year])
  const [month, setMonth] = useState<string>('')
  const [type, setType] = useState<string>('')
  const [city, setCity] = useState<string | null>(null)

  const types = useMemo(() => [...new Set(rows.map(r => r.campaign_type).filter(Boolean) as string[])].sort(), [rows])
  const months = useMemo(() => [...new Set(rows.map(r => monthKey(r.event_date)).filter(Boolean) as string[])].sort(), [rows])

  const base = useMemo(() => rows.filter(r => (!type || r.campaign_type === type) && (!city || r.city === city)), [rows, type, city])
  const scoped = useMemo(() => base.filter(r => !month || monthKey(r.event_date) === month), [base, month])

  const today = todayISO()
  const kpi = useMemo(() => {
    const active = scoped.filter(r => r.status === 'в показе')
    const spent = scoped.reduce((s, r) => s + (r.spent_usd ?? 0), 0)
    const withSpent = scoped.filter(r => r.spent_usd != null).length
    const total = scoped.reduce((s, r) => s + (r.total_budget ?? 0), 0)
    const dailyActive = active.reduce((s, r) => s + (r.daily_budget ?? 0), 0)
    const events = new Set(scoped.map(r => `${r.event_name}|${r.city}|${r.event_date}`)).size
    const cities = new Set(scoped.map(r => r.city).filter(c => c && c !== 'Україна')).size
    const launched = scoped.filter(r => r.is_launched)
    const pastLaunched = launched.filter(r => r.event_date && r.event_date < today)
    return {
      total: scoped.length,
      active: active.length,
      dailyActive,
      spent,
      withSpent,
      totalBudget: total,
      events,
      cities,
      launched: launched.length,
      reported: pastLaunched.filter(r => r.is_reported).length,
      pastLaunched: pastLaunched.length,
    }
  }, [scoped, today])

  const byMonth: Datum[] = useMemo(() => {
    const m = group(base, r => monthKey(r.event_date))
    return months.map(k => ({ key: k, label: monthLabel(k), hint: monthLabel(k, true), value: m.get(k) ?? 0 }))
  }, [base, months])

  const spentByMonth: Datum[] = useMemo(() => {
    const m = group(base, r => monthKey(r.event_date), r => r.spent_usd ?? 0)
    return months.map(k => ({ key: k, label: monthLabel(k), hint: monthLabel(k, true), value: Math.round(m.get(k) ?? 0) }))
  }, [base, months])

  // Витрати по роках таблиці — з урахуванням фільтрів типу РК і міста, але по всіх роках
  const spentByYear = useMemo(() => {
    const list = allRows.filter(r => (!type || r.campaign_type === type) && (!city || r.city === city))
    const m = new Map<number, { spent: number; withSpent: number; total: number }>()
    for (const r of list) {
      const e = m.get(r.year) ?? { spent: 0, withSpent: 0, total: 0 }
      e.total++
      if (r.spent_usd != null) { e.spent += r.spent_usd; e.withSpent++ }
      m.set(r.year, e)
    }
    const items = [...m.entries()].sort((a, b) => a[0] - b[0]).map(([y, v]) => ({ year: y, ...v }))
    return { items, sum: items.reduce((s, i) => s + i.spent, 0), max: Math.max(1, ...items.map(i => i.spent)) }
  }, [allRows, type, city])

  // Витрати за категоріями бюджету по місяцях події (стовпчики з накопиченням)
  const budgetByMonth = useMemo(() => {
    const m = new Map<string, Record<string, number>>()
    for (const r of base) {
      const k = monthKey(r.event_date)
      if (!k || r.spent_usd == null) continue
      const v = m.get(k) ?? {}
      const c = budgetCategory(r.campaign_type)
      v[c] = (v[c] ?? 0) + r.spent_usd
      m.set(k, v)
    }
    const data: StackDatum[] = months.map(k => {
      const v = m.get(k) ?? {}
      return { key: k, label: monthLabel(k), hint: monthLabel(k, true), values: Object.fromEntries(Object.entries(v).map(([c, n]) => [c, Math.round(n)])) }
    })
    const series = BUDGET_CATEGORIES.filter(c => c.key !== 'other' || data.some(d => d.values.other))
    return { data, series }
  }, [base, months])

  const topCities: Datum[] = useMemo(() => {
    const m = group(rows.filter(r => (!type || r.campaign_type === type) && (!month || monthKey(r.event_date) === month)), r => r.city)
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => ({ key: k, label: k, value: v }))
  }, [rows, type, month])

  // Витрати Meta по містах (фільтр міста не застосовуємо, щоб обране місто підсвічувалось серед інших)
  const spentByCity = useMemo(() => {
    const list = rows.filter(r => r.spent_usd != null && (!type || r.campaign_type === type) && (!month || monthKey(r.event_date) === month))
    const sum = group(list, r => r.city, r => r.spent_usd ?? 0)
    const cnt = group(list, r => r.city)
    const all = [...sum.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
    const total = all.reduce((s, [, v]) => s + v, 0)
    const top: Datum[] = all.slice(0, 15).map(([k, v]) => ({
      key: k, label: k, value: Math.round(v),
      hint: `${fmtNum(cnt.get(k) ?? 0)} запусків · ${total ? ((v / total) * 100).toFixed(1).replace('.', ',') : 0}% витрат`,
    }))
    return { top, cities: all.length, total }
  }, [rows, type, month])

  // Витрати Meta за категоріями бюджету (організатор / ТЕАТР.ОРГ / Карабас / іміджева)
  const spentByBudget = useMemo(() => {
    const list = scoped.filter(r => r.spent_usd != null)
    const total = list.reduce((s, r) => s + (r.spent_usd ?? 0), 0)
    const agg = new Map<string, { sum: number; n: number; types: Set<string> }>()
    for (const r of list) {
      const k = budgetCategory(r.campaign_type)
      const e = agg.get(k) ?? { sum: 0, n: 0, types: new Set<string>() }
      e.sum += r.spent_usd ?? 0
      e.n++
      if (r.campaign_type) e.types.add(r.campaign_type)
      agg.set(k, e)
    }
    const data: Datum[] = BUDGET_CATEGORIES.filter(c => c.key !== 'other' || agg.get('other')?.sum)
      .map(c => {
        const e = agg.get(c.key)
        const share = total && e ? ((e.sum / total) * 100).toFixed(1).replace('.', ',') : '0'
        return {
          key: c.key,
          label: c.label,
          value: Math.round(e?.sum ?? 0),
          hint: `${fmtNum(e?.n ?? 0)} запусків · ${share}%` + (c.key === 'other' && e ? ` · типи: ${[...e.types].join(', ')}` : ''),
        }
      })
    return { data, total }
  }, [scoped])

  const byType: Datum[] = useMemo(() => {
    const m = group(scoped, r => r.campaign_type)
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, label: k, value: v }))
  }, [scoped])

  const topEvents: Datum[] = useMemo(() => {
    const m = group(scoped, r => r.event_name)
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => ({ key: k, label: k, value: v }))
  }, [scoped])

  const attention = useMemo(() => {
    const overdue = allRows.filter(r => r.status === 'в показе' && r.event_date && r.event_date < today)
    const notLaunched = allRows.filter(r => !r.is_launched && r.status === 'в показе' && r.event_date && r.event_date >= today)
    const noReport = allRows.filter(r => r.is_launched && !r.is_reported && r.event_date && r.event_date < today && r.event_date >= shiftDays(today, -30))
    return { overdue, notLaunched, noReport }
  }, [allRows, today])

  const upcoming = useMemo(
    () =>
      allRows
        .filter(r => r.status === 'в показе' && r.event_date && r.event_date >= today)
        .sort((a, b) => (a.event_date! < b.event_date! ? -1 : 1))
        .slice(0, 12),
    [allRows, today],
  )

  if (loading && !allRows.length) return <div className="splash inline"><div className="spinner" /></div>

  const filtersOn = month || type || city
  return (
    <div className="page dashboard">
      <div className="page-head">
        <div>
          <h1>Дашборд запусків</h1>
          <p className="muted">Огляд рекламних кампаній Карабас {year ? `· таблиця ${year} року` : '· усі роки'} · оновлюється наживо</p>
        </div>
      </div>

      <div className="filter-bar">
        <div className="seg" role="group" aria-label="Рік">
          {years.map(y => (
            <button key={y} className={year === String(y) ? 'on' : ''} onClick={() => { setYearSel(String(y)); setMonth('') }}>{y}</button>
          ))}
          <button className={year === '' ? 'on' : ''} onClick={() => { setYearSel(''); setMonth('') }}>Усі</button>
        </div>
        <label className="select-wrap">
          <Icon name="calendar" size={16} />
          <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Місяць події">
            <option value="">Усі місяці</option>
            {months.map(m => <option key={m} value={m}>{monthLabel(m, true)}</option>)}
          </select>
        </label>
        <label className="select-wrap">
          <Icon name="filter" size={16} />
          <select value={type} onChange={e => setType(e.target.value)} aria-label="Тип РК">
            <option value="">Усі типи РК</option>
            {types.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        {city && (
          <button className="chip" onClick={() => setCity(null)}>{city}<Icon name="close" size={14} /></button>
        )}
        {filtersOn && <button className="btn ghost small" onClick={() => { setMonth(''); setType(''); setCity(null) }}>Скинути</button>}
      </div>

      <section className="kpis">
        <Kpi label="Запусків" value={fmtNum(kpi.total)} sub={`${fmtNum(kpi.events)} подій · ${fmtNum(kpi.cities)} міст`} />
        <Kpi label="Зараз у показі" value={fmtNum(kpi.active)} sub={`${fmtUsd(kpi.dailyActive)} / добу`} accent />
        <Kpi label="Витрачено (Meta)" value={fmtUsd(Math.round(kpi.spent))} sub={`дані по ${fmtNum(kpi.withSpent)} групах`} />
        <Kpi label="Загальні бюджети" value={fmtUsd(kpi.totalBudget)} sub="сума поля «загальний бюджет»" />
        <Kpi label="Запущено" value={fmtNum(kpi.launched)} sub={`${kpi.total ? Math.round((kpi.launched / kpi.total) * 100) : 0}% від задач`} />
        <div className="kpi card">
          <Meter value={kpi.reported} total={kpi.pastLaunched} label="Звіти по минулих подіях" />
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Витрати Meta по роках, $</h3>
          <span className="muted small">разом {fmtUsd(Math.round(spentByYear.sum))}{type || city ? ' · з урахуванням фільтрів' : ''} · клік — обрати рік</span>
        </div>
        <ul className="year-spend">
          {spentByYear.items.map(i => (
            <li key={i.year}>
              <button
                type="button"
                className={'ys-row' + (year === String(i.year) ? ' active' : '') + (year && year !== String(i.year) ? ' dim' : '')}
                onClick={() => { setYearSel(String(i.year)); setMonth('') }}
                title={`Таблиця ${i.year}: ${fmtUsd(Math.round(i.spent))}, дані по ${i.withSpent} з ${i.total} запусків`}
              >
                <span className="ys-year">{i.year}</span>
                <span className="ys-track"><span className="ys-fill" style={{ width: `${(i.spent / spentByYear.max) * 100}%` }} /></span>
                <span className="ys-value">{fmtUsd(Math.round(i.spent))}</span>
                <span className="ys-cov muted small">{fmtNum(i.withSpent)} з {fmtNum(i.total)} запусків</span>
              </button>
            </li>
          ))}
        </ul>
        {spentByYear.items.some(i => i.year <= 2023) && (
          <p className="muted small ys-note">Meta зберігає статистику лише з 14.10.2023, тому за 2023 рік витрати неповні.</p>
        )}
      </section>

      {(attention.overdue.length > 0 || attention.notLaunched.length > 0 || attention.noReport.length > 0) && (
        <section className="card attention">
          <h3><Icon name="alert" /> Потребують уваги</h3>
          <div className="attention-grid">
            <AttentionItem tone="critical" count={attention.overdue.length} title="Подія минула, РК ще «в показі»" items={attention.overdue} />
            <AttentionItem tone="warning" count={attention.notLaunched.length} title="Не відмічено «Запуск» для майбутніх подій" items={attention.notLaunched} />
            <AttentionItem tone="serious" count={attention.noReport.length} title="Без звіту (події за останні 30 днів)" items={attention.noReport} />
          </div>
          <button className="btn small" onClick={onOpenLaunches}>Відкрити таблицю запусків <Icon name="arrowRight" size={16} /></button>
        </section>
      )}

      <section className="grid-2">
        <div className="card">
          <div className="card-head">
            <h3>Запуски за місяцем події</h3>
            <span className="muted small">клік — фільтр місяця</span>
          </div>
          <ColumnChart data={byMonth} ariaLabel="Кількість запусків за місяцем події" highlightKey={month || null} onSelect={k => setMonth(month === k ? '' : k)} />
        </div>
        <div className="card">
          <div className="card-head">
            <h3>Витрати Meta за місяцем події, $</h3>
            <span className="muted small">з колонки «Витрачено, $»</span>
          </div>
          <ColumnChart data={spentByMonth} emptyText="Немає даних про витрати Meta за цей період" ariaLabel="Витрати в доларах за місяцем події" format={n => '$' + fmtNum(n, n % 1 ? 1 : 0)} highlightKey={month || null} onSelect={k => setMonth(month === k ? '' : k)} />
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Витрати Meta за категоріями бюджету, $</h3>
          <span className="muted small">разом {fmtUsd(Math.round(spentByBudget.total))} · за обраним роком і фільтрами</span>
        </div>
        {spentByBudget.total ? (
          <ul className="budget-cats">
            {spentByBudget.data.map(d => {
              const pct = spentByBudget.total ? (d.value / spentByBudget.total) * 100 : 0
              return (
                <li key={d.key} className={'bc-row bc-' + d.key} title={`${d.label}: ${fmtUsd(d.value)} · ${d.hint}`}>
                  <span className="bc-label">{d.label}</span>
                  <span className="bc-track"><span className="bc-fill" style={{ width: `${pct}%` }} /></span>
                  <span className="bc-value">{fmtUsd(d.value)}</span>
                  <span className="bc-share muted small">{pct.toFixed(1).replace('.', ',')}%</span>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="muted">Немає даних про витрати Meta за цей період</p>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Витрати Meta за категоріями бюджету по місяцях, $</h3>
          <span className="muted small">за місяцем події · клік — фільтр місяця</span>
        </div>
        <StackedColumnChart
          data={budgetByMonth.data}
          series={budgetByMonth.series}
          height={280}
          emptyText="Немає даних про витрати Meta за цей період"
          ariaLabel="Витрати Meta в доларах за місяцем події з розбивкою за категоріями бюджету"
          format={n => '$' + fmtNum(n)}
          highlightKey={month || null}
          onSelect={k => setMonth(month === k ? '' : k)}
        />
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Витрати Meta по містах, $</h3>
          <span className="muted small">
            {spentByCity.cities > spentByCity.top.length ? `топ-${spentByCity.top.length} з ${spentByCity.cities} міст` : `${spentByCity.cities} міст`} · разом {fmtUsd(Math.round(spentByCity.total))} · клік — фільтр
          </span>
        </div>
        {spentByCity.top.length ? (
          <div className="city-spend">
            <BarList data={spentByCity.top} format={n => '$' + fmtNum(n)} activeKey={city} onSelect={k => setCity(city === k ? null : k)} />
          </div>
        ) : (
          <p className="muted">Немає даних про витрати Meta за цей період</p>
        )}
      </section>

      <section className="grid-3">
        <div className="card">
          <div className="card-head"><h3>Топ-10 міст</h3><span className="muted small">клік — фільтр</span></div>
          <BarList data={topCities} activeKey={city} onSelect={k => setCity(city === k ? null : k)} />
        </div>
        <div className="card">
          <div className="card-head"><h3>Типи РК</h3></div>
          <BarList data={byType} activeKey={type || null} onSelect={k => setType(type === k ? '' : k)} />
        </div>
        <div className="card">
          <div className="card-head"><h3>Найчастіші події</h3></div>
          <BarList data={topEvents} />
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Найближчі події з активною РК</h3>
          <span className="muted small">{upcoming.length ? `найближчі ${upcoming.length}` : ''}</span>
        </div>
        {upcoming.length === 0 ? (
          <p className="muted">Немає активних кампаній на майбутні події.</p>
        ) : (
          <ul className="upcoming">
            {upcoming.map(r => {
              const d = daysUntil(r.event_date)
              return (
                <li key={r.id}>
                  <div className={'days ' + (d !== null && d <= 3 ? 'soon' : '')}>
                    <b>{d === 0 ? 'сьогодні' : d}</b>
                    {d !== 0 && <span>{plural(d ?? 0, 'день', 'дні', 'днів')}</span>}
                  </div>
                  <div className="up-main">
                    <b>{r.event_name}</b>
                    <span className="muted small">{r.city} · {fmtDate(r.event_date)} · {r.campaign_type}</span>
                  </div>
                  <div className="up-budget">{r.daily_budget ? fmtUsd(r.daily_budget) + '/д' : r.total_budget ? fmtUsd(r.total_budget) : '—'}</div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function Kpi({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className={'kpi card' + (accent ? ' accent' : '')}>
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">{value}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
    </div>
  )
}

function AttentionItem({ tone, count, title, items }: { tone: string; count: number; title: string; items: Launch[] }) {
  return (
    <details className={'att att-' + tone}>
      <summary>
        <span className="att-count">{count}</span>
        <span className="att-title">{title}</span>
      </summary>
      <ul>
        {items.slice(0, 15).map(r => (
          <li key={r.id}><span className="muted">{r.year} №{r.row_no}</span> {r.event_name} · {r.city} · {fmtDate(r.event_date)}</li>
        ))}
        {items.length > 15 && <li className="muted">…і ще {items.length - 15}</li>}
      </ul>
    </details>
  )
}

export function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return many
  if (b === 1) return one
  if (b >= 2 && b <= 4) return few
  return many
}

function shiftDays(iso: string, d: number) {
  const t = new Date(iso + 'T00:00:00Z')
  t.setUTCDate(t.getUTCDate() + d)
  return t.toISOString().slice(0, 10)
}
