import { useMemo } from 'react'
import type { Launch } from '../types'
import { BUDGET_CATEGORIES, budgetCategory, type BudgetCategory } from '../lib/budget'
import { useAdsetSpend } from '../lib/adsetSpend'
import { kyivDay, useDailySpend } from '../lib/accountSpend'
import { fmtUsdCents } from '../lib/format'

/** Фіксований курс для перерахунку підсумків у гривню. */
export const UAH_RATE = 47

const MONTHS_GEN = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня']
const MONTHS_NOM = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень']
const MONTHS_LOC = ['січні', 'лютому', 'березні', 'квітні', 'травні', 'червні', 'липні', 'серпні', 'вересні', 'жовтні', 'листопаді', 'грудні']

const NUM = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (n: number) => NUM.format(n)
const uah = (n: number) => `${NUM.format(n * UAH_RATE)} ₴`

const DAY = 86_400_000
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
const dm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`
const monthIdx = (iso: string) => Number(iso.slice(5, 7)) - 1
/** «+ 30 листопада» / «+ 28–30 листопада» — дні тижня поза обраним місяцем. */
function extraDays(days: string[]) {
  if (!days.length) return null
  const a = Number(days[0].slice(8, 10)), b = Number(days[days.length - 1].slice(8, 10))
  return `+ ${a === b ? a : `${a}–${b}`} ${MONTHS_GEN[monthIdx(days[0])]}`
}

interface Week {
  n: number
  start: string
  end: string
  outside: string[] // дні тижня поза місяцем
  partial: boolean // тиждень ще не завершився
}

type Cell = { all: number; inMonth: number }

/** Розділ «Тижні × тип бюджету»: витрати по календарних тижнях пн–нд обраного місяця в доларах і гривнях. */
export default function BudgetWeeks({ period, launches }: { period: string; launches: Launch[] }) {
  const isMonth = /^\d{4}-\d{2}$/.test(period)
  const month = isMonth ? period : null
  const data = useAdsetSpend(month)
  const daily = useDailySpend(month)
  const today = kyivDay()

  const table = useMemo(() => {
    if (!month || !data.rows || !data.since || !data.until) return null
    // Група → тип бюджету: з запуску в базі; якщо групи там немає — за префіксом назви групи чи кампанії
    const typeOf = new Map<string, string | null>()
    for (const l of launches) if (l.adset_id && !typeOf.has(l.adset_id)) typeOf.set(l.adset_id, l.campaign_type)
    const catCache = new Map<string, BudgetCategory>()
    const catOf = (id: string, name: string | null, campaign: string | null): BudgetCategory => {
      let c = catCache.get(id)
      if (c) return c
      const t = typeOf.get(id)
      c = t ? budgetCategory(t) : budgetCategory((name ?? '').split(' / ')[0])
      if (c === 'other' && !t) c = budgetCategory(campaign)
      catCache.set(id, c)
      return c
    }

    const weeks: Week[] = []
    for (let s = data.since, n = 1; s <= data.until; s = addDays(s, 7), n++) {
      const e = addDays(s, 6)
      const outside: string[] = []
      for (let d = s; d <= e; d = addDays(d, 1)) if (d.slice(0, 7) !== month) outside.push(d)
      weeks.push({ n, start: s, end: e, outside, partial: e >= today })
    }
    const cells = new Map<BudgetCategory, Cell[]>()
    const totals: Cell[] = weeks.map(() => ({ all: 0, inMonth: 0 }))
    for (const r of data.rows) {
      const w = Math.floor((Date.parse(r.day) - Date.parse(data.since)) / (7 * DAY))
      if (w < 0 || w >= weeks.length) continue
      const cat = catOf(r.adset_id, r.adset_name, r.campaign_name)
      if (!cells.has(cat)) cells.set(cat, weeks.map(() => ({ all: 0, inMonth: 0 })))
      const inMonth = r.day.slice(0, 7) === month
      for (const c of [cells.get(cat)![w], totals[w]]) {
        c.all += r.spend
        if (inMonth) c.inMonth += r.spend
      }
    }
    const rows = BUDGET_CATEGORIES.filter(c => cells.get(c.key)?.some(x => x.all > 0)).map(c => ({
      ...c,
      cells: cells.get(c.key)!,
      month: cells.get(c.key)!.reduce((s, x) => s + x.inMonth, 0),
    }))
    const monthTotal = totals.reduce((s, x) => s + x.inMonth, 0)
    const before = weeks.length ? totals[0].all - totals[0].inMonth : 0
    const after = weeks.length > 1 ? totals[weeks.length - 1].all - totals[weeks.length - 1].inMonth : 0
    return { weeks, rows, totals, monthTotal, before, after }
  }, [month, data.rows, data.since, data.until, launches, today])

  // Звірка з денним розрізом по кабінетах — лише завершені дні місяця (сьогоднішні дані Meta ще змінюються)
  const check = useMemo(() => {
    if (!month || !data.rows || !daily.rows) return null
    const done = (d: string) => d.slice(0, 7) === month && d < today
    const byAdsets = data.rows.filter(r => done(r.day)).reduce((s, r) => s + r.spend, 0)
    const byDays = daily.rows.filter(r => done(r.day)).reduce((s, r) => s + Number(r.spend), 0)
    if (!byDays && !byAdsets) return null
    return { byAdsets, diff: Math.round((byAdsets - byDays) * 100) / 100 }
  }, [month, data.rows, daily.rows, today])

  if (!month) {
    return (
      <section className="card bw">
        <div className="bw-head"><h2>Тижні × тип бюджету</h2></div>
        <p className="muted">Тижневий розріз будується для місяця — оберіть місяць угорі.</p>
      </section>
    )
  }

  const mi = monthIdx(`${month}-01`)
  const loc = MONTHS_LOC[mi]
  const nom = MONTHS_NOM[mi]
  return (
    <section className="card bw" aria-labelledby="bw-title">
      <div className="bw-head">
        <h2 id="bw-title">Тижні × тип бюджету</h2>
        <p className="muted small">долар зверху, гривня під ним за курсом {UAH_RATE} ₴/$ · колонки — справжні календарні тижні, «Разом» — лише {nom}</p>
      </div>

      {data.error && <div className="notice err">{data.error}</div>}
      {!data.error && !table && <p className="muted bw-loading">Завантажую витрати по групах оголошень з Meta…</p>}
      {table && !table.rows.length && <p className="muted">За {nom} витрат ще немає.</p>}

      {table && table.rows.length > 0 && (
        <>
          <div className="bw-scroll">
            <table className="bw-table">
              <thead>
                <tr>
                  <th scope="col" className="bw-type">Тип бюджету</th>
                  {table.weeks.map(w => (
                    <th scope="col" key={w.start}>
                      <span className="bw-wk">{w.n}-й тиждень</span>
                      <span className="bw-range">{dm(w.start)}–{dm(w.end)}</span>
                      <span className="bw-note">{[extraDays(w.outside), w.partial ? 'неповний' : null].filter(Boolean).join(' · ') || ' '}</span>
                    </th>
                  ))}
                  <th scope="col">
                    <span className="bw-wk">Разом</span>
                    <span className="bw-range">лише {nom}</span>
                    <span className="bw-note">{' '}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {table.rows.map(r => (
                  <tr key={r.key}>
                    <th scope="row" className="bw-type"><span className="bw-dot" style={{ background: r.color }} />{r.label}</th>
                    {r.cells.map((c, i) => <Num key={i} c={c} split={table.weeks[i].outside.length > 0} loc={loc} />)}
                    <td className="bw-sum"><b>{money(r.month)}</b><span className="bw-uah">{uah(r.month)}</span></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="bw-type">Загальний підсумок</th>
                  {table.totals.map((c, i) => <Num key={i} c={c} split={table.weeks[i].outside.length > 0} loc={loc} />)}
                  <td className="bw-sum"><b>{money(table.monthTotal)}</b><span className="bw-uah">{uah(table.monthTotal)}</span></td>
                </tr>
              </tfoot>
            </table>
          </div>

          <p className="muted small bw-foot">
            Колонки — справжні календарні тижні пн–нд.
            {table.before > 0 && <> Перший тиждень захоплює {extraDays(table.weeks[0].outside)!.slice(2)} і приносить {fmtUsdCents(table.before)} з попереднього місяця — у колонці «Разом» їх немає, там лише {nom}.</>}
            {table.after > 0 && <> Останній тиждень заходить у наступний місяць ({fmtUsdCents(table.after)}) — у «Разом» ці дні теж не входять.</>}
            {check && (Math.abs(check.diff) < 0.01
              ? <> Підсумок за завершені дні збігається з денним розрізом по кабінетах до цента.</>
              : Math.abs(check.diff) < 1
                ? <> Підсумок за завершені дні відрізняється від денного розрізу на {fmtUsdCents(Math.abs(check.diff))} — округлення Meta по групах.</>
                : <> Підсумок за завершені дні відрізняється від денного розрізу на {fmtUsdCents(Math.abs(check.diff))} — дані Meta ще оновлюються, перевірте пізніше.</>)}
            {' '}У гривні — {uah(table.monthTotal)} за фіксованим курсом {UAH_RATE} ₴/$; це перерахунок підсумків, а не курс на дату кожної транзакції.
            {' '}Тип бюджету — з запуску в застосунку за ID групи, а для груп, яких там немає, — за назвою групи в кабінеті.
          </p>
        </>
      )}
    </section>
  )
}

function Num({ c, split, loc }: { c: Cell; split: boolean; loc: string }) {
  return (
    <td>
      <span className="bw-usd">{money(c.all)}</span>
      <span className="bw-uah">{uah(c.all)}</span>
      {split && c.all > 0 && <span className="bw-in">у {loc} {money(c.inMonth)}</span>}
    </td>
  )
}
