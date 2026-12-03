import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { LaunchReport } from '../types'
import { downloadReport, openReport, reportLabel, uniqueLabel } from '../lib/useReports'
import { Icon } from './Icon'

interface Props {
  reports: LaunchReport[] | undefined
  canEdit: boolean
  onUpload: (file: File) => Promise<void>
  onError: (msg: string) => void
  /** Показувати підпис поруч з іконкою (мобільні картки) */
  labelled?: boolean
}

export const REPORT_ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf'

/** Кнопка «Скачати звіт» для рядка запуску. */
export default function ReportButton({ reports, canEdit, onUpload, onError, labelled }: Props) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<CSSProperties>({})
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = reports ?? []

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node
      if (!box.current?.contains(t) && !menu.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const hide = () => setOpen(false)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    document.addEventListener('mousedown', close)
    document.addEventListener('touchstart', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('touchstart', close)
      document.removeEventListener('keydown', esc)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [open])

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Помилка')
    } finally {
      setBusy(false)
    }
  }

  if (list.length === 0) {
    if (!canEdit)
      return (
        <span className="rep" onClick={e => e.stopPropagation()}>
          <button className="rep-btn is-empty" disabled title="Звіту ще немає" aria-label="Звіту ще немає">
            <Icon name="download" size={16} />
            {labelled && <span>Немає звіту</span>}
          </button>
        </span>
      )
    return (
      <span className="rep" onClick={e => e.stopPropagation()}>
        <button
          className={'rep-btn is-add' + (busy ? ' is-busy' : '')}
          disabled={busy}
          title="Звіту ще немає — додати скриншот"
          aria-label="Додати звіт"
          onClick={() => input.current?.click()}
        >
          <Icon name="upload" size={16} />
          {labelled && <span>Додати звіт</span>}
        </button>
        <input
          ref={input}
          type="file"
          accept={REPORT_ACCEPT}
          hidden
          onChange={e => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) run(() => onUpload(f))
          }}
        />
      </span>
    )
  }

  const main = list[0]
  return (
    <span className="rep" ref={box} onClick={e => e.stopPropagation()}>
      <button
        className={'rep-btn' + (busy ? ' is-busy' : '')}
        disabled={busy}
        title={list.length === 1 ? `Скачати звіт: ${reportLabel(main)}` : `Звітів: ${list.length}`}
        aria-label="Скачати звіт"
        aria-haspopup={list.length > 1 ? 'menu' : undefined}
        aria-expanded={list.length > 1 ? open : undefined}
        onClick={e => {
          if (list.length === 1) return run(() => downloadReport(main))
          // Меню фіксоване до вікна, щоб не обрізалося скролом таблиці
          const r = e.currentTarget.getBoundingClientRect()
          const h = Math.min(60 + list.length * 40, 360)
          const right = Math.max(8, window.innerWidth - r.right)
          setPos(window.innerHeight - r.bottom > h + 12 ? { top: r.bottom + 6, right } : { bottom: window.innerHeight - r.top + 6, right })
          setOpen(o => !o)
        }}
      >
        <Icon name="download" size={16} />
        {labelled && <span>Скачати звіт</span>}
        {list.length > 1 && <b className="rep-count">{list.length}</b>}
      </button>
      {open && createPortal(
        <div className="rep-menu card" role="menu" style={pos} ref={menu} onClick={e => e.stopPropagation()}>
          {list.map((r, i) => (
            <div key={r.id} className="rep-item" role="menuitem">
              <button className="rep-dl" onClick={() => run(() => downloadReport(r))} title={r.file_name}>
                <Icon name="download" size={15} />
                <span>{uniqueLabel(list, i)}</span>
              </button>
              <button className="btn icon-only ghost small" onClick={() => run(() => openReport(r))} title="Переглянути" aria-label="Переглянути">
                <Icon name="eye" size={15} />
              </button>
            </div>
          ))}
          <button
            className="rep-all"
            onClick={() =>
              run(async () => {
                for (const r of list) {
                  await downloadReport(r)
                  await new Promise(res => setTimeout(res, 350))
                }
                setOpen(false)
              })
            }
          >
            Скачати всі ({list.length})
          </button>
        </div>,
        document.body,
      )}
    </span>
  )
}
