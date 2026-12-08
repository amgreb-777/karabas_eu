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
  ads_manager_url: string | null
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
  /** Планове завершення групи за розкладом Meta (end_time). */
  adset_end: string | null
  spent_usd: number | null
  spent_synced_at: string | null
  meta_comment: string | null
  source: string
  year: number
  created_at: string
  updated_at: string
}

export type LaunchDraft = Partial<Omit<Launch, 'id' | 'created_at' | 'updated_at'>>

export interface LaunchReport {
  id: number
  launch_id: number | null
  file_name: string
  storage_path: string
  mime_type: string
  size_bytes: number | null
  period_start: string | null
  period_end: string | null
  ongoing: boolean
  spent_usd: number | null
  is_mobile: boolean
  created_at: string
}

export interface Member {
  user_id: string
  email: string
  full_name: string | null
  role: Role
  created_at: string
}

export const STATUSES = ['в показе', 'стоп'] as const
