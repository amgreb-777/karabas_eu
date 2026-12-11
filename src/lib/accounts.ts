import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

/** Рекламний кабінет Meta з «Налаштувань» (таблиця ad_accounts). */
export type AdAccount = {
  id: string
  name: string | null
  currency: string
  business_id: string | null
  position: number
  active: boolean
  note: string | null
}

let cache: AdAccount[] | null = null
let pending: Promise<AdAccount[]> | null = null
const listeners = new Set<(a: AdAccount[]) => void>()

/** Завантажити кабінети заново (після змін у «Налаштуваннях»). */
export function reloadAdAccounts(): Promise<AdAccount[]> {
  pending = (async () => {
    const { data, error } = await supabase.from('ad_accounts').select('*').order('position').order('id')
    if (error) throw new Error(error.message)
    cache = (data ?? []) as AdAccount[]
    listeners.forEach(f => f(cache!))
    return cache
  })().finally(() => { pending = null })
  return pending
}

/** Підписка на зміни списку кабінетів (повертає відписку). */
export function onAdAccounts(f: (a: AdAccount[]) => void): () => void {
  listeners.add(f)
  return () => { listeners.delete(f) }
}

/** Кабінети, вже завантажені в пам'ять (null — ще не завантажені). */
export function adAccountsNow(): AdAccount[] | null {
  return cache
}

/** Усі кабінети (разом із вимкненими), відсортовані за порядком. */
export function useAdAccounts(): AdAccount[] | null {
  const [list, setList] = useState<AdAccount[] | null>(cache)
  useEffect(() => {
    listeners.add(setList)
    if (!cache && !pending) reloadAdAccounts().catch(() => {})
    else if (cache) setList(cache)
    return () => { listeners.delete(setList) }
  }, [])
  return list
}

/** ID активних кабінетів у заданому порядку. */
export function useActiveAccountIds(): string[] | null {
  const list = useAdAccounts()
  return list ? list.filter(a => a.active).map(a => a.id) : null
}

/** Старі правила для запусків, у яких кабінет ще не визначено (до появи «Налаштувань»). */
function legacyAccount(adsetId: string): string | null {
  if (/^1202\d{14}$/.test(adsetId)) return '1065768749678462'
  if (/^\d{13,14}$/.test(adsetId)) return '2561727168288'
  return null
}

/** Кабінет групи оголошень: визначений сервером, а якщо ще ні — за старими правилами
 *  (лише коли такий кабінет є в налаштуваннях) або єдиний активний кабінет. */
export function accountFor(adsetId: string, accountId?: string | null): AdAccount | null {
  const list = cache ?? []
  if (accountId) {
    const known = list.find(a => a.id === accountId)
    if (known) return known
    // Кабінету немає в «Налаштуваннях» — валюту беремо основну (першого активного кабінету)
    const currency = (list.find(a => a.active) ?? list[0])?.currency ?? 'USD'
    return { id: accountId, name: null, currency, business_id: null, position: 0, active: true, note: null }
  }
  const legacy = legacyAccount(adsetId)
  const byRule = legacy ? list.find(a => a.id === legacy) : undefined
  if (byRule) return byRule
  const active = list.filter(a => a.active)
  return active.length === 1 ? active[0] : null
}
