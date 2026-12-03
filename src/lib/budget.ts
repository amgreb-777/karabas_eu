// Категорії бюджету для дашборду: до якої статті витрат належить тип РК.
export type BudgetCategory = 'org' | 'teatr' | 'karabas' | 'image' | 'other'

// Колір закріплений за категорією (не за місцем у рейтингу) — див. --cat-* у styles.css
export const BUDGET_CATEGORIES: { key: BudgetCategory; label: string; color: string }[] = [
  { key: 'org', label: 'Бюджет організатора', color: 'var(--cat-org)' },
  { key: 'teatr', label: 'Бюджет ТЕАТР.ОРГ', color: 'var(--cat-teatr)' },
  { key: 'karabas', label: 'Бюджет Карабас', color: 'var(--cat-karabas)' },
  { key: 'image', label: 'Іміджева реклама', color: 'var(--cat-image)' },
  { key: 'other', label: 'Інше (не розподілено)', color: 'var(--cat-other)' },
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
