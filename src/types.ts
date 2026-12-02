export type Role = 'owner' | 'editor' | 'viewer'

export interface Launch {
  id: number
  row_no: number
  campaign_type: string | null
  task_date: string | null
  start_date: string | null
  event_date: string | null
  event_name: string | null
  city: string | null
  event_url: string | null
  adset_id: string | null
  status: string
  daily_budget: number | null
  total_budget: number | null
  budget_note: string | null
  note: string | null
  creative_link: string | null
  is_launched: boolean
  is_reported: boolean
  brief: string | null
  ad_text: string | null
  headline: string | null
  meta_status: string | null
  meta_ad_link: string | null
  first_impression_date: string | null
  last_impression_date: string | null
  spent_usd: number | null
  meta_comment: string | null
  source: string
  created_at: string
  updated_at: string
}

export type LaunchDraft = Partial<Omit<Launch, 'id' | 'created_at' | 'updated_at'>>

export interface Member {
  user_id: string
  email: string
  full_name: string | null
  role: Role
  created_at: string
}

export interface Invite {
  email: string
  role: Role
  created_at: string
}

export const STATUSES = ['в показе', 'стоп'] as const
