import { useMemo, useState } from 'react'
import type { Launch } from '../types'
import type { ReportsApi } from '../lib/useReports'
import { downloadReport, openReport, uniqueLabel } from '../lib/useReports'
import { adsManagerUrl, daysUntil, fmtDate, fmtDateTime, fmtNum, fmtUsd, fmtUsdCents, launchNo, needsReport, TEATR_SOURCE } from '../lib/format'
import { fillDays, useLaunchCard, type CompetitorAd } from '../lib/launchCard'
import { ColumnChart } from '../components/Charts'
import { Icon } from '../components/Icon'

const WEEKDAY = new Intl.DateTimeFormat('uk-UA', { weekday: 'short', timeZone: 'UTC' })
const weekday = (iso: string) => WEEKDAY.format(new Date(iso.slice(0, 10) + 'T00:00:00Z'))
const isoDay = (ts: string | null) => (ts ? new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' }) : null)
const diffDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)

function plural(n: number, [one, few, many]: [string, string, string]) {
  const m10 = n % 10, m100 = n % 100
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many
}
const days = (n: number) => `${n} ${plural(n, ['день', 'дні', 'днів'])}`

const META_STATUS: Record<string, string> = {
  ACTIVE: 'активна', PAUSED: 'на паузі', CAMPAIGN_PAUSED: 'кампанія на паузі', ADSET_PAUSED: 'на паузі',
  ARCHIVED: 'в архіві', DELETED: 'видалена', IN_PROCESS: 'обробляється', WITH_ISSUES: 'з помилками',
}

interface Props {
  launch: Launch | undefined
  loading: boolean
  reports: ReportsApi
  canEdit: boolean
  onBack: () => void
  onEdit: (id: number) => void
}

