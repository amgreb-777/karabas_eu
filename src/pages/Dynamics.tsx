import DailySpend from '../components/DailySpend'

/** Окрема вкладка: динаміка витрат, показів і кліків Meta по днях / місяцях з порівнянням періодів. */
export default function Dynamics() {
  return (
    <div className="page dynamics">
      <div className="page-head">
        <div>
          <h1>Динаміка помісячно</h1>
          <p className="muted">Витрати, покази й кліки за посиланням з обох кабінетів Meta — по днях місяця або по місяцях року</p>
        </div>
      </div>
      <DailySpend />
    </div>
  )
}
