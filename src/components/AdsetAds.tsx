import { Fragment, useState } from 'react'
import type { AdItem, AdMedia, LaunchAds } from '../lib/launchCard'
import { fmtDateTime, fmtNum, fmtMoneyCents } from '../lib/format'
import { Icon } from './Icon'

const AD_STATUS: Record<string, [string, 'on' | 'off' | 'warn']> = {
  ACTIVE: ['активне', 'on'], IN_PROCESS: ['обробляється', 'on'], PENDING_REVIEW: ['на перевірці', 'on'],
  PAUSED: ['вимкнене', 'off'], ADSET_PAUSED: ['група на паузі', 'off'], CAMPAIGN_PAUSED: ['кампанія на паузі', 'off'],
  ARCHIVED: ['в архіві', 'off'], DELETED: ['видалене', 'off'], WITH_ISSUES: ['з помилками', 'warn'], DISAPPROVED: ['відхилене', 'warn'],
  PREAPPROVED: ['попередньо схвалене', 'on'], PENDING_BILLING_INFO: ['чекає оплати', 'warn'],
}
const TYPE: Record<AdItem['creative']['type'], string> = {
  image: 'зображення', video: 'відео', carousel: 'карусель', dynamic: 'динамічне крео (кілька варіантів)', post: 'наявний допис',
}
// Те, що сервер не переклав
const tidy = (v: string) => v.replace('frequently_in', 'часто бувають')

function statusChip(st: string | null) {
  if (!st) return null
  const [label, tone] = AD_STATUS[st] ?? [st.toLowerCase(), 'off' as const]
  return <span className={'meta-st ' + tone}>{label}</span>
}