/** Картка запуску: усі дані події, статистика з Meta по днях і реклама конкурентів з бібліотеки реклами. */
export default function LaunchCard({ launch, loading, reports, canEdit, onBack, onEdit }: Props) {
  const card = useLaunchCard(launch)
  const [query, setQuery] = useState<string | null>(null)
  const [showTable, setShowTable] = useState(false)
  const [onlyDate, setOnlyDate] = useState(true)
  const [toast, setToast] = useState<string | null>(null)

  const series = useMemo(() => fillDays(card.daily), [card.daily])
  const chart = useMemo(() => series.map(d => ({
    key: d.day,
    label: fmtDate(d.day, true),
    value: d.spend,
    hint: `${weekday(d.day)}, ${fmtDate(d.day)} · ${fmtNum(d.link_clicks)} ${plural(d.link_clicks, ['клік', 'кліки', 'кліків'])} · ${fmtNum(d.purchases)} ${plural(d.purchases, ['покупка', 'покупки', 'покупок'])}`,
  })), [series])

  if (!launch) {
    return (
      <div className="page lcard-page">
        <button className="btn ghost back-btn" onClick={onBack}><Icon name="arrowLeft" />До запусків</button>
        <div className="empty-state card">{loading ? <p>Завантаження…</p> : <><h2>Запуск не знайдено</h2><p>Можливо, його видалили.</p></>}</div>
      </div>
    )
  }

  const l = launch
  const s = card.stats
  const spend = s?.spend ?? l.spent_usd
  const clicks = s?.link_clicks ?? null
  const purchases = s?.purchases ?? null
  const impressions = s?.impressions ?? null
  const until = daysUntil(l.event_date)
  const url = adsManagerUrl(l)
  const reps = reports.byLaunch.get(l.id) ?? []
  const firstDay = series[0]?.day ?? l.first_impression_date
  const lastDay = series[series.length - 1]?.day ?? l.last_impression_date

  // Конкуренти: за замовчуванням — ті, що згадують дату концерту
  const datedAds = card.ads.filter(a => a.date_match)
  const useDated = onlyDate && datedAds.length > 0
  const shownAds = useDated ? datedAds : card.ads
  const groups = groupAds(shownAds)
  const ourStart = firstDay ?? l.start_date
  const compStarts = shownAds.map(a => isoDay(a.start_time)).filter(Boolean).sort() as string[]
  const firstComp = compStarts[0] ?? null
  const compPages = new Set(shownAds.map(a => a.page_name ?? a.page_id)).size
  const stillRunning = groups.filter(g => !g.stop).length

  const timeline: { label: string; date: string | null; note?: string; tone?: string }[] = [
    { label: 'Задача на запуск', date: l.task_date },
    { label: 'Старт РК', date: l.start_date },
    { label: 'Перший показ', date: firstDay, tone: 'good' },
    { label: 'Останній показ', date: lastDay },
    { label: 'Дата події', date: l.event_date, tone: 'accent', note: until !== null ? (until > 0 ? `через ${days(until)}` : until === 0 ? 'сьогодні' : `${days(-until)} тому`) : undefined },
  ]

  return (
    <div className="page lcard-page">
      <div className="lc-top">
        <button className="btn ghost back-btn" onClick={onBack}><Icon name="arrowLeft" />До запусків</button>
        <div className="lc-actions">
          {url && <a className="btn" href={url} target="_blank" rel="noreferrer"><Icon name="external" />Ads Manager</a>}
          {l.event_url && <a className="btn" href={l.event_url} target="_blank" rel="noreferrer"><Icon name="external" />Сторінка події</a>}
          {canEdit && <button className="btn primary" onClick={() => onEdit(l.id)}><Icon name="table" />Редагувати</button>}
        </div>
      </div>

      <header className="lc-head">
        <p className="muted small">№{launchNo(l)} · {l.source === TEATR_SOURCE ? 'teatr.org' : 'Таблиця 2026'}{l.campaign_type ? ` · ${l.campaign_type}` : ''}</p>
        <h1>{l.event_name ?? 'Без назви'}</h1>
        <div className="lc-sub">
          <span><Icon name="calendar" size={15} />{l.event_date ? `${weekday(l.event_date)}, ${fmtDate(l.event_date)}` : '—'}</span>
          {l.city && <span>{l.city}</span>}
          <span className={'pill ' + (l.status === 'в показе' ? 'pill-on' : 'pill-off')}>{l.status}</span>
          {s?.adset_status && <span className="muted small">Meta: {META_STATUS[s.adset_status] ?? s.adset_status.toLowerCase()}</span>}
        </div>
      </header>

      <section className="card lc-timeline" aria-label="Ключові дати">
        {timeline.map(t => (
          <div key={t.label} className={'lc-tl' + (t.tone ? ' ' + t.tone : '') + (t.date ? '' : ' empty')}>
            <span className="lc-dot" />
            <span className="lc-tl-label">{t.label}</span>
            <b>{t.date ? fmtDate(t.date) : '—'}</b>
            {t.note && <span className="muted small">{t.note}</span>}
          </div>
        ))}
      </section>

      <section className="lc-kpis">
        <Kpi label="Витрачено" value={fmtUsdCents(spend)} sub={l.total_budget ? `з бюджету ${fmtUsd(l.total_budget)}` : l.daily_budget ? `${fmtUsd(l.daily_budget)} / день` : undefined} />
        <Kpi label="Кліки по посиланню" value={fmtNum(clicks)} sub={clicks && spend ? `${fmtUsdCents(spend / clicks)} за клік` : undefined} />
        <Kpi label="Конверсії (покупки)" value={fmtNum(purchases)} sub={purchases && spend ? `${fmtUsdCents(spend / purchases)} за покупку` : 'покупки на сайті з Meta'} accent={!!purchases} />
        <Kpi label="Покази" value={fmtNum(impressions)} sub={s?.reach ? `охоплення ${fmtNum(s.reach)}` : undefined} />
        <Kpi label="CTR по посиланню" value={clicks && impressions ? `${fmtNum((clicks / impressions) * 100, 2)}%` : '—'} sub={impressions && spend ? `CPM ${fmtUsdCents((spend / impressions) * 1000)}` : undefined} />
      </section>

      <section className="card lc-section">
        <div className="lc-sec-head">
          <div>
            <h2>Витрати по днях</h2>
            <p className="muted small">
              {card.syncing ? 'Оновлюю з Meta…' : s ? `Дані Meta на ${fmtDateTime(s.synced_at)}` : l.adset_id ? 'Ще не завантажено' : 'У запуску немає ID групи оголошень'}
              {s?.adset_name && <> · група «{s.adset_name}»</>}
            </p>
          </div>
          {l.adset_id && (
            <button className="btn" onClick={card.refreshStats} disabled={card.syncing}>
              <Icon name="refresh" className={card.syncing ? 'spin' : undefined} /><span className="hide-sm">Оновити з Meta</span>
            </button>
          )}
        </div>
        {(card.statsErr || s?.error) && <div className="notice err">{card.statsErr ?? s?.error}</div>}
        <ColumnChart
          data={chart}
          height={240}
          format={n => fmtUsd(n)}
          ariaLabel="Витрати по днях"
          emptyText={card.syncing || !card.loaded ? 'Завантаження…' : 'Показів ще не було'}
        />
        {series.length > 0 && (
          <>
            <button className="link-btn lc-toggle" onClick={() => setShowTable(v => !v)} aria-expanded={showTable}>
              {showTable ? 'Сховати таблицю' : `Таблиця по днях (${series.length})`} <span aria-hidden>{showTable ? '▴' : '▾'}</span>
            </button>
            {showTable && (
              <div className="table-wrap lc-days">
                <table className="table">
                  <thead>
                    <tr><th>День</th><th className="num">Витрати</th><th className="num">Покази</th><th className="num">Охоплення</th><th className="num">Кліки</th><th className="num">Покупки</th></tr>
                  </thead>
                  <tbody>
                    {series.map(d => (
                      <tr key={d.day} className={d.spend ? '' : 'muted'}>
                        <td className="nowrap">{weekday(d.day)}, {fmtDate(d.day)}</td>
                        <td className="num">{fmtUsdCents(d.spend)}</td>
                        <td className="num">{fmtNum(d.impressions)}</td>
                        <td className="num">{fmtNum(d.reach)}</td>
                        <td className="num">{fmtNum(d.link_clicks)}</td>
                        <td className="num">{fmtNum(d.purchases)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>Разом</th>
                      <th className="num">{fmtUsdCents(series.reduce((a, d) => a + d.spend, 0))}</th>
                      <th className="num">{fmtNum(series.reduce((a, d) => a + d.impressions, 0))}</th>
                      <th className="num">{fmtNum(s?.reach)}</th>
                      <th className="num">{fmtNum(series.reduce((a, d) => a + d.link_clicks, 0))}</th>
                      <th className="num">{fmtNum(series.reduce((a, d) => a + d.purchases, 0))}</th>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      <section className="card lc-section">
        <div className="lc-sec-head">
          <div>
            <h2>Конкуренти в бібліотеці реклами</h2>
            <p className="muted small">Оголошення інших сторінок з показами в Україні за пів року до події. Сторінки Karabas не враховуються.</p>
          </div>
        </div>
        <form className="lc-search" onSubmit={e => { e.preventDefault(); card.runSearch((query ?? card.search?.query ?? '').trim() || undefined) }}>
          <label className="search">
            <Icon name="search" size={16} />
            <input
              type="search"
              value={query ?? card.search?.query ?? ''}
              placeholder="Назва події або артиста"
              onChange={e => setQuery(e.target.value)}
              aria-label="Пошук у бібліотеці реклами"
            />
          </label>
          <button className="btn" type="submit" disabled={card.searching}>
            <Icon name="refresh" className={card.searching ? 'spin' : undefined} />{card.searching ? 'Шукаю…' : 'Шукати'}
          </button>
        </form>
        {(card.searchErr || card.search?.error) && <div className="notice err">{card.searchErr ?? card.search?.error}</div>}

        {card.search && !card.search.error && (
          card.ads.length ? (
            <>
              <div className="lc-comp-sum">
                <div><span>{useDated ? 'З датою нашого концерту' : 'Оголошень інших сторінок'}</span><b>{fmtNum(groups.length)}</b>
                  <small>{compPages} {plural(compPages, ['сторінка', 'сторінки', 'сторінок'])}{stillRunning ? ` · ${stillRunning} ще крутиться` : ''}</small></div>
                <div><span>Перший старт конкурента</span><b>{firstComp ? fmtDate(firstComp) : '—'}</b>
                  <small>{firstComp && ourStart ? compareStart(diffDays(ourStart, firstComp)) : ' '}</small></div>
                <div><span>Наш перший показ</span><b>{ourStart ? fmtDate(ourStart) : '—'}</b><small>{lastDay ? `останній ${fmtDate(lastDay)}` : ' '}</small></div>
              </div>
              {!datedAds.length && l.event_date && (
                <p className="muted small lc-foot">
                  Жодне оголошення не згадує дату {fmtDate(l.event_date, true)} — найімовірніше, це та сама подія в інших містах чи датах.
                </p>
              )}
              {datedAds.length > 0 && datedAds.length < card.ads.length && (
                <div className="seg lc-seg" role="group" aria-label="Які оголошення показати">
                  <button className={onlyDate ? 'on' : ''} onClick={() => setOnlyDate(true)}>З датою концерту ({groupAds(datedAds).length})</button>
                  <button className={!onlyDate ? 'on' : ''} onClick={() => setOnlyDate(false)}>Усі знайдені ({groupAds(card.ads).length})</button>
                </div>
              )}
              <ul className="lc-ads">
                {groups.map(g => <CompetitorRow key={g.key} g={g} />)}
              </ul>
            </>
          ) : (
            <p className="muted">За запитом «{card.search.query}» оголошень інших сторінок про цю подію не знайдено. Спробуйте коротший запит, наприклад лише ім’я артиста.</p>
          )
        )}
        {card.search && <p className="muted small lc-foot">Пошук «{card.search.query}» · {fmtDateTime(card.search.searched_at)} · {fmtNum(card.search.found)} {plural(card.search.found, ['оголошення', 'оголошення', 'оголошень'])} інших сторінок · однакові креативи об’єднано</p>}
      </section>

      <div className="lc-grid">
        <section className="card lc-section">
          <h2>Дані запуску</h2>
          <dl className="lc-dl">
            <Field k="Тип РК" v={l.campaign_type} />
            <Field k="Статус" v={l.status} />
            <Field k="Добовий бюджет" v={l.daily_budget != null ? fmtUsd(l.daily_budget) : null} />
            <Field k="Загальний бюджет" v={l.total_budget != null ? fmtUsd(l.total_budget) : null} />
            <Field k="Уточнення бюджету" v={l.budget_note} />
            <Field k="Витрачено (таблиця)" v={l.spent_usd != null ? fmtUsdCents(l.spent_usd) : null} />
            <Field k="ID групи" v={l.adset_id} mono />
            <Field k="Група в Meta" v={s?.adset_name} />
            <Field k="Старт групи в Meta" v={s?.adset_start ? fmtDateTime(s.adset_start) : null} />
            <Field k="Завершення групи" v={s?.adset_end ? fmtDateTime(s.adset_end) : null} />
            <Field k="Статус групи в Meta" v={l.meta_status} />
            <Field k="Запуск" v={l.is_launched ? 'так' : 'ні'} />
            {needsReport(l) && <Field k="Звіт" v={l.is_reported ? 'так' : 'ні'} />}
            <Field k="Примітка" v={l.note} />
            <Field k="Примітка (Meta)" v={l.meta_comment} />
            <Field k="Посилання в оголошенні" v={l.meta_ad_link} link />
            <Field k="Посилання на крео" v={l.creative_link} link />
            <Field k="Сторінка події" v={l.event_url} link />
            <Field k="Оновлено" v={fmtDateTime(l.updated_at)} />
          </dl>
        </section>

        <div className="lc-col">
          {(l.brief || l.headline || l.ad_text) && (
            <section className="card lc-section">
              <h2>Тексти</h2>
              {l.brief && <><h3>Завдання на запуск</h3><p className="lc-text">{l.brief}</p></>}
              {l.headline && <><h3>Заголовок</h3><p className="lc-text">{l.headline}</p></>}
              {l.ad_text && <><h3>Текст оголошення</h3><p className="lc-text">{l.ad_text}</p></>}
            </section>
          )}
          <section className="card lc-section">
            <h2>Звіти</h2>
            {reps.length ? (
              <ul className="lc-reps">
                {reps.map((r, i) => (
                  <li key={r.id}>
                    <span>{uniqueLabel(reps, i)}</span>
                    <span className="lc-rep-actions">
                      <button className="btn ghost small" onClick={() => openReport(r).catch(e => setToast((e as Error).message))}><Icon name="eye" size={15} />Переглянути</button>
                      <button className="btn ghost small" onClick={() => downloadReport(r).catch(e => setToast((e as Error).message))}><Icon name="download" size={15} />Скачати</button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">{needsReport(l) ? 'Звіту ще немає.' : 'Для таблиці teatr.org звіт не потрібен.'}</p>}
          </section>
        </div>
      </div>
      {toast && <div className="toast" role="status" onAnimationEnd={() => setToast(null)}>{toast}</div>}
    </div>
  )
}

function compareStart(d: number) {
  if (d === 0) return 'того ж дня, що й ми'
  return d < 0 ? `на ${days(-d)} раніше за нас` : `на ${days(d)} пізніше за нас`
}

function Kpi({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className={'card kpi' + (accent ? ' accent' : '')}>
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">{value}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
    </div>
  )
}

function Field({ k, v, link, mono }: { k: string; v: string | null | undefined; link?: boolean; mono?: boolean }) {
  return (
    <>
      <dt>{k}</dt>
      <dd className={mono ? 'mono' : undefined}>
        {!v ? <span className="muted">—</span> : link && /^https?:\/\//.test(v) ? <a href={v} target="_blank" rel="noreferrer">{v}</a> : v}
      </dd>
    </>
  )
}

interface AdGroup {
  key: string
  ad: CompetitorAd
  count: number
  start: string | null
  stop: string | null
  dateMatch: boolean
  cityMatch: boolean
}

/** Однаковий креатив однієї сторінки часто запущено кількома оголошеннями — показуємо його одним рядком. */
function groupAds(ads: CompetitorAd[]): AdGroup[] {
  const map = new Map<string, AdGroup>()
  for (const a of ads) {
    const key = [a.page_id ?? a.page_name, a.title ?? '', (a.body ?? '').slice(0, 200)].join('|')
    const start = isoDay(a.start_time)
    const stop = a.stop_time ? isoDay(a.stop_time) : null
    const g = map.get(key)
    if (!g) {
      map.set(key, { key, ad: a, count: 1, start, stop, dateMatch: a.date_match, cityMatch: a.city_match })
      continue
    }
    g.count++
    if (start && (!g.start || start < g.start)) g.start = start
    // Фініш групи — найпізніший; якщо хоч одне ще активне, то «досі крутиться»
    g.stop = g.stop === null || stop === null ? null : stop > g.stop ? stop : g.stop
    g.dateMatch ||= a.date_match
    g.cityMatch ||= a.city_match
  }
  return [...map.values()].sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''))
}

function CompetitorRow({ g }: { g: AdGroup }) {
  const a = g.ad
  const ran = g.start ? diffDays(g.start, g.stop ?? new Date().toISOString().slice(0, 10)) + 1 : null
  return (
    <li className="lc-ad">
      <div className="lc-ad-main">
        <b>{a.page_name ?? 'Сторінка'}</b>
        {a.title && <span className="lc-ad-title">{a.title}</span>}
        {a.body && <span className="muted small lc-ad-body">{a.body}</span>}
        <span className="lc-badges">
          {g.dateMatch && <span className="lc-badge good">дата концерту</span>}
          {g.cityMatch && <span className="lc-badge">місто</span>}
          {g.count > 1 && <span className="lc-badge">{g.count} {plural(g.count, ['оголошення', 'оголошення', 'оголошень'])}</span>}
          {a.platforms?.length ? <span className="muted small">{a.platforms.map(p => p.toLowerCase().replace('_', ' ')).join(', ')}</span> : null}
        </span>
      </div>
      <div className="lc-ad-dates">
        <span><small>Старт</small>{g.start ? fmtDate(g.start) : '—'}</span>
        <span><small>Фініш</small>{g.stop ? fmtDate(g.stop) : <i className="lc-live">досі крутиться</i>}</span>
        {ran !== null && <span className="muted small">{days(ran)}</span>}
        {a.snapshot_url && <a className="link-btn small" href={a.snapshot_url} target="_blank" rel="noreferrer">У бібліотеці <Icon name="external" size={12} /></a>}
      </div>
    </li>
  )
}
