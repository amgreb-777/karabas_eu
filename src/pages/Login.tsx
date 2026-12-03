import { useState } from 'react'
import { supabase } from '../supabase'

export default function Login() {
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ type: 'err' | 'ok'; text: string } | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      } else if (mode === 'up') {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
        if (error) throw error
        if (!data.session) setMsg({ type: 'ok', text: 'Акаунт створено. Перевірте пошту та підтвердіть email, потім увійдіть.' })
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin })
        if (error) throw error
        setMsg({ type: 'ok', text: 'Лист для відновлення пароля надіслано.' })
      }
    } catch (err) {
      const m = (err as Error).message
      setMsg({ type: 'err', text: m === 'Invalid login credentials' ? 'Невірний email або пароль' : m })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <div className="brand big">
          <span className="logo">K</span>
          <div className="brand-text">
            <strong>Карабас</strong>
            <span>Робочий простір запусків РК</span>
          </div>
        </div>
        <h1>{mode === 'in' ? 'Вхід' : mode === 'up' ? 'Реєстрація' : 'Відновлення пароля'}</h1>
        <label className="field">
          <span>Email</span>
          <input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} />
        </label>
        {mode !== 'reset' && (
          <label className="field">
            <span>Пароль</span>
            <input type="password" required minLength={6} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={password} onChange={e => setPassword(e.target.value)} />
          </label>
        )}
        {msg && <div className={'notice ' + msg.type}>{msg.text}</div>}
        <button className="btn primary block" disabled={busy}>
          {busy ? 'Зачекайте…' : mode === 'in' ? 'Увійти' : mode === 'up' ? 'Створити акаунт' : 'Надіслати лист'}
        </button>
        <div className="login-links">
          {mode !== 'in' && <button type="button" className="link" onClick={() => setMode('in')}>Вже є акаунт? Увійти</button>}
          {mode !== 'up' && <button type="button" className="link" onClick={() => setMode('up')}>Реєстрація</button>}
          {mode !== 'reset' && <button type="button" className="link" onClick={() => setMode('reset')}>Забули пароль?</button>}
        </div>
        <p className="hint">Перший зареєстрований користувач стає власником простору. Інших учасників власник запрошує в розділі «Команда».</p>
      </form>
    </div>
  )
}
