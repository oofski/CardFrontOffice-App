import { useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  PeopleAvailabilityStatus,
  PeopleEffectiveAvailability,
  PeopleHoursTotals,
  PeoplePayPeriod,
  PeoplePayrollBreakdown,
  PeoplePayrollLock,
  PeoplePayrollRun,
  PeoplePayRate,
  PeoplePatternDay,
  PeopleRangePreset,
  PeopleScheduleAlert,
  PeopleTeamScheduleOverview,
  PeopleThreadKind
} from '@cfo/domain'
import { api, orgApi } from '../../lib/api'
import { useWorkspace } from '../../lib/session'

/** What the People API answers with, and the queries every People screen shares. */

export interface Staff {
  id: string
  name: string
  role: string
  title: string
  active: boolean
  isMember: boolean
  current: boolean
  email?: string
  employeeCode?: string
  startDate?: string | null
  leftOn?: string | null
  userId?: string | null
}

export interface PeopleMe {
  me: Staff
  today: string
  timeZone: string
  payroll: {
    anchor: string
    everyDays: number
    runLagDays: number
    payLagDays: number
    saved: boolean
    explainer: string
    current: PeoplePayPeriod
    latestRun: PeoplePayrollRun
  }
  lock: PeoplePayrollLock | null
  unread: number
  isOwner: boolean
  teamLead: boolean
}

export interface Shift {
  id: string
  staffId: string
  day: string
  startTime: string | null
  endTime: string | null
  note: string
  publishedAt: string | null
  createdAt: string
  updatedAt: string
  needsPublishing: boolean
}

export interface DayAnswer {
  staffId: string
  day: string
  status: PeopleAvailabilityStatus
  startTime: string | null
  endTime: string | null
  note: string
}

export interface MySchedule {
  me: Staff
  today: string
  from: string
  to: string
  shifts: Shift[]
  upcoming: Shift[]
  days: DayAnswer[]
  pattern: PeoplePatternDay[]
  effective: PeopleEffectiveAvailability[]
}

export interface TeamSchedule {
  from: string
  to: string
  today: string
  staff: Staff[]
  shifts: Shift[]
  answers: PeopleEffectiveAvailability[]
  overview: PeopleTeamScheduleOverview
  alerts: PeopleScheduleAlert[]
  unpublished: number
}

export interface TimeEntry {
  id: string
  staffId: string
  clockIn: string
  clockOut: string | null
  workDay: string
  source: string
  note: string
  minutes: number
}

export interface ClockStatus {
  open: TimeEntry | null
  todayMinutes: number
  weekMinutes: number
}

export interface MyHours {
  days: Array<{ day: string; minutes: number; shifts: number }>
  periods: Array<PeoplePayPeriod & { minutes: number }>
  totalMinutes: number
  firstDay: string | null
}

export interface TeamHours {
  from: string
  to: string
  presets: PeopleRangePreset[]
  people: Array<PeopleHoursTotals & { staff: Staff; entryCount: number; openCount: number; lastEntryAt: string | null }>
  totalMinutes: number
  withHours: number
  entryCount: number
}

export interface Timesheet {
  staff: Staff
  from: string
  to: string
  totals: PeopleHoursTotals
  entries: TimeEntry[]
}

export interface PayPerson {
  staff: Staff
  current: (PeoplePayRate & { note: string }) | null
  next: (PeoplePayRate & { note: string }) | null
  history: Array<PeoplePayRate & { note: string }>
  bonusMonths: Array<{ id: string; month: string; amountCents: number; note: string }>
}

export interface PayOverview {
  today: string
  people: PayPerson[]
}

export interface PayCost extends PeoplePayrollBreakdown {
  asked: { from: string; to: string }
  presets: PeopleRangePreset[]
  openEntries: number
}

export interface SignoffPanel {
  setting: { staffId: string | null; since: string | null }
  chosenName: string | null
  candidates: Array<{ id: string; name: string; employeeCode: string }>
  pending: PeoplePayrollLock | null
  latest: PeoplePayrollRun
  upcoming: PeoplePayrollRun[]
  today: string
  history: Array<{
    id: string
    staffId: string
    kind: 'scheduled' | 'test'
    runOn: string
    periodStart: string
    periodEnd: string
    requestedAt: string
    signedAt: string | null
    initials: string | null
    liftedAt: string | null
    reopenedAt: string | null
    staffName: string
    liftedByName: string | null
    reopenedByName: string | null
    closesHours: boolean
  }>
}

export interface ThreadParticipant {
  staffId: string
  name: string
  role: string
  lastReadAt: string | null
}

export interface ThreadSummary {
  id: string
  kind: PeopleThreadKind
  title: string
  displayTitle: string
  participants: ThreadParticipant[]
  lastMessage: string | null
  lastMessageAt: string | null
  lastMessageByStaffId: string | null
  unread: number
  createdAt: string
}

export interface ThreadMessage {
  id: string
  authorStaffId: string | null
  authorName: string
  body: string
  createdAt: string
  mine: boolean
}

export interface ThreadDetail extends ThreadSummary {
  messages: ThreadMessage[]
}

/** The workspace's People API prefix, and the query key every People query starts with. */
export function usePeopleApi() {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const url = (path: string) => orgApi(ws.org.slug, `/people${path}`)
  const key = (...parts: unknown[]) => ['ws', ws.org.slug, 'people', ...parts]
  /** Refetch everything People shows: after a write, one screen's change often shows on another. */
  const refresh = () => qc.invalidateQueries({ queryKey: ['ws', ws.org.slug, 'people'] })
  return { url, key, refresh, ws }
}

export function usePeopleMe() {
  const { url, key } = usePeopleApi()
  // Once a minute, as the run-day lock and unread count change without anybody here doing anything.
  return useQuery({ queryKey: key('me'), queryFn: () => api.get<PeopleMe>(url('/me')), staleTime: 15_000, refetchInterval: 60_000 })
}

export function useStaff() {
  const { url, key } = usePeopleApi()
  return useQuery({ queryKey: key('staff'), queryFn: () => api.get<Staff[]>(url('/staff')) })
}

/** A role key as people read it. */
export function roleLabel(role: string): string {
  const labels: Record<string, string> = { owner: 'Owner', admin: 'Admin', manager: 'Manager', sales: 'Sales', packer: 'Packer', bookkeeper: 'Bookkeeper' }
  return labels[role] ?? (role ? role[0]!.toUpperCase() + role.slice(1) : 'Team')
}
