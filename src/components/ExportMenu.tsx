import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'

export type ExportFormat = 'csv' | 'xlsx' | 'pdf'

const OPTIONS: { id: ExportFormat; title: string; ext: string; note: string }[] = [
  { id: 'xlsx', title: 'Excel', ext: '.xlsx', note: 'Оформлена таблиця з підсумками, фільтрами й аркушем «По містах»' },
  { id: 'pdf', title: 'PDF', ext: '.pdf', note: 'Фірмовий звіт для друку чи надсилання керівництву' },
  { id: 'csv', title: 'CSV', ext: '.csv', note: 'Усі поля без оформлення — для Google Таблиць та імпорту' },
]

/** Кнопка «Експорт» з вибором формату. Експортуються лише відфільтровані рядки. */
export default function ExportMenu({ count, busy, onPick }: { count: number; busy: ExportFormat | null; onPick: (f: ExportFormat) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  return (
    <div className="export-menu" ref={ref}>
      <button
        className={'btn' + (busy ? ' is-busy' : '')}
        onClick={() => setOpen(v => !v)}
        disabled={!!busy}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Завантажити відфільтровані рядки: Excel, PDF або CSV"
      >
        <Icon name="download" />
        <span className="hide-sm">{busy ? `Готую ${busy.toUpperCase()}…` : 'Експорт'}</span>
        <span className="caret" aria-hidden>▾</span>
      </button>
      {open && (
        <div className="export-pop" role="menu">
          <div className="export-pop-head">Завантажити {count.toLocaleString('uk-UA')} рядк. за поточними фільтрами</div>
          {OPTIONS.map(o => (
            <button key={o.id} role="menuitem" className="export-opt" onClick={() => { setOpen(false); onPick(o.id) }}>
              <span className={'export-badge ' + o.id}>{o.ext}</span>
              <span className="export-txt">
                <b>{o.title}</b>
                <small>{o.note}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
