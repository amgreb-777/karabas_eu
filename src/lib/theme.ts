import { useEffect, useState } from 'react'

export type Theme = 'light' | 'dark' | 'gray'
const KEY = 'theme'
const ORDER: Theme[] = ['light', 'dark', 'gray']
export const THEME_LABEL: Record<Theme, string> = { light: 'світла', dark: 'темна', gray: 'сіра' }
const BAR: Record<Theme, string> = { light: '#f6f5f2', dark: '#121212', gray: '#2f3237' }

function stored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY)
    return ORDER.includes(v as Theme) ? (v as Theme) : null
  } catch {
    return null
  }
}

const systemDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false

/** Тема інтерфейсу: вибрана вручну (зберігається в браузері) або системна, поки нічого не вибрано. */
export function useTheme() {
  const [chosen, setChosen] = useState<Theme | null>(stored)
  const [sys, setSys] = useState<Theme>(() => (systemDark() ? 'dark' : 'light'))

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    const on = () => setSys(mq.matches ? 'dark' : 'light')
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  const theme = chosen ?? sys
  useEffect(() => {
    const root = document.documentElement
    if (chosen) root.dataset.theme = chosen
    else delete root.dataset.theme
    document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', BAR[theme]))
  }, [chosen, theme])

  const cycle = () => {
    const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length]
    setChosen(next)
    try {
      localStorage.setItem(KEY, next)
    } catch { /* ignore */ }
  }
  return { theme, next: ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length], cycle }
}
