import { useState } from 'react'
import type { Launch } from '../types'
import DailySpend, { PeriodPicker } from '../components/DailySpend'
import BudgetWeeks from '../components/BudgetWeeks'
import { kyivDay } from '../lib/accountSpend'

/** Окрема вкладка: динаміка витрат, показів і кліків Meta по днях / місяцях з порівнянням періодів
 *  і тижневий розріз витрат за типами бюджету. */
export default function Dynamics({ launches }: { launches: Launch[] }) {
  const [period, setPeriod] = useState(() => kyivDay().slice(0, 7))
  return (
    <div className="page dynamics">
      <div className="page-head">
        <div>
          <h1>Динаміка помісячно</h1>
          <p className="muted">Витрати, покази й кліки за посиланням з рекламних кабінетів Meta — по днях місяця або по місяцях року</p>
        </div>
        <PeriodPicker period={period} onChange={setPeriod} />
      </div>
      <DailySpend period={period} onPeriodChange={setPeriod} />
      <BudgetWeeks period={period} launches={launches} />
    </div>
  )
}
