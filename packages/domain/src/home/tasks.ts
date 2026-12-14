import { addDays, dateAtUtcNoon, isBusinessDate } from '../time'

/**
 * JOBS ON A CLOCK: recurring tasks such as "Run payroll every 14 days".
 *
 * Ported from RM's homeTasks. The SERIES is stored (an anchor date the job is
 * due on, and a stride in days); each occurrence is worked out from it. Ticking
 * records WHICH occurrence was done (last_done_on), which is what makes the
 * next one come back on its own without a table of completions.
 *
 * Every date here is a business date (YYYY-MM-DD) in the workspace's zone,
 * worked on at UTC noon (time.ts), never local midnight.
 */

/** A recurring job as stored. */
export interface HomeRecurringTask {
  id: string
  title: string
  /** 14 for "every second Wednesday". */
  everyDays: number
  /** A date the job IS due; every occurrence is this plus a multiple of everyDays. */
  anchorDate: string
  /** Show it this many days before it is due. */
  leadDays: number
  /** The occurrence last ticked off, or null. */
  lastDoneOn: string | null
  active: boolean
}

/** A recurring job as it appears on a list today. */
export interface HomeRecurringDue {
  id: string
  title: string
  /** The occurrence being asked for, YYYY-MM-DD. */
  dueOn: string
  /** Negative while still ahead, 0 today, positive when late. */
  daysLate: number
}

export const HOME_RECURRING_TITLE_MAX = 80
export const HOME_RECURRING_DEFAULT_LEAD_DAYS = 2
export const HOME_RECURRING_MAX_EVERY_DAYS = 365
export const HOME_RECURRING_MAX_LEAD_DAYS = 60

const DAY_MS = 86_400_000

/** Whole days from one business date to another (both read at UTC noon). 0 when either is not a date. */
export function homeDaysBetween(from: string, to: string): number {
  const a = dateAtUtcNoon(from)
  const b = dateAtUtcNoon(to)
  if (!a || !b) return 0
  return Math.round((b.getTime() - a.getTime()) / DAY_MS)
}

/**
 * The first occurrence on or after `from`. Works backwards as well as forwards:
 * a series is infinite in both directions, so an anchor in the future describes
 * the same series as one in the past.
 */
export function homeNextOccurrence(anchorDate: string, everyDays: number, from: string): string {
  const step = Math.max(1, Math.trunc(everyDays))
  const delta = homeDaysBetween(anchorDate, from)
  // ceil: an occurrence falling exactly on `from` is that occurrence.
  const cycles = Math.ceil(delta / step)
  return addDays(anchorDate, cycles * step)
}

/**
 * What a recurring job is asking for today, or null when it is asking nothing.
 *
 * - The occurrence after the last tick stays on the list until it is ticked: a
 *   job missed on Wednesday is not less due on Thursday, and must not roll
 *   forward to the next cycle on its own.
 * - It is capped at the CURRENT occurrence, so a job ticked once long ago asks
 *   for this cycle rather than a year of arrears.
 * - A job never ticked asks for its current occurrence (the latest one that has
 *   come round), not the anchor, which may be in the distant past.
 * - Nothing is shown until the due date is within the job's notice (leadDays).
 */
export function homeRecurringDue(task: HomeRecurringTask, today: string): HomeRecurringDue | null {
  if (!task.active) return null
  if (!isBusinessDate(today) || !isBusinessDate(task.anchorDate)) return null
  const step = Math.max(1, Math.trunc(task.everyDays))

  const upcoming = homeNextOccurrence(task.anchorDate, step, today)
  const current = upcoming === today ? today : addDays(upcoming, -step)

  let due: string
  if (task.lastDoneOn && isBusinessDate(task.lastDoneOn)) {
    const afterLast = homeNextOccurrence(task.anchorDate, step, addDays(task.lastDoneOn, 1))
    due = afterLast > current ? afterLast : current
  } else {
    due = current
  }
  // Anchored in the future and never reached: the first one is the anchor.
  if (due < task.anchorDate) due = task.anchorDate

  const daysLate = homeDaysBetween(due, today)
  if (daysLate < -Math.max(0, Math.trunc(task.leadDays))) return null
  return { id: task.id, title: task.title, dueOn: due, daysLate }
}

/** Every job asking for something today, most overdue first, then by title. */
export function homeRecurringDueList(tasks: readonly HomeRecurringTask[], today: string): HomeRecurringDue[] {
  return tasks
    .map((t) => homeRecurringDue(t, today))
    .filter((d): d is HomeRecurringDue => d !== null)
    .sort((a, b) => b.daysLate - a.daysLate || a.title.localeCompare(b.title))
}

/** How a due job reads on a list: "Due today", "2 days overdue", "Due in 3 days". */
export function homeRecurringLabel(due: Pick<HomeRecurringDue, 'daysLate'>): string {
  if (due.daysLate === 0) return 'Due today'
  if (due.daysLate > 0) return `${due.daysLate} day${due.daysLate === 1 ? '' : 's'} overdue`
  const ahead = -due.daysLate
  return ahead === 1 ? 'Due tomorrow' : `Due in ${ahead} days`
}

/** "Every day", "Every week", "Every 2 weeks", "Every 10 days". */
export function homeRecurringEveryLabel(everyDays: number): string {
  const n = Math.max(1, Math.trunc(everyDays))
  if (n === 1) return 'Every day'
  if (n % 7 === 0) return n === 7 ? 'Every week' : `Every ${n / 7} weeks`
  return `Every ${n} days`
}

/** A plain-English problem with a new or edited job, or null when it is fine. */
export function homeValidateRecurring(input: { title: string; everyDays: number; anchorDate: string; leadDays?: number | null }): string | null {
  const title = (input.title ?? '').trim()
  if (!title) return 'Give the job a name.'
  if (title.length > HOME_RECURRING_TITLE_MAX) return `Keep the name under ${HOME_RECURRING_TITLE_MAX} characters.`
  if (!Number.isInteger(input.everyDays) || input.everyDays < 1 || input.everyDays > HOME_RECURRING_MAX_EVERY_DAYS) {
    return 'It has to repeat somewhere between every day and every year.'
  }
  if (!isBusinessDate(input.anchorDate)) return 'Pick a date it is next due.'
  if (input.leadDays !== undefined && input.leadDays !== null) {
    if (!Number.isInteger(input.leadDays) || input.leadDays < 0 || input.leadDays > HOME_RECURRING_MAX_LEAD_DAYS) {
      return `Show it between 0 and ${HOME_RECURRING_MAX_LEAD_DAYS} days ahead.`
    }
  }
  return null
}

/**
 * May this occurrence be ticked off? It must be a real occurrence of the series
 * (anchor plus a whole number of strides) and later than the last one ticked;
 * ticking Wednesday's payroll on Friday records Wednesday, never Friday, or the
 * whole series would drift out of step.
 */
export function homeRecurringCanTick(task: Pick<HomeRecurringTask, 'anchorDate' | 'everyDays' | 'lastDoneOn'>, occurrence: string): string | null {
  if (!isBusinessDate(occurrence)) return 'That is not a date.'
  const step = Math.max(1, Math.trunc(task.everyDays))
  if (homeNextOccurrence(task.anchorDate, step, occurrence) !== occurrence) return 'That is not a day this job is due.'
  if (task.lastDoneOn && occurrence <= task.lastDoneOn) return 'That one is already ticked off.'
  return null
}
