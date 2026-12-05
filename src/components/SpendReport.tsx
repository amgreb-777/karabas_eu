import { useEffect } from 'react'
import { fmtDate, fmtDateTime, fmtNum, fmtUsd, fmtUsdCents, launchNo } from '../lib/format'
import type { SpendChange, SpendReport } from '../lib/activity'
import { Icon } from './Icon'

const SHOWN = 30

const signed = (n: number) => (n === 0 ? fmtUsdCents(0) : `${n > 0 ? '+' : '−'}${fmtUsdCents(Math.abs(n))}`)

/** Міні-звіт після натискання «Оновити витрати»: що перевірили, що змінилось, чого Meta не віддала. */
export default function SpendReportDialog({ report, onClose, onOpen }: {
  report: SpendReport
  onClose: () => void
  onOpen: (launchId: number) => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rest = report.changes.length - SHOWN
  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="card spend-report" role="dialog" aria-modal="true" aria-labelledby="spend-report-title">
        <div className="sr-head">
          <div>
            <h2 id="spend-report-title">Витрати оновлено</h2>
            <p className="muted small">{fmtDateTime(report.synced_at)} · події з датою від {fmtDate(report.from)}</p>
          </div>
          <button className="btn ghost icon-only" onClick={onClose} aria-label="Закрити"><Icon name="close" /></button>
        </div>

        <div className="sr-stats">
          <div><span>Перевірено</span><b>{fmtNum(report.checked)}</b><small>{fmtNum(report.adsets)} груп у Meta</small></div>
          <div><span>Змінено</span><b>{fmtNum(report.updated)}</b><small>{report.no_impressions ? `${fmtNum(report.no_impressions)} ще без показів` : 'подій'}</small></div>
          <div><span>Приріст</span><b className={report.delta > 0 ? 'up' : undefined}>{signed(report.delta)}</b><small>за це оновлення</small></div>
          <div><span>Разом витрачено</span><b>{fmtUsd(report.total)}</b><small>по перевірених подіях</small></div>
        </div>

        {report.changes.length > 0 ? (
          <>
            <h3 className="sr-sub">Що змінилось</h3>
            <ul className="sr-list">
              {report.changes.slice(0, SHOWN).map(c => <ChangeRow key={c.id} c={c} onOpen={() => onOpen(c.id)} />)}
            </ul>
            {rest > 0 && <p className="muted small sr-more">І ще {fmtNum(rest)} — повний перелік у «Журналі».</p>}
          </>
        ) : (
          <p className="sr-empty muted">Нових витрат немає — суми збігаються з Meta.</p>
        )}

        {report.failed.length > 0 && (
          <div className="notice warn sr-failed">
            <b>Meta не віддала дані по {fmtNum(report.failed.length)} групах</b>
            <ul>
              {report.failed.slice(0, 10).map(f => (
                <li key={f.id}>
                  ID {f.id}{f.launches.length > 0 && ` · ${f.launches.map(l => `№${launchNo(l)} ${l.event_name ?? ''}`.trim()).join(', ')}`}
                  <span className="muted"> — {f.error}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="sr-foot">
          <span className="muted small"><Icon name="activity" size={14} /> Звіт записано в журнал дій</span>
          <button className="btn primary" onClick={onClose}>Готово</button>
        </div>
      </div>
    </div>
  )
}

function ChangeRow({ c, onOpen }: { c: SpendChange; onOpen: () => void }) {
  const d = c.to - (c.from ?? 0)
  return (
    <li>
      <button className="sr-row" onClick={onOpen} title="Відкрити запуск">
        <span className="sr-no">№{launchNo(c)}</span>
        <span className="sr-name">
          <b>{c.event_name ?? '—'}</b>
          <span className="muted small">{[c.city, c.event_date ? fmtDate(c.event_date) : null].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="sr-sum">
          <span className="muted small">{c.from === null ? '—' : fmtUsdCents(c.from)} → </span>{fmtUsdCents(c.to)}
        </span>
        <span className={'sr-delta' + (d > 0 ? ' up' : '')}>{signed(d)}</span>
      </button>
    </li>
  )
}
