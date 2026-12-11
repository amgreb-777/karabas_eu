import { CURRENCY_NAME, currencySymbol, useCurrency } from '../lib/money'

const RATE = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 4 })

/** Перемикач валюти сум у шапці: валюта кабінету / EUR / UAH (за курсом НБУ). Вибір зберігається в браузері. */
export default function CurrencySwitch() {
  const c = useCurrency()
  if (c.options.length < 2) return null
  const rate = c.latestUah ? `Курс НБУ: 1 ${currencySymbol(c.code)} = ${RATE.format(c.latestUah)} ₴` : null
  const title = [`Суми показано: ${CURRENCY_NAME[c.code] ?? c.code}`, rate, 'Натисніть, щоб змінити валюту'].filter(Boolean).join('\n')
  return (
    <label className="btn ghost cur-switch" title={title}>
      <span className="cur-sym" aria-hidden>{currencySymbol(c.code)}</span>
      <span className="cur-code" aria-hidden>{c.code}</span>
      <select aria-label="Валюта сум" value={c.code} onChange={e => c.set(e.target.value)}>
        {c.options.map(o => (
          <option key={o} value={o}>{`${o} · ${CURRENCY_NAME[o] ?? o}`}</option>
        ))}
      </select>
    </label>
  )
}
