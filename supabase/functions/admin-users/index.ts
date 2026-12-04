// Керування учасниками робочого простору (лише для власника):
//  create — створює акаунт з тимчасовим паролем (без листів і підтвердження пошти)
//  reset  — видає новий тимчасовий пароль
//  delete — видаляє учасника разом з акаунтом
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
}

// Читабельний пароль без схожих символів (0/O, 1/l/I)
function tempPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  const chars = Array.from(bytes, b => alphabet[b % alphabet.length]).join('')
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`
}

const ROLES = ['owner', 'editor', 'viewer']

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: authData } = await admin.auth.getUser(jwt)
  const caller = authData?.user
  if (!caller) return json({ error: 'Потрібно увійти' }, 401)

  const { data: me } = await admin.from('workspace_members').select('role, email').eq('user_id', caller.id).maybeSingle()
  if (me?.role !== 'owner') return json({ error: 'Лише власник простору може керувати учасниками' }, 403)

  // Журнал дій: помилка запису не повинна зривати саму дію
  const log = async (action: string, details: Record<string, unknown>) => {
    const { error } = await admin.from('activity_log').insert({ user_id: caller.id, actor_email: me?.email ?? caller.email, action, details })
    if (error) console.error('activity_log', error.message)
  }

  let body: { action?: string; email?: string; role?: string; full_name?: string; user_id?: string }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Некоректний запит' }, 400)
  }

  if (body.action === 'create') {
    const email = (body.email ?? '').trim().toLowerCase()
    const role = body.role ?? 'editor'
    const fullName = (body.full_name ?? '').trim() || null
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Вкажіть коректний email (він буде логіном)' }, 400)
    if (!ROLES.includes(role)) return json({ error: 'Невідома роль' }, 400)

    const password = tempPassword()
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { must_change_password: true, full_name: fullName },
    })
    if (error || !data.user) {
      const msg = /already/i.test(error?.message ?? '') ? 'Користувач з таким email вже існує' : error?.message ?? 'Помилка створення'
      return json({ error: msg }, 409)
    }
    const { error: mErr } = await admin.from('workspace_members').upsert({ user_id: data.user.id, email, role, full_name: fullName })
    if (mErr) {
      await admin.auth.admin.deleteUser(data.user.id)
      return json({ error: mErr.message }, 500)
    }
    await log('member.create', { email, role, full_name: fullName, member_id: data.user.id })
    return json({ user_id: data.user.id, email, password })
  }

  if (body.action === 'reset') {
    if (!body.user_id) return json({ error: 'Не вказано користувача' }, 400)
    if (body.user_id === caller.id) return json({ error: 'Свій пароль змініть у розділі «Мій акаунт»' }, 400)
    const { data: member } = await admin.from('workspace_members').select('email, role').eq('user_id', body.user_id).maybeSingle()
    if (!member) return json({ error: 'Учасника не знайдено' }, 404)
    const password = tempPassword()
    const { error } = await admin.auth.admin.updateUserById(body.user_id, {
      password,
      user_metadata: { must_change_password: true },
    })
    if (error) return json({ error: error.message }, 500)
    await log('member.reset_password', { email: member.email, member_id: body.user_id })
    return json({ user_id: body.user_id, email: member.email, password })
  }

  if (body.action === 'delete') {
    if (!body.user_id) return json({ error: 'Не вказано користувача' }, 400)
    if (body.user_id === caller.id) return json({ error: 'Не можна видалити себе' }, 400)
    const { data: gone } = await admin.from('workspace_members').select('email, role, full_name').eq('user_id', body.user_id).maybeSingle()
    const { error } = await admin.auth.admin.deleteUser(body.user_id)
    if (error) return json({ error: error.message }, 500)
    await admin.from('workspace_members').delete().eq('user_id', body.user_id)
    await log('member.delete', { email: gone?.email ?? null, role: gone?.role ?? null, full_name: gone?.full_name ?? null, member_id: body.user_id })
    return json({ ok: true })
  }

  return json({ error: 'Невідома дія' }, 400)
})
