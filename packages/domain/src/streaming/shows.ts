import { businessDateOf, instantFromWallClock, isBusinessDate } from '../time'

/**
 * SHOWS: the rules a stream session lives by. Ported from RM's shared
 * streaming.ts.
 *
 * A show is a TIME WINDOW, [startedAt, endedAt), filed under the business day
 * it STARTED on in the workspace's zone. A Monday show that runs until 2 AM is
 * Monday's, on the calendar, in the list and in the profit figures.
 *
 * Status follows the end time: no end means on air. Two shows can never share
 * a minute, so every Whatnot ledger row belongs to at most one show.
 */

export type StreamStatus = 'live' | 'ended'
export type StreamSource = 'live' | 'manual'
export type StreamItemKind = 'break' | 'giveaway'

/** Lines on a show that ended less than this long ago still come off the shelf. */
export const STREAM_RECONCILE_AFTER_MS = 24 * 60 * 60 * 1000

/** A show longer than this is almost certainly a forgotten End stream. A warning, never a block. */
export const STREAM_LONG_HOURS = 12

export const STREAM_TITLE_MAX = 120
export const STREAM_NOTE_MAX = 500
export const STREAM_SCHEDULED_TITLE_MAX = 80
export const STREAM_SCHEDULED_NOTE_MAX = 200

/** The business day a show belongs to: the day it started, in the workspace's zone. */
export function streamDateOf(startedAt: string | number | Date, timeZone: string): string {
  return businessDateOf(startedAt, timeZone)
}

/**
 * Do two windows share any instant? Half-open [start, end): a show ending at
 * exactly 02:00 and the next starting at 02:00 is a clean handover. A show on
 * air runs to the end of time.
 */
export function streamWindowsOverlap(aStart: string, aEnd: string | null, bStart: string, bEnd: string | null): boolean {
  const as = Date.parse(aStart)
  const bs = Date.parse(bStart)
  if (Number.isNaN(as) || Number.isNaN(bs)) return false
  const ae = aEnd ? Date.parse(aEnd) : Number.POSITIVE_INFINITY
  const be = bEnd ? Date.parse(bEnd) : Number.POSITIVE_INFINITY
  return as < be && bs < ae
}

/** Is this instant inside the show? The same half-open rule, so a row on a boundary matches one show only. */
export function streamRowInWindow(instantMs: number, startedAt: string, endedAt: string | null): boolean {
  const s = Date.parse(startedAt)
  if (Number.isNaN(s)) return false
  const e = endedAt ? Date.parse(endedAt) : Number.POSITIVE_INFINITY
  return instantMs >= s && instantMs < e
}

/** Whole minutes on air; null while the show is still on air. */
export function streamDurationMinutes(startedAt: string, endedAt: string | null): number | null {
  if (!endedAt) return null
  const a = Date.parse(startedAt)
  const b = Date.parse(endedAt)
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null
  return Math.round((b - a) / 60000)
}

