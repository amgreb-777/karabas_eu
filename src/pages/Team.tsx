import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import type { Invite, Member, Role } from '../types'
import { roleLabel } from '../App'
import { Icon } from '../components/Icon'

export default function Team({ role, myId }: { role: Role; myId: string }) {
  const [members, setMembers] = useState<Member[]>([])
  const [invites, setInvites] = useState<Invite[]>([])
  const [email, setEmail] = useState('')
  const [newRole, setNewRole] = useState<Role>('editor')
  const [err, setErr] = useState<string | null>(null)
  const isOwner = role === 'owner'

  async function load() {
    const [m, i] = await Promise.all([
      supabase.from('workspace_members').select('*').order('created_at'),
      supabase.from('workspace_invites').select('*').order('created_at'),
    ])
    setMembers((m.data as Member[]) ?? [])
    setInvites((i.data as Invite[]) ?? [])
  }
  useEffect(() => {
    load()
  }, [])

  async function invite(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)
    const { error } = await supabase.from('workspace_invites').insert({ email: email.trim().toLowerCase(), role: newRole, invited_by: myId })
    if (error) return setErr(error.message)
    setEmail('')
    load()
  }
  async function changeRole(m: Member, r: Role) {
    const { error } = await supabase.from('workspace_members').update({ role: r }).eq('user_id', m.user_id)
    if (error) setErr(error.message)
    load()
  }
  async function removeMember(m: Member) {
    if (!confirm(`Видалити ${m.email} з команди?`)) return
    const { error } = await supabase.from('workspace_members').delete().eq('user_id', m.user_id)
    if (error) setErr(error.message)
    load()
  }
  async function cancelInvite(i: Invite) {
    await supabase.from('workspace_invites').delete().eq('email', i.email)
    load()
  }

  return (
    <div className="page team">
      <div className="page-head">
        <div>
          <h1>Команда</h1>
          <p className="muted">Хто має доступ до робочого простору запусків.</p>
        </div>
      </div>

      {isOwner && (
        <form className="card invite-form" onSubmit={invite}>
          <h3>Запросити колегу</h3>
          <p className="muted small">Додайте email — після реєстрації з цією адресою людина автоматично отримає доступ.</p>
          <div className="invite-row">
            <input type="email" required placeholder="email@karabas.com" value={email} onChange={e => setEmail(e.target.value)} />
            <select value={newRole} onChange={e => setNewRole(e.target.value as Role)}>
              <option value="editor">Редактор</option>
              <option value="viewer">Перегляд</option>
              <option value="owner">Власник</option>
            </select>
            <button className="btn primary"><Icon name="mail" />Запросити</button>
          </div>
          {err && <div className="notice err">{err}</div>}
        </form>
      )}

      <div className="card">
        <h3>Учасники · {members.length}</h3>
        <ul className="member-list">
          {members.map(m => (
            <li key={m.user_id}>
              <span className="avatar">{m.email[0]?.toUpperCase()}</span>
              <div className="member-main">
                <b>{m.email}</b>
                {m.user_id === myId && <span className="muted small"> (ви)</span>}
              </div>
              {isOwner && m.user_id !== myId ? (
                <>
                  <select value={m.role} onChange={e => changeRole(m, e.target.value as Role)}>
                    <option value="owner">Власник</option>
                    <option value="editor">Редактор</option>
                    <option value="viewer">Перегляд</option>
                  </select>
                  <button className="btn ghost icon-only" title="Видалити" aria-label="Видалити" onClick={() => removeMember(m)}><Icon name="trash" /></button>
                </>
              ) : (
                <span className={'role-badge role-' + m.role}>{roleLabel(m.role)}</span>
              )}
            </li>
          ))}
        </ul>
      </div>

      {invites.length > 0 && (
        <div className="card">
          <h3>Очікують реєстрації · {invites.length}</h3>
          <ul className="member-list">
            {invites.map(i => (
              <li key={i.email}>
                <span className="avatar pending"><Icon name="mail" size={14} /></span>
                <div className="member-main"><b>{i.email}</b></div>
                <span className={'role-badge role-' + i.role}>{roleLabel(i.role)}</span>
                {isOwner && <button className="btn ghost icon-only" title="Скасувати" aria-label="Скасувати" onClick={() => cancelInvite(i)}><Icon name="close" /></button>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card muted small roles-help">
        <b>Ролі:</b> Власник — керує командою та даними; Редактор — додає та змінює запуски; Перегляд — лише читає дашборд і таблицю.
      </div>
    </div>
  )
}
