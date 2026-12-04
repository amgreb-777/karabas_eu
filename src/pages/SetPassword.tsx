import { useState } from 'react'
import { supabase } from '../supabase'
import { logActivity } from '../lib/activity'

/** Встановлення власного пароля: обов'язково після входу з тимчасовим паролем, або за бажанням. */
export default function SetPassword({ forced, onDone, onCancel }: { forced?: boolean; onDone: () => void; onCancel?: () => void }) {
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)
    if (p1.length < 8) return setErr('Пароль має містити щонайменше 8 символів')
    if (p1 !== p2) return setErr('Паролі не збігаються')
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: p1, data: { must_change_password: false } })
    setBusy(false)
    if (error) return setErr(/different from the old/i.test(error.message) ? 'Новий пароль має відрізнятися від тимчасового' : error.message)
    logActivity('password.change', null, forced ? { first: true } : {})
    onDone()
  }

  const form = (
    <form className="login card" onSubmit={submit}>
      <h1>{forced ? 'Придумайте свій пароль' : 'Змінити пароль'}</h1>
      {forced && <p className="muted small" style={{ margin: 0 }}>Ви увійшли з тимчасовим паролем. Встановіть власний — далі входитимете з ним.</p>}
      <label className="field">
        <span>Новий пароль</span>
        <input type="password" required minLength={8} autoComplete="new-password" value={p1} onChange={e => setP1(e.target.value)} />
      </label>
      <label className="field">
        <span>Повторіть пароль</span>
        <input type="password" required minLength={8} autoComplete="new-password" value={p2} onChange={e => setP2(e.target.value)} />
      </label>
      {err && <div className="notice err">{err}</div>}
      <button className="btn primary block" disabled={busy}>{busy ? 'Збереження…' : 'Зберегти пароль'}</button>
      {forced ? (
        <button type="button" className="link" onClick={() => supabase.auth.signOut()}>Вийти</button>
      ) : (
        <button type="button" className="link" onClick={onCancel}>Скасувати</button>
      )}
    </form>
  )
  return forced ? <div className="login-wrap">{form}</div> : <div className="modal-backdrop">{form}</div>
}
