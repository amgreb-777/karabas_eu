// Категорії бюджету для дашборду: до якої статті витрат належить тип РК.
export type BudgetCategory = 'org' | 'teatr' | 'karabas' | 'image' | 'other'

export const BUDGET_CATEGORIES: { key: BudgetCategory; label: string }[] = [
  { key: 'org', label: 'Бюджет організатора' },
  { key: 'teatr', label: 'Бюджет ТЕАТР.ОРГ' },
  { key: 'karabas', label: 'Бюджет Карабас' },
  { key: 'image', label: 'Іміджева реклама' },
  { key: 'other', label: 'Інше (не розподілено)' },
]

export function budgetCategory(type: string | null | undefined): BudgetCategory {
  const t = (type ?? '').trim().toLowerCase()
  if (/teatr\.?\s*ogr|театр\.?\s*орг/.test(t)) return 'teatr'
  if (t.includes('карабас')) return 'karabas'
  if (t.startsWith('бюджет орг')) return 'org'
  if (
    t.startsWith('промо поста') ||
    t.includes('набір підписників') ||
    t.startsWith('регіони окремо') ||
    t.startsWith('регіональна сторінка') ||
    /^просмотр (відео|видео)/.test(t)
  )
    return 'image'
  return 'other'
}
