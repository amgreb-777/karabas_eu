import { useEffect } from 'react'
import { fmtDate, fmtDateTime, fmtNum, fmtMoney, fmtMoneyCents, launchNo } from '../lib/format'
import type { SpendChange, SpendReport, StatusChange } from '../lib/activity'
import { Icon } from './Icon'
import { baseCurrency } from '../lib/money'

const SHOWN = 30
const STATUS_SHOWN = 15

/** «Стоп (Статус показа: Завершена)» → «Завершена». */
const shortStatus = (s: string | null) => (s ? s.replace(/^(?:Стоп|Активна) \(Статус показа: (.+)\)$/, '$1') : '—')

/** Суми звіту — у валюті кабінету групи (без перерахунку), підсумки — в основній валюті простору. */
const signed = (n: number, cur: string) => (n === 0 ? fmtMoneyCents(0, cur) : `${n > 0 ? '+' : '−'}${fmtMoneyCents(Math.abs(n), cur)}`)

/** Міні-звіт після натискання «Оновити витрати»: витрати, статуси груп і дати показів — що змінилось, чого Meta не віддала. */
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
  const base = report.currency ?? baseCurrency()
  const statuses = report.status_changes ?? []
  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="card spend-report" role="dialog" aria-modal="true" aria-labelledby="spend-report-title">
        <div className="sr-head">
          <div>
            <h2 id="spend-report-title">Дані з Meta оновлено</h2>
            <p className="muted small">{fmtDateTime(report.synced_at)} · події з датою від {fmtDate(report.from)}</p>
          </div>
          <button className="btn ghost icon-only" onClick={onClose} aria-label="Закрити"><Icon name="close" /></button>
        </div>

        <div className="sr-stats">
          <div><span>Перевірено</span><b>{fmtNum(report.checked)}</b><small>{fmtNum(report.adsets)} груп у Meta</small></div>
          <div><span>Змінено</span><b>{fmtNum(report.updated)}</b><small>{report.no_impressions ? `${fmtNum(report.no_impressions)} ще без показів` : 'подій'}</small></div>
          <div><span>Приріст</span><b className={report.delta > 0 ? 'up' : undefined}>{signed(report.delta, base)}</b><small>за це оновлення</small></div>
          <div><span>Разом витрачено</span><b>{fmtMoney(report.total, base)}</b><small>по перевірених подіях</small></div>
        </div>

        {report.status_updated !== undefined && (
          <p className="sr-meta small">
            <span><Icon name="refresh" size={14} /> Статус групи: змінено <b>{fmtNum(report.status_updated)}</b></span>
            <span>Перший / останній показ: оновлено <b>{fmtNum(report.dates_updated ?? 0)}</b>{report.dates_incomplete && <span className="muted"> (не всі — Meta відповідала повільно, натисніть ще раз)</span>}</span>
          </p>
        )}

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

        {statuses.length > 0 && (
          <details className="sr-status">
            <summary>Змінені статуси груп ({fmtNum(statuses.length)})</summary>
            <ul className="sr-list">
              {statuses.slice(0, STATUS_SHOWN).map(c => <StatusRow key={c.id} c={c} onOpen={() => onOpen(c.id)} />)}
            </ul>
            {statuses.length > STATUS_SHOWN && <p className="muted small sr-more">І ще {fmtNum(statuses.length - STATUS_SHOWN)} — повний перелік у «Журналі».</p>}
          </details>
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
  const cur = c.currency ?? baseCurrency()
  return (
    <li>
      <button className="sr-row" onClick={onOpen} title="Відкрити запуск">
        <span className="sr-no">№{launchNo(c)}</span>
        <span className="sr-name">
          <b>{c.event_name ?? '—'}</b>
          <span className="muted small">{[c.city, c.event_date ? fmtDate(c.event_date) : null].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="sr-sum">
          <span className="muted small">{c.from === null ? '—' : fmtMoneyCents(c.from, cur)} → </span>{fmtMoneyCents(c.to, cur)}
        </span>
        <span className={'sr-delta' + (d > 0 ? ' up' : '')}>{signed(d, cur)}</span>
      </button>
    </li>
  )
}

function StatusRow({ c, onOpen }: { c: StatusChange; onOpen: () => void }) {
  return (
    <li>
      <button className="sr-row sr-row-status" onClick={onOpen} title="Відкрити запуск">
        <span className="sr-no">№{launchNo(c)}</span>
        <span className="sr-name">
          <b>{c.event_name ?? '—'}</b>
          <span className="muted small">{[c.city, c.event_date ? fmtDate(c.event_date) : null].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="sr-sum"><span className="muted small">{shortStatus(c.from)} → </span>{shortStatus(c.to)}</span>
      </button>
    </li>
  )
}
