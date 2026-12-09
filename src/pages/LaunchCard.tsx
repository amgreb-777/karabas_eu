import { useMemo, useState } from 'react'
import type { Launch } from '../types'
import type { ReportsApi } from '../lib/useReports'
import { downloadReport, openReport, uniqueLabel } from '../lib/useReports'
import { adsManagerUrl, daysUntil, eventTimeSource, fmtDate, fmtDateTime, fmtNum, fmtUsd, fmtUsdCents, launchNo, needsReport, TEATR_SOURCE } from '../lib/format'
import { fillDays, useLaunchCard } from '../lib/launchCard'
import { ColumnChart } from '../components/Charts'
import { Icon } from '../components/Icon'
import AdsetAds from '../components/AdsetAds'

const WEEKDAY = new Intl.DateTimeFormat('uk-UA', { weekday: 'short', timeZone: 'UTC' })
const weekday = (iso: string) => WEEKDAY.format(new Date(iso.slice(0, 10) + 'T00:00:00Z'))

function plural(n: number, [one, few, many]: [string, string, string]) {
  const m10 = n % 10, m100 = n % 100
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many
}
const days = (n: number) => `${n} ${plural(n, ['день', 'дні', 'днів'])}`

// Дата й час завершення групи за розкладом Meta — у київському часі
const KYIV_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' })
const KYIV_TIME = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' })
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86400_000)
/** Статуси, за яких група ще показується (або от-от почне). */
const RUNNING = new Set(['ACTIVE', 'IN_PROCESS', 'PENDING_REVIEW', 'WITH_ISSUES'])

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
  /** Після зміни статусу групи в Meta — перечитати запуски (колонка «Статус групи в Meta»). */
  onChanged?: () => void
}

/** Групу можна вимкнути, поки вона крутиться (або чекає на перевірку чи зупинена кампанією). */
const CAN_PAUSE = new Set(['ACTIVE', 'IN_PROCESS', 'PENDING_REVIEW', 'WITH_ISSUES', 'CAMPAIGN_PAUSED'])
const CAN_RESUME = new Set(['PAUSED', 'ADSET_PAUSED'])

