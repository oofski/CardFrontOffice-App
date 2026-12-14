import { addDays } from '../time'
import { peopleLastClosedPayPeriod, type PeoplePayrollSchedule } from './payroll'
import { peopleDaysBetween } from './schedule'

/**
 * PAYROLL SIGN-OFF.
 *
 * The owner chooses one person who runs payroll. On each run day from the
 * day they were chosen, that person is stopped (the People module locks for
 * them) until they confirm payroll is done and sign with their initials. The
 * owner can lift a lock without a signature, and can send a test lock to
 * show the person what it looks like.
 *
 * A signed run also closes the hours of the period it paid: nobody can add,
 * change or remove time in it until the owner reopens it.
 */

export interface PeoplePayrollRun {
  /** First day of work in the period. */
  start: string
  /** Last day of work in the period. */
  end: string
  /** The day payroll is run for it: the day the lock comes on. */
  runOn: string
}

function runFrom(schedule: PeoplePayrollSchedule, start: string): PeoplePayrollRun {
  const end = addDays(start, Math.max(1, Math.trunc(schedule.everyDays)) - 1)
  return { start, end, runOn: addDays(end, schedule.runLagDays) }
}

/** The newest run day on or before today. */
export function peopleLatestPayrollRun(schedule: PeoplePayrollSchedule, today: string): PeoplePayrollRun {
  let p = peopleLastClosedPayPeriod(schedule, today)
  if (p.runOn > today) p = peopleLastClosedPayPeriod(schedule, p.start)
  return runFrom(schedule, p.start)
}

/** The next `count` run days strictly after today, oldest first. */
export function peopleUpcomingPayrollRuns(schedule: PeoplePayrollSchedule, today: string, count: number): PeoplePayrollRun[] {
  const latest = peopleLatestPayrollRun(schedule, today)
  const every = Math.max(1, Math.trunc(schedule.everyDays))
  const out: PeoplePayrollRun[] = []
  for (let i = 1; i <= Math.max(0, Math.trunc(count)); i++) out.push(runFrom(schedule, addDays(latest.start, i * every)))
  return out
}

export type PeopleSignoffKind = 'scheduled' | 'test'

export interface PeopleSignoffRow {
  id: string
  staffId: string
  kind: PeopleSignoffKind
  runOn: string
  periodStart: string
  periodEnd: string
  requestedAt: string
  signedAt: string | null
  initials: string | null
  liftedAt: string | null
  reopenedAt: string | null
}

export interface PeopleSignoffSetting {
  /** The staff id who signs off, or null for nobody. */
  staffId: string | null
  /** The business day they were chosen. */
  since: string | null
}

export interface PeoplePayrollLock {
  /** `run:<day>` for a payroll day; the row id for a test. What signing names. */
  key: string
  kind: PeopleSignoffKind
  runOn: string
  periodStart: string
  periodEnd: string
  /** Days since the run day: 0 on the day. */
  daysLate: number
}

export function peopleRunKey(runOn: string): string {
  return `run:${runOn}`
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * What the viewer is locked by today, or null. The newest run day counts once
 * it is on or after the day they were chosen and nobody has signed or lifted
 * it; otherwise the oldest unanswered test does.
 */
export function peoplePendingLock(
  schedule: PeoplePayrollSchedule,
  setting: PeopleSignoffSetting,
  viewerStaffId: string | null | undefined,
  today: string,
  rows: readonly PeopleSignoffRow[]
): PeoplePayrollLock | null {
  const viewer = String(viewerStaffId ?? '').trim()
  if (!viewer || !DAY.test(today)) return null
  if (setting.staffId && setting.staffId === viewer && setting.since && DAY.test(setting.since)) {
    const run = peopleLatestPayrollRun(schedule, today)
    if (run.runOn >= setting.since) {
      const answered = rows.some((r) => r.kind === 'scheduled' && r.staffId === viewer && r.runOn === run.runOn && (!!r.signedAt || !!r.liftedAt))
      if (!answered) {
        return {
          key: peopleRunKey(run.runOn),
          kind: 'scheduled',
          runOn: run.runOn,
          periodStart: run.start,
          periodEnd: run.end,
          daysLate: Math.max(0, peopleDaysBetween(run.runOn, today))
        }
      }
    }
  }
  const test = rows
    .filter((r) => r.kind === 'test' && r.staffId === viewer && !r.signedAt && !r.liftedAt)
    .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt) || a.id.localeCompare(b.id))[0]
  if (!test) return null
  return {
    key: test.id,
    kind: 'test',
    runOn: test.runOn,
    periodStart: test.periodStart,
    periodEnd: test.periodEnd,
    daysLate: Math.max(0, peopleDaysBetween(test.runOn, today))
  }
}

/** Initials as signed: two to four letters, spaces and dots dropped, upper case. Null if not initials. */
export function peopleCleanInitials(raw: unknown): string | null {
  const s = String(raw ?? '')
    .replace(/[\s.]/g, '')
    .toUpperCase()
  return /^\p{L}{2,4}$/u.test(s) ? s : null
}

/** Why a signature cannot be taken, or null. */
export function peopleSignProblem(input: { confirmed: unknown; initials: unknown }): string | null {
  if (input.confirmed !== true) return 'Tick the box to say payroll is done.'
  if (!peopleCleanInitials(input.initials)) return 'Sign with your initials — two to four letters.'
  return null
}

/** The signed, still-closed run whose period holds this business day, if any. */
export function peopleClosedPeriodFor<T extends Pick<PeopleSignoffRow, 'kind' | 'signedAt' | 'reopenedAt' | 'periodStart' | 'periodEnd'>>(
  day: string,
  rows: readonly T[]
): T | null {
  return rows.find((r) => r.kind === 'scheduled' && !!r.signedAt && !r.reopenedAt && r.periodStart <= day && day <= r.periodEnd) ?? null
}
