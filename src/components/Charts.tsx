import { useEffect, useRef, useState } from 'react'

export interface Datum {
  key: string
  label: string
  value: number
  hint?: string
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    setW(Math.max(240, ref.current.clientWidth))
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width)))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

function niceMax(v: number) {
  if (v <= 0) return 1
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  const n = v / p
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10
  return step * p
}

/** Вертикальна стовпчикова діаграма з підказкою при наведенні. */
export function ColumnChart({
  data,
  height = 240,
  format = (n: number) => String(n),
  highlightKey,
  onSelect,
  ariaLabel,
  emptyText = 'Немає даних за цей період',
}: {
  data: Datum[]
  height?: number
  format?: (n: number) => string
  highlightKey?: string | null
  onSelect?: (key: string) => void
  ariaLabel: string
  emptyText?: string
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const max0 = niceMax(Math.max(0, ...data.map(d => d.value)))
  const tickFmt = (v: number) => (max0 >= 10000 && v > 0 ? format(v / 1000) + 'k' : format(v))
  const longest = Math.max(...[0, 0.25, 0.5, 0.75, 1].map(t => tickFmt(t * max0).length))
  const pad = { top: 16, right: 8, bottom: 28, left: 14 + longest * 6.6 }
  const iw = width - pad.left - pad.right
  const ih = height - pad.top - pad.bottom
  const max = max0
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(t => t * max)
  const band = iw / Math.max(1, data.length)
  const barW = Math.max(4, Math.min(44, band * 0.62))
  const y = (v: number) => pad.top + ih - (v / max) * ih
  const labelEvery = band < 40 ? Math.ceil(40 / band) : 1
  const peak = data.reduce((m, d, i) => (d.value > (data[m]?.value ?? -1) ? i : m), 0)

  return (
    <div className="chart" ref={ref} style={{ height }}>
      {width > 0 && data.every(d => !d.value) && <div className="chart-empty">{emptyText}</div>}
      {width > 0 && data.some(d => d.value) && <svg width={width} height={height} role="img" aria-label={ariaLabel}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'grid'} />
            <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">{tickFmt(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.left + band * i + (band - barW) / 2
          const top = y(d.value)
          const h = Math.max(0, pad.top + ih - top)
          const r = Math.min(4, h, barW / 2)
          const dim = highlightKey && highlightKey !== d.key
          const path = h > 0
            ? `M${x},${pad.top + ih} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${pad.top + ih} Z`
            : ''
          return (
            <g key={d.key}>
              {path && <path d={path} className={'bar' + (hover === i ? ' hover' : '') + (dim ? ' dim' : '')} />}
              {(i === peak || hover === i) && d.value > 0 && (
                <text x={x + barW / 2} y={top - 6} textAnchor="middle" className="bar-label">{format(d.value)}</text>
              )}
              {i % labelEvery === 0 && (
                <text x={pad.left + band * i + band / 2} y={height - 8} textAnchor="middle" className="tick">{d.label}</text>
              )}
              <rect
                x={pad.left + band * i}
                y={pad.top}
                width={band}
                height={ih}
                fill="transparent"
                style={{ cursor: onSelect ? 'pointer' : 'default' }}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => onSelect?.(d.key)}
              />
            </g>
          )
        })}
      </svg>}
      {hover !== null && data[hover] && (
        <div
          className="tooltip"
          style={{
            left: Math.min(width - 150, Math.max(0, pad.left + band * hover + band / 2 - 75)),
            top: Math.max(0, y(data[hover].value) - 64),
          }}
        >
          <div className="tt-title">{data[hover].hint ?? data[hover].label}</div>
          <div className="tt-value">{format(data[hover].value)}</div>
        </div>
      )}
    </div>
  )
}

/** Горизонтальний рейтинг з підписами — читається і на телефоні. */
export function BarList({
  data,
  format = (n: number) => String(n),
  onSelect,
  activeKey,
}: {
  data: Datum[]
  format?: (n: number) => string
  onSelect?: (key: string) => void
  activeKey?: string | null
}) {
  const max = Math.max(1, ...data.map(d => d.value))
  return (
    <ul className="barlist">
      {data.map(d => (
        <li key={d.key}>
          <button
            type="button"
            className={'barlist-row' + (activeKey === d.key ? ' active' : '') + (activeKey && activeKey !== d.key ? ' dim' : '')}
            onClick={() => onSelect?.(d.key)}
            title={`${d.label}: ${format(d.value)}${d.hint ? ' · ' + d.hint : ''}`}
          >
            <span className="barlist-label">{d.label}</span>
            <span className="barlist-track"><span className="barlist-fill" style={{ width: `${(d.value / max) * 100}%` }} /></span>
            <span className="barlist-value">{format(d.value)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Сегментована шкала-частка (наприклад, «звіт здано» з усіх запущених). */
export function Meter({ value, total, label }: { value: number; total: number; label: string }) {
  const pct = total ? Math.round((value / total) * 100) : 0
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <b>{pct}%</b>
      </div>
      <div className="meter-track" role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={value} aria-label={label}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="meter-foot muted small">{value} з {total}</div>
    </div>
  )
}
