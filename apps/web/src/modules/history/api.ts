import type { HistoryChange, HistoryPresence } from '@cfo/domain'

/** Response shapes from apps/api/src/routes/org/history.ts and modules/history/routes.ts. */

export interface HistoryEntry {
  id: string
  at: string
  action: string
  words: string
  area: string
  areaLabel: string
  entity: string
  entityWords: string
  entityId: string | null
  record: string | null
  by: { id: string; name: string } | null
  /** A Card Front Office support visit: the admin who was in the workspace as `by`. */
  impersonator: { id: string; name: string } | null
  changes: HistoryChange[]
}

export interface HistoryPage {
  entries: HistoryEntry[]
  more: boolean
  next: string | null
}

export interface HistoryFilters {
  people: Array<{ id: string; name: string; member: boolean }>
  areas: Array<{ key: string; label: string }>
}

export interface ActivityPerson {
  userId: string
  name: string
  roleLabel: string
  devices: number
  firstAt: string | null
  lastAt: string | null
  onAppMinutes: number
  idleMinutes: number
  activeMinutes: number
  now: HistoryPresence | null
  minutesSinceLast: number | null
}

export interface ActivityDay {
  day: string
  today: boolean
  asOf: string
  idleAfterMinutes: number
  awayAfterMinutes: number
  people: ActivityPerson[]
  absent: Array<{ userId: string; name: string; roleLabel: string }>
}

export interface ActivityDays {
  from: string
  to: string
  people: Array<{
    userId: string
    name: string
    roleLabel: string
    member: boolean
    daysActive: number
    activeMinutes: number
    lastDay: string | null
    days: Array<{ day: string; activeMinutes: number; idleMinutes: number }>
  }>
}

export function historyKey(slug: string, ...rest: string[]): string[] {
  return ['ws', slug, 'history', ...rest]
}

/** The query string for the timeline. Empty values are left out. */
export function historyQuery(params: Record<string, string | undefined | null>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** "Active", "Idle 12m", "Away" — never colour alone. */
export const PRESENCE_WORDS: Record<HistoryPresence, string> = { active: 'On now', idle: 'Idle', away: 'Away' }