/** "3h 42m", "42m", or a dash while still on air. */
export function streamFormatDuration(minutes: number | null): string {
  if (minutes === null) return '—'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

/** On air (or ran) for more than 12 hours: the long-show warning. */
export function streamIsSuspiciouslyLong(s: { startedAt: string; endedAt: string | null }, now = Date.now()): boolean {
  const start = Date.parse(s.startedAt)
  if (Number.isNaN(start)) return false
  const end = s.endedAt ? Date.parse(s.endedAt) : now
  return end - start > STREAM_LONG_HOURS * 3600_000
}

/**
 * Is this show HISTORY? Twenty-four hours from the moment it ended, a new line
 * stops coming off the shelf and becomes a reconciliation. Measured on the end
 * instant, so every show gets the same window whatever time it finished. A
 * show on air is never history.
 */
export function streamIsPastDated(s: { endedAt: string | null }, now: number = Date.now()): boolean {
  if (!s.endedAt) return false
  const ended = Date.parse(s.endedAt)
  if (!Number.isFinite(ended)) return false
  return now - ended >= STREAM_RECONCILE_AFTER_MS
}

/** Time left before the show becomes history; null while on air. */
export function streamMsUntilReconcile(s: { endedAt: string | null }, now: number = Date.now()): number | null {
  if (!s.endedAt) return null
  const ended = Date.parse(s.endedAt)
  if (!Number.isFinite(ended)) return null
  return Math.max(0, ended + STREAM_RECONCILE_AFTER_MS - now)
}

/** The start and end times every save checks, in RM's words. */
export function streamTimeError(startedAt: string, endedAt: string | null): string | null {
  if (!startedAt || Number.isNaN(Date.parse(startedAt))) return 'Enter a valid start time.'
  if (endedAt !== null) {
    if (Number.isNaN(Date.parse(endedAt))) return 'Enter a valid end time.'
    if (Date.parse(endedAt) <= Date.parse(startedAt)) return 'The end time has to be after the start time.'
  }
  return null
}

/** The crew, tidied: trimmed, de-duplicated, order kept (the first is the host). */
export function streamNormalizeCrew(ids: ReadonlyArray<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of ids ?? []) {
    const id = String(raw ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/** The host a crew implies: the first of them. */
export function streamHostFromCrew(crew: readonly string[]): string | null {
  return crew.length > 0 ? crew[0]! : null
}

/** "Stream — Mon, Nov 9": the title a show takes when none is typed. */
export function streamDefaultTitle(streamDate: string): string {
  if (!isBusinessDate(streamDate)) return 'Stream'
  const d = new Date(`${streamDate}T12:00:00Z`)
  const label = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(d)
  return `Stream — ${label}`
}

/** The show's title, or the default for its day. */
export function streamTitleOf(s: { title: string; streamDate: string }): string {
  return s.title.trim() || streamDefaultTitle(s.streamDate)
}

/**
 * The refusal when two shows would share a minute, naming the show in the way:
 * `That overlaps "Monday Night Rip" (Jul 27 9:00 PM–2:00 AM). …`
 */
export function streamOverlapMessage(other: { title: string; startedAt: string; endedAt: string | null }, timeZone: string): string {
  const title = other.title.trim() || 'an untitled stream'
  const start = new Date(other.startedAt)
  const time = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(d)
  const day = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(start)
  const when = other.endedAt ? `${day} ${time(start)}–${time(new Date(other.endedAt))}` : `${day} ${time(start)}, still live`
  return `That overlaps "${title}" (${when}). Two shows cannot share the same minute — a sale inside the overlap would have no single owner.`
}

/** The first show in `others` this window would overlap, or null. */
export function streamFindOverlap<T extends { id: string; startedAt: string; endedAt: string | null }>(
  startedAt: string,
  endedAt: string | null,
  others: readonly T[],
  exceptId: string | null = null
): T | null {
  for (const o of others) {
    if (exceptId && o.id === exceptId) continue
    if (streamWindowsOverlap(startedAt, endedAt, o.startedAt, o.endedAt)) return o
  }
  return null
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/

/** Is this a wall-clock time 'HH:MM'? */
export function streamIsClockTime(value: unknown): value is string {
  return typeof value === 'string' && HHMM.test(value)
}

/**
 * A local day and 'HH:MM' in the workspace's zone, as an instant. Used ONCE,
 * when a plan is saved or a past show is typed in: the planned wall clock is
 * an intention, the instant is what reminders and windows compare.
 */
export function streamInstantFromLocal(day: string, time: string, timeZone: string, dayOffset = 0): string | null {
  if (!isBusinessDate(day) || !streamIsClockTime(time)) return null
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const [hh, mm] = time.split(':').map(Number) as [number, number]
  const base = Date.UTC(y, m - 1, d + dayOffset, 12)
  const shifted = new Date(base)
  const ms = instantFromWallClock(
    { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate(), hour: hh, minute: mm, second: 0 },
    timeZone
  )
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/** "in 40 min", "in about 3 hours", "tomorrow", "due now": how long until a planned show starts. */
export function streamUntilText(startsAt: string, now: number = Date.now()): string {
  const ms = Date.parse(startsAt) - now
  if (!Number.isFinite(ms) || ms <= 0) return 'due now'
  const min = Math.round(ms / 60000)
  if (min < 55) return `in ${Math.max(1, min)} min`
  const hours = Math.round(ms / 3600_000)
  if (hours <= 1) return 'in about an hour'
  if (hours < 20) return `in about ${hours} hours`
  const days = Math.round(ms / 86400_000)
  if (days <= 1) return 'tomorrow'
  return `in ${days} days`
}

/** Minutes before a planned show the team is reminded (RM's REMINDER_LEADS). */
export const STREAM_REMINDER_LEADS: readonly number[] = [60, 15]

/** A plan stays on the strip this long after its start, so Start now is still there. */
export const STREAM_SCHEDULE_SLACK_MS = 60 * 60 * 1000

/** How many upcoming plans the strip lists. */
export const STREAM_SCHEDULE_LIST_MAX = 12