/** Довгий текст: перші рядки, решта — за кнопкою. */
function LongText({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 260 || text.split('\n').length > 5
  return (
    <div className="ad-text">
      <p className={long && !open ? 'clamped' : undefined}>{text}</p>
      {long && <button type="button" className="link-btn" onClick={() => setOpen(v => !v)}>{open ? 'згорнути' : 'показати повністю'}</button>}
    </div>
  )
}

function Media({ media, name }: { media: AdMedia[]; name: string }) {
  const [i, setI] = useState(0)
  const [broken, setBroken] = useState<Set<string>>(new Set())
  const cur = media[i]
  if (!cur) return <div className="ad-media empty"><Icon name="eye" size={22} /><span>Без превʼю</span></div>
  return (
    <div className="ad-media">
      <a className="ad-main" href={cur.url} target="_blank" rel="noreferrer" title="Відкрити зображення в повному розмірі">
        {broken.has(cur.url)
          ? <span className="ad-broken">Посилання на картинку застаріло — оновіть дані з Meta</span>
          : <img src={cur.url} alt={`Крео: ${name}`} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(b => new Set(b).add(cur.url))} />}
        {cur.kind === 'video' && !broken.has(cur.url) && <span className="ad-play" aria-hidden><Icon name="play" size={18} /></span>}
      </a>
      {media.length > 1 && (
        <div className="ad-thumbs" role="group" aria-label="Варіанти крео">
          {media.map((m, k) => (
            <button key={m.url} type="button" className={k === i ? 'on' : ''} onClick={() => setI(k)} aria-label={`Варіант ${k + 1}${m.kind === 'video' ? ' (відео)' : ''}`}>
              <img src={m.url} alt="" loading="lazy" referrerPolicy="no-referrer" />
              {m.kind === 'video' && <span className="ad-play small" aria-hidden><Icon name="play" size={10} /></span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Rows({ label, items, render }: { label: string; items: string[]; render?: (s: string) => React.ReactNode }) {
  if (!items.length) return null
  return (
    <div className="ad-row">
      <span className="ad-label">{label}{items.length > 1 && <span className="muted"> · {items.length} варіанти</span>}</span>
      <div className="ad-vals">{items.map((x, k) => <div key={k}>{render ? render(x) : x}</div>)}</div>
    </div>
  )
}

type SetAdStatus = (adId: string, status: 'PAUSED' | 'ACTIVE') => Promise<string | null>

/** Кнопка біля статусу: вимкнути / увімкнути оголошення в Meta (за налаштованим статусом оголошення). */
function AdToggle({ ad, n, onSet }: { ad: AdItem; n: number; onSet: SetAdStatus }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const target: 'PAUSED' | 'ACTIVE' | null = ad.status === 'ACTIVE' ? 'PAUSED' : ad.status === 'PAUSED' ? 'ACTIVE' : null
  if (!target) return null
  const run = async () => {
    const ask = target === 'PAUSED'
      ? `Вимкнути оголошення ${n}${ad.name ? ` «${ad.name}»` : ''} у Meta? Воно перестане показуватися.`
      : `Увімкнути оголошення ${n}${ad.name ? ` «${ad.name}»` : ''} у Meta? Воно знову почне показуватися, якщо група й кампанія активні.`
    if (!confirm(ask)) return
    setBusy(true)
    setMsg(null)
    try {
      const now = await onSet(ad.id, target)
      setMsg({ ok: true, text: `${target === 'PAUSED' ? 'Вимкнено' : 'Увімкнено'} · Meta: ${(now && AD_STATUS[now]?.[0]) ?? now?.toLowerCase() ?? '—'}` })
    } catch (e) {
      setMsg({ ok: false, text: `Не вдалося: ${(e as Error).message}` })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button type="button" className={'btn small ad-toggle' + (target === 'PAUSED' ? ' danger' : '')} onClick={run} disabled={busy}
        title={target === 'PAUSED' ? 'Зупинити покази цього оголошення в рекламному кабінеті Meta' : 'Відновити покази цього оголошення в рекламному кабінеті Meta'}>
        <Icon name={busy ? 'refresh' : target === 'PAUSED' ? 'pause' : 'play'} size={13} className={busy ? 'spin' : undefined} />
        {busy ? (target === 'PAUSED' ? 'Вимикаю…' : 'Вмикаю…') : target === 'PAUSED' ? 'Вимкнути' : 'Увімкнути'}
      </button>
      {msg && <span className={'small ad-toggle-msg' + (msg.ok ? ' muted' : ' err-text')} role="status">{msg.text}</span>}
    </>
  )
}

function AdCard({ ad, n, onSetStatus }: { ad: AdItem; n: number; onSetStatus?: SetAdStatus }) {
  const c = ad.creative
  const s = ad.stats
  const ctr = s && s.impressions ? (s.link_clicks / s.impressions) * 100 : null
  const link = (u: string) => <a href={u} target="_blank" rel="noreferrer" className="ad-link">{u}</a>
  return (
    <article className="ad-card">
      <Media media={c.media} name={ad.name ?? ''} />
      <div className="ad-body">
        <div className="ad-head">
          <div>
            <div className="ad-title">
              <b>Оголошення {n}</b>{statusChip(ad.effective_status)}
              {onSetStatus && <AdToggle ad={ad} n={n} onSet={onSetStatus} />}
            </div>
            <div className="muted small ad-name" title={ad.name ?? ''}>{ad.name}</div>
          </div>
          <div className="ad-links">
            {ad.preview_link && <a className="btn small" href={ad.preview_link} target="_blank" rel="noreferrer"><Icon name="eye" size={14} />Превʼю</a>}
            {c.post_link && <a className="btn small" href={c.post_link} target="_blank" rel="noreferrer"><Icon name="external" size={14} />Допис</a>}
            {c.instagram_link && <a className="btn small" href={c.instagram_link} target="_blank" rel="noreferrer"><Icon name="external" size={14} />Instagram</a>}
          </div>
        </div>

        {(ad.issues.length > 0 || ad.review.length > 0) && (
          <div className="notice err small">{[...ad.issues, ...ad.review].join(' · ')}</div>
        )}

        {s && (
          <div className="ad-stats">
            <span><b>{fmtMoneyCents(s.spend)}</b> витрачено</span>
            <span><b>{fmtNum(s.impressions)}</b> показів</span>
            <span><b>{fmtNum(s.link_clicks)}</b> кліків{ctr !== null && <> · CTR {fmtNum(ctr, 2)}%</>}</span>
            <span><b>{fmtNum(s.purchases)}</b> покупок{s.purchases > 0 && <> · {fmtMoneyCents(s.spend / s.purchases)}</>}</span>
            <span>охоплення {fmtNum(s.reach)} · частота {fmtNum(s.frequency, 2)}</span>
          </div>
        )}

        <div className="ad-rows">
          <Rows label="Основний текст" items={c.texts} render={t => <LongText text={t} />} />
          <Rows label="Заголовок" items={c.headlines} />
          <Rows label="Опис" items={c.descriptions} />
          <Rows label="Посилання" items={c.links} render={link} />
          <Rows label="Кнопка" items={c.ctas} />
          {c.url_tags && <Rows label="UTM-мітки" items={[c.url_tags]} render={u => <code className="ad-code">{u}</code>} />}
          <Rows label="Відео" items={c.video_links} render={link} />
          <div className="ad-row">
            <span className="ad-label">Крео</span>
            <div className="ad-vals"><div>{TYPE[c.type]}{c.name ? <span className="muted"> · {c.name}</span> : null}</div></div>
          </div>
          <div className="ad-row">
            <span className="ad-label">ID</span>
            <div className="ad-vals mono"><div>оголошення {ad.id}{c.id ? ` · крео ${c.id}` : ''}</div></div>
          </div>
          {(ad.created_time || ad.updated_time) && (
            <div className="ad-row">
              <span className="ad-label">Дати</span>
              <div className="ad-vals"><div>{ad.created_time ? `створено ${fmtDateTime(ad.created_time)}` : null}{ad.updated_time ? ` · змінено ${fmtDateTime(ad.updated_time)}` : ''}</div></div>
            </div>
          )}
        </div>
      </div>
    </article>
  )
}

/** Розділ картки: налаштування групи оголошень і кожне оголошення з крео. */
export default function AdsetAds({ data, syncing, error, hasAdset, onRefresh, onSetAdStatus }: {
  data: LaunchAds | null
  syncing: boolean
  error: string | null
  hasAdset: boolean
  onRefresh: () => void
  /** Лише для власника й редакторів: вимкнути / увімкнути оголошення в Meta */
  onSetAdStatus?: SetAdStatus
}) {
  const ads = data?.ads ?? []
  const live = ads.filter(a => a.effective_status === 'ACTIVE').length
  const set = data?.adset
  return (
    <section className="card lc-section lc-ads">
      <div className="lc-sec-head">
        <div>
          <h2>Оголошення в групі{ads.length ? <span className="muted"> · {ads.length}{live ? `, активних ${live}` : ''}</span> : null}</h2>
          <p className="muted small">
            {syncing ? 'Завантажую з Meta…' : data ? `Дані Meta на ${fmtDateTime(data.synced_at)}` : hasAdset ? 'Ще не завантажено' : 'У запуску немає ID групи оголошень'}
            {set?.name && <> · група «{set.name}»</>}
          </p>
        </div>
        {hasAdset && (
          <button className="btn" onClick={onRefresh} disabled={syncing}>
            <Icon name="refresh" className={syncing ? 'spin' : undefined} /><span className="hide-sm">Оновити</span>
          </button>
        )}
      </div>
      {(error || data?.error) && <div className="notice err">{error ?? data?.error}</div>}

      {set && set.settings.length > 0 && (
        <details className="ad-settings" open>
          <summary>Налаштування групи оголошень</summary>
          <dl className="lc-dl">
            {set.settings.map(([k, v]) => (
              <Fragment key={k}><dt>{k}</dt><dd>{tidy(v)}</dd></Fragment>
            ))}
          </dl>
        </details>
      )}

      {ads.length > 0
        ? <div className="ad-list">{ads.map((a, k) => <AdCard key={a.id} ad={a} n={k + 1} onSetStatus={onSetAdStatus} />)}</div>
        : !syncing && data && !data.error && <p className="muted">У групі немає оголошень.</p>}
    </section>
  )
}