/** Картка запуску: усі дані події, статистика з Meta по днях. */
export default function LaunchCard({ launch, loading, reports, canEdit, onBack, onEdit, onChanged }: Props) {
  const card = useLaunchCard(launch)
  const [showTable, setShowTable] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)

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

  const st = s?.adset_status ?? null
  const toggle: 'PAUSED' | 'ACTIVE' | null = !canEdit || !l.adset_id || !st ? null : CAN_PAUSE.has(st) ? 'PAUSED' : CAN_RESUME.has(st) ? 'ACTIVE' : null
  const switchAdset = async () => {
    if (!toggle) return
    const name = s?.adset_name ? `«${s.adset_name}»` : l.adset_id
    const ask = toggle === 'PAUSED'
      ? `Вимкнути групу оголошень ${name} у Meta? Реклама перестане показуватися.`
      : `Увімкнути групу оголошень ${name} у Meta? Реклама знову почне показуватися й витрачати бюджет.`
    if (!confirm(ask)) return
    setSwitching(true)
    try {
      const now = await card.setAdsetStatus(toggle)
      setToast(toggle === 'PAUSED' ? `Групу вимкнено · Meta: ${META_STATUS[now ?? ''] ?? now?.toLowerCase() ?? '—'}` : `Групу увімкнено · Meta: ${META_STATUS[now ?? ''] ?? now?.toLowerCase() ?? '—'}`)
      onChanged?.()
      card.refreshAds()
    } catch (e) {
      setToast(`Не вдалося: ${(e as Error).message}`)
    } finally {
      setSwitching(false)
    }
  }

  // План — дата завершення групи в розкладі Meta; факт — останній день з показами саме цієї групи
  const endAt = s?.adset_end ? new Date(s.adset_end) : null
  const planStop = endAt ? KYIV_DAY.format(endAt) : null
  const stillRunning = !!st && RUNNING.has(st) && (!endAt || endAt.getTime() > Date.now())
  const factStop = stillRunning ? null : lastDay
  const planNote = planStop
    ? `о ${KYIV_TIME.format(endAt!)} за розкладом`
    : s ? (l.adset_id ? 'без дати завершення' : 'немає ID групи') : undefined
  const factNote = stillRunning
    ? `ще показується${lastDay ? ` · останній показ ${fmtDate(lastDay)}` : ''}`
    : factStop && planStop
      ? (() => { const d = dayDiff(planStop, factStop); return d > 0 ? `на ${days(d)} раніше плану` : d < 0 ? `на ${days(-d)} пізніше плану` : 'за планом' })()
      : !factStop && s ? 'показів не було' : undefined

  const timeline: { label: string; date: string | null; note?: string; tone?: string }[] = [
    { label: 'Задача на запуск', date: l.task_date },
    { label: 'Старт РК', date: l.start_date },
    { label: 'Перший показ', date: firstDay, tone: 'good' },
    { label: 'Зупинка · план', date: planStop, note: planNote },
    { label: 'Зупинка · факт', date: factStop, note: factNote, tone: factStop ? 'done' : undefined },
    { label: l.event_time ? `Дата події · ${l.event_time}` : 'Дата події', date: l.event_date, tone: 'accent', note: until !== null ? (until > 0 ? `через ${days(until)}` : until === 0 ? 'сьогодні' : `${days(-until)} тому`) : undefined },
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
          <span><Icon name="calendar" size={15} />{l.event_date ? `${weekday(l.event_date)}, ${fmtDate(l.event_date)}` : '—'}{l.event_time && <b className="etime-strong" title={`Час події ${eventTimeSource(l.event_time_source)}`}>{l.event_time}</b>}</span>
          {l.city && <span>{l.city}</span>}
          <span className={'pill ' + (l.status === 'в показе' ? 'pill-on' : 'pill-off')}>{l.status}</span>
          {st && <span className="muted small">Meta: {META_STATUS[st] ?? st.toLowerCase()}</span>}
          {factStop && <span className="lc-stopped small" title="Останній день з показами цієї групи оголошень"><Icon name="pause" size={12} />зупинено {fmtDate(factStop)}</span>}
          {toggle && (
            <button type="button" className={'btn small lc-adset-btn' + (toggle === 'PAUSED' ? ' danger' : '')} onClick={switchAdset} disabled={switching || card.syncing}
              title={toggle === 'PAUSED' ? 'Зупинити покази цієї групи оголошень у Meta' : 'Відновити покази цієї групи оголошень у Meta'}>
              <Icon name={switching ? 'refresh' : toggle === 'PAUSED' ? 'pause' : 'play'} size={14} className={switching ? 'spin' : undefined} />
              {switching ? (toggle === 'PAUSED' ? 'Вимикаю…' : 'Вмикаю…') : toggle === 'PAUSED' ? 'Вимкнути адсет' : 'Увімкнути адсет'}
            </button>
          )}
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
        <Kpi
          label="Продаж білетів факт"
          value={l.tickets_sold != null ? fmtNum(l.tickets_sold) : '—'}
          sub={l.tickets_sold == null ? 'події немає у звіті продажів'
            : [l.tickets_detail?.sum ? `${fmtNum(Math.round(l.tickets_detail.sum))} грн` : null,
               l.tickets_detail?.by === 'moved' ? `у звіті дата ${fmtDate(l.tickets_detail.report_date, true)}` : null,
               l.tickets_synced_at ? `звіт на ${fmtDateTime(l.tickets_synced_at)}` : null].filter(Boolean).join(' · ')}
          title={l.tickets_detail?.sessions.map(x => `${x.session}: ${fmtNum(x.qty)} шт (продано ${fmtNum(x.sold)}, у реалізації ${fmtNum(x.reserved)})`).join('\n')}
        />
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

      <AdsetAds data={card.ads} syncing={card.adsSyncing} error={card.adsErr} hasAdset={!!l.adset_id} onRefresh={card.refreshAds} />

      <div className="lc-grid">
        <section className="card lc-section">
          <h2>Дані запуску</h2>
          <dl className="lc-dl">
            <Field k="Дата події" v={l.event_date ? `${weekday(l.event_date)}, ${fmtDate(l.event_date)}` : null} />
            <Field k="Час події" v={l.event_time ? `${l.event_time} · ${eventTimeSource(l.event_time_source)}` : null} />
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

function Kpi({ label, value, sub, accent, title }: { label: string; value: string; sub?: string; accent?: boolean; title?: string }) {
  return (
    <div className={'card kpi' + (accent ? ' accent' : '')} title={title || undefined}>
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
