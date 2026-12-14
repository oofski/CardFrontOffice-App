import { addDays, isBusinessDate } from '../time'

/**
 * THE SCHEDULE: shifts, availability and the usual week.
 *
 * A shift is a business day plus wall-clock 'HH:MM' times in the workspace's
 * zone: an intention, never converted to an instant. One shift per person per
 * day; adding another on the same day replaces it. A person sees a shift only
 * once it is published; editing a published shift keeps it visible and marks
 * it as needing publishing again.
 *
 * Availability is the person's own answer for a day ("can work" / "cannot"),
 * and the usual week is the answer that applies when they gave none for the
 * day. Every date here is handled at UTC noon (addDays from ../time).
 */

export const PEOPLE_SHIFT_NOTE_MAX = 80
export const PEOPLE_AVAILABILITY_NOTE_MAX = 80
/** How far ahead a person may answer for a day. */
export const PEOPLE_AVAILABILITY_HORIZON_DAYS = 366

export type PeopleAvailabilityStatus = 'available' | 'unavailable'

export interface PeopleShiftTimes {
  startTime: string | null
  endTime: string | null
}

export interface PeopleShift extends PeopleShiftTimes {
  id: string
  staffId: string
  day: string
  note: string
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface PeopleShiftInput {
  staffId: string
  day: string
  startTime?: string | null
  endTime?: string | null
  note?: string | null
}

export interface PeopleAvailabilityInput {
  day: string
  status: PeopleAvailabilityStatus
  startTime?: string | null
  endTime?: string | null
  note?: string | null
}

export interface PeopleAvailabilityAnswer extends PeopleShiftTimes {
  staffId: string
  status: PeopleAvailabilityStatus
  note: string
}

export interface PeopleDayAnswer extends PeopleAvailabilityAnswer {
  day: string
}

export interface PeoplePatternDay extends PeopleAvailabilityAnswer {
  weekday: number
}

export interface PeoplePatternDayInput {
  weekday: number
  /** null clears that weekday. */
  status: PeopleAvailabilityStatus | null
  startTime?: string | null
  endTime?: string | null
  note?: string | null
}

export interface PeopleEffectiveAvailability extends PeopleShiftTimes {
  staffId: string
  day: string
  status: PeopleAvailabilityStatus
  note: string
  /** 'day' when they answered for that day, 'pattern' when it comes from their usual week. */
  source: 'day' | 'pattern'
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY_MS = 86_400_000

export const PEOPLE_WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
export const PEOPLE_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
] as const

/** Is this 'HH:MM' on a 24-hour clock? */
export function peopleIsClockTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value)
}

/** 0 for Sunday .. 6 for Saturday, read at UTC noon. */
export function peopleWeekdayOf(day: string): number {
  const t = Date.parse(`${day}T12:00:00Z`)
  if (!Number.isFinite(t)) return 0
  return new Date(t).getUTCDay()
}

/** Whole days from one business date to another (negative when `to` is earlier). */
export function peopleDaysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T12:00:00Z`)
  const b = Date.parse(`${to}T12:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.round((b - a) / DAY_MS)
}

/** The Monday on or before this day: the start of a rota week and of an overtime week. */
export function peopleMondayOf(day: string): string {
  const wd = peopleWeekdayOf(day)
  return addDays(day, -((wd + 6) % 7))
}

/** Minutes after midnight for 'HH:MM', or null. */
export function peopleMinutesOfDay(time: string | null | undefined): number | null {
  if (!time || !TIME_RE.test(time)) return null
  const [h, m] = time.split(':')
  return Number(h) * 60 + Number(m)
}

/** How long a shift is. An end before the start runs past midnight. Null without both times. */
export function peopleShiftMinutes(shift: PeopleShiftTimes): number | null {
  const from = peopleMinutesOfDay(shift.startTime)
  const to = peopleMinutesOfDay(shift.endTime)
  if (from === null || to === null) return null
  return to > from ? to - from : to + 24 * 60 - from
}

export function peopleTotalShiftMinutes(shifts: readonly PeopleShiftTimes[]): number {
  return shifts.reduce((sum, s) => sum + (peopleShiftMinutes(s) ?? 0), 0)
}

/** "32h", "6h 30m", "45m", or "—" for nothing. */
export function peopleHoursLabel(minutes: number): string {
  if (!(minutes > 0)) return '—'
  const whole = Math.round(minutes)
  const h = Math.floor(whole / 60)
  const m = whole % 60
  if (m === 0) return `${h}h`
  return h === 0 ? `${m}m` : `${h}h ${m}m`
}

/** "4:00pm" for '16:00'; '' for no time. */
export function peopleFormatClock(time: string | null | undefined): string {
  const mins = peopleMinutesOfDay(time)
  if (mins === null) return ''
  const h24 = Math.floor(mins / 60)
  const m = mins % 60
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(m).padStart(2, '0')}${h24 < 12 ? 'am' : 'pm'}`
}

export function peopleShiftTimeLabel(shift: PeopleShiftTimes): string {
  const from = peopleFormatClock(shift.startTime)
  const to = peopleFormatClock(shift.endTime)
  if (from && to) return `${from} – ${to}`
  if (from) return `From ${from}`
  if (to) return `Until ${to}`
  return 'Time to be confirmed'
}

export function peopleAvailabilityLabel(a: { status: PeopleAvailabilityStatus } & PeopleShiftTimes): string {
  if (a.status === 'unavailable') return 'Cannot work'
  const from = peopleFormatClock(a.startTime)
  const to = peopleFormatClock(a.endTime)
  if (from && to) return `Free ${from} – ${to}`
  if (from) return `Free from ${from}`
  if (to) return `Free until ${to}`
  return 'Free'
}

/** Needs publishing: never published, or changed since. */
export function peopleShiftNeedsPublishing(shift: { publishedAt: string | null; updatedAt: string }): boolean {
  if (!shift.publishedAt) return true
  return Date.parse(shift.updatedAt) > Date.parse(shift.publishedAt)
}

/**
 * The updated_at an edit writes. Always after the publish stamp, so an edit
 * made in the same millisecond as a publish still reads as unpublished.
 */
export function peopleShiftEditStamp(nowMs: number, publishedAt: string | null): Date {
  const pub = publishedAt ? Date.parse(publishedAt) : NaN
  if (!Number.isFinite(pub) || nowMs > pub) return new Date(nowMs)
  return new Date(pub + 1)
}

function noteProblem(note: string | null | undefined, max: number): string | null {
  return (note ?? '').length > max ? `Keep the note under ${max} characters.` : null
}

export function peopleValidateShift(input: PeopleShiftInput): string | null {
  if (!input.staffId?.trim()) return 'Say who the shift is for.'
  if (!DAY_RE.test(input.day ?? '') || !isBusinessDate(input.day)) return 'Pick a day.'
  if (input.startTime && !TIME_RE.test(input.startTime)) return 'The start time has to be a time.'
  if (input.endTime && !TIME_RE.test(input.endTime)) return 'The end time has to be a time.'
  return noteProblem(input.note, PEOPLE_SHIFT_NOTE_MAX)
}

export function peopleValidateAvailability(input: PeopleAvailabilityInput): string | null {
  if (!DAY_RE.test(input.day ?? '') || !isBusinessDate(input.day)) return 'Pick a day.'
  if (input.status !== 'available' && input.status !== 'unavailable') return 'Say whether you can work or not.'
  if (input.startTime && !TIME_RE.test(input.startTime)) return 'The start time has to be a time.'
  if (input.endTime && !TIME_RE.test(input.endTime)) return 'The end time has to be a time.'
  return noteProblem(input.note, PEOPLE_AVAILABILITY_NOTE_MAX)
}

/** Why a day's answer cannot be given today: past days are closed, and a year is the horizon. */
export function peopleAvailabilityDayProblem(day: string, today: string): string | null {
  if (day < today) return 'That day has already been and gone.'
  if (peopleDaysBetween(today, day) > PEOPLE_AVAILABILITY_HORIZON_DAYS) return 'That is too far ahead to plan for.'
  return null
}

export function peopleValidatePatternDay(input: PeoplePatternDayInput): string | null {
  if (!Number.isInteger(input.weekday) || input.weekday < 0 || input.weekday > 6) return 'That is not a day of the week.'
  if (input.status === null) return null
  if (input.status !== 'available' && input.status !== 'unavailable') return 'Say whether you can work or not.'
  if (input.startTime && !TIME_RE.test(input.startTime)) return 'The start time has to be a time.'
  if (input.endTime && !TIME_RE.test(input.endTime)) return 'The end time has to be a time.'
  return noteProblem(input.note, PEOPLE_AVAILABILITY_NOTE_MAX)
}

/** Every problem with a whole usual week, including a weekday named twice. */
export function peopleValidatePattern(days: readonly PeoplePatternDayInput[]): string | null {
  for (const d of days) {
    const problem = peopleValidatePatternDay(d)
    if (problem) return problem
  }
  const seen = new Set<number>()
  for (const d of days) {
    if (seen.has(d.weekday)) return 'That week names the same day twice.'
    seen.add(d.weekday)
  }
  return null
}

/** "Mon, Wed, Fri", "Every day" or "No usual days set". */
export function peoplePatternSummary(pattern: readonly { weekday: number; status: PeopleAvailabilityStatus }[]): string {
  const free = pattern
    .filter((p) => p.status === 'available')
    .map((p) => p.weekday)
    .sort((a, b) => a - b)
  if (free.length === 0) return 'No usual days set'
  if (free.length === 7) return 'Every day'
  return free.map((d) => (PEOPLE_WEEKDAY_NAMES[d] ?? '').slice(0, 3)).join(', ')
}

/** A day's own answer wins; otherwise the usual week; otherwise nothing is known. */
export function peopleEffectiveAvailability(
  day: string,
  override: PeopleAvailabilityAnswer | null | undefined,
  pattern: PeopleAvailabilityAnswer | null | undefined
): PeopleEffectiveAvailability | null {
  const pick = override ?? pattern
  if (!pick) return null
  return {
    staffId: pick.staffId,
    day,
    status: pick.status,
    startTime: pick.startTime,
    endTime: pick.endTime,
    note: pick.note,
    source: override ? 'day' : 'pattern'
  }
}

/** Every known answer, for everybody, for every day from..to inclusive. */
export function peopleEffectiveForRange(
  from: string,
  to: string,
  overrides: readonly PeopleDayAnswer[],
  patterns: readonly PeoplePatternDay[]
): PeopleEffectiveAvailability[] {
  const byDay = new Map(overrides.filter((o) => o.day >= from && o.day <= to).map((o) => [`${o.staffId}|${o.day}`, o]))
  const byWeekday = new Map(patterns.map((p) => [`${p.staffId}|${p.weekday}`, p]))
  const staff = new Set([...overrides.map((o) => o.staffId), ...patterns.map((p) => p.staffId)])
  const out: PeopleEffectiveAvailability[] = []
  let guard = 0
  for (let day = from; day && day <= to && guard < 800; day = addDays(day, 1), guard++) {
    const wd = peopleWeekdayOf(day)
    for (const id of staff) {
      const eff = peopleEffectiveAvailability(day, byDay.get(`${id}|${day}`), byWeekday.get(`${id}|${wd}`))
      if (eff) out.push(eff)
    }
  }
  return out
}

export function peopleSortShifts<T extends { day: string; startTime: string | null }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => {
    if (a.day !== b.day) return a.day.localeCompare(b.day)
    const am = peopleMinutesOfDay(a.startTime)
    const bm = peopleMinutesOfDay(b.startTime)
    if (am === null && bm === null) return 0
    if (am === null) return 1
    if (bm === null) return -1
    return am - bm
  })
}

/** The next shifts from today on (today counts). */
export function peopleUpcomingFrom<T extends { day: string; startTime: string | null }>(shifts: readonly T[], today: string, limit = 8): T[] {
  return peopleSortShifts(shifts)
    .filter((s) => s.day >= today)
    .slice(0, Math.max(1, limit))
}

/* ---------- the team picture ---------- */

export interface PeopleRosterPerson {
  id: string
  name: string
  role: string
}

export interface PeopleTeamSchedulePerson {
  staffId: string
  name: string
  role: string
  pattern: PeoplePatternDay[]
  hasPattern: boolean
  shiftsInRange: number
  minutesInRange: number
  clashDays: string[]
}

export interface PeopleTeamScheduleDay {
  day: string
  free: number
  away: number
  unknown: number
  rostered: number
  clashes: number
}

export interface PeopleTeamScheduleOverview {
  from: string
  to: string
  people: PeopleTeamSchedulePerson[]
  days: PeopleTeamScheduleDay[]
}

/** Who is free, away, rostered and clashing on each day, and each person's week. */
export function peopleTeamOverview(
  from: string,
  to: string,
  roster: readonly PeopleRosterPerson[],
  shifts: readonly ({ staffId: string; day: string } & PeopleShiftTimes)[],
  answers: readonly PeopleEffectiveAvailability[],
  patterns: readonly PeoplePatternDay[]
): PeopleTeamScheduleOverview {
  const onRoster = new Set(roster.map((r) => r.id))
  const answerFor = new Map(answers.map((a) => [`${a.staffId}|${a.day}`, a]))
  const inRange = shifts.filter((s) => s.day >= from && s.day <= to && onRoster.has(s.staffId))
  const dayKeys: string[] = []
  let guard = 0
  for (let day = from; day && day <= to && guard < 120; day = addDays(day, 1), guard++) dayKeys.push(day)

  const people: PeopleTeamSchedulePerson[] = roster.map((r) => {
    const mine = inRange.filter((s) => s.staffId === r.id)
    const pattern = patterns.filter((p) => p.staffId === r.id).sort((a, b) => a.weekday - b.weekday)
    return {
      staffId: r.id,
      name: r.name,
      role: r.role,
      pattern,
      hasPattern: pattern.length > 0,
      shiftsInRange: mine.length,
      minutesInRange: peopleTotalShiftMinutes(mine),
      clashDays: mine
        .filter((s) => answerFor.get(`${s.staffId}|${s.day}`)?.status === 'unavailable')
        .map((s) => s.day)
        .sort()
    }
  })

  const days: PeopleTeamScheduleDay[] = dayKeys.map((day) => {
    let free = 0
    let away = 0
    let unknown = 0
    for (const r of roster) {
      const a = answerFor.get(`${r.id}|${day}`)
      if (!a) unknown++
      else if (a.status === 'available') free++
      else away++
    }
    const today = inRange.filter((s) => s.day === day)
    return {
      day,
      free,
      away,
      unknown,
      rostered: today.length,
      clashes: today.filter((s) => answerFor.get(`${s.staffId}|${s.day}`)?.status === 'unavailable').length
    }
  })
  return { from, to, people, days }
}

export interface PeopleScheduleAlert {
  kind: 'clash' | 'uncovered' | 'no-pattern' | 'nobody-free'
  day: string | null
  text: string
}

/** What the person building the rota should look at, in words. */
export function peopleScheduleAlerts(overview: PeopleTeamScheduleOverview): PeopleScheduleAlert[] {
  const out: PeopleScheduleAlert[] = []
  for (const p of overview.people) {
    for (const day of p.clashDays) {
      out.push({ kind: 'clash', day, text: `${p.name} is rostered on ${peopleDayLabel(day)} and said they cannot work it` })
    }
  }
  for (const d of overview.days) {
    if (d.rostered === 0 && d.free > 0) {
      out.push({
        kind: 'uncovered',
        day: d.day,
        text: `Nobody is on ${peopleDayLabel(d.day)} and ${d.free} ${d.free === 1 ? 'person is' : 'people are'} free`
      })
    } else if (d.rostered === 0 && d.free === 0 && d.away > 0) {
      out.push({ kind: 'nobody-free', day: d.day, text: `Nobody is on ${peopleDayLabel(d.day)} and nobody has said they are free` })
    }
  }
  const silent = overview.people.filter((p) => !p.hasPattern)
  if (silent.length === 1) {
    out.push({ kind: 'no-pattern', day: null, text: `${silent[0]!.name} has not set a usual week` })
  } else if (silent.length > 1) {
    out.push({
      kind: 'no-pattern',
      day: null,
      text: `${silent.length} people have not set a usual week: ${silent.map((p) => p.name.split(' ')[0]).join(', ')}`
    })
  }
  return out
}

/** Roles in the order the rota lists them: the floor first, the owner last. */
export const PEOPLE_ROTA_ROLE_ORDER = ['packer', 'sales', 'bookkeeper', 'manager', 'admin', 'owner'] as const

export interface PeopleRotaGroup<T> {
  role: string
  people: T[]
}

/** Group the rota by role, in PEOPLE_ROTA_ROLE_ORDER, people sorted by name. */
export function peopleGroupByRole<T extends { role: string; name: string }>(people: readonly T[]): Array<PeopleRotaGroup<T>> {
  const order: readonly string[] = PEOPLE_ROTA_ROLE_ORDER
  const rank = (role: string): number => {
    const i = order.indexOf(role)
    return i === -1 ? order.length : i
  }
  const byRole = new Map<string, T[]>()
  for (const p of people) {
    const list = byRole.get(p.role)
    if (list) list.push(p)
    else byRole.set(p.role, [p])
  }
  return [...byRole.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([role, list]) => ({ role, people: [...list].sort((a, b) => a.name.localeCompare(b.name)) }))
}

export interface PeopleDayRosterEntry<P> {
  person: P
  shift: (PeopleShiftTimes & { staffId: string; day: string }) | null
  answer: PeopleEffectiveAvailability | null
  /** Rostered on a day they said they cannot work. */
  clash: boolean
  saidYes: boolean
}

export interface PeopleDayRoster<P> {
  day: string
  on: Array<PeopleDayRosterEntry<P>>
  free: Array<PeopleDayRosterEntry<P>>
  away: Array<PeopleDayRosterEntry<P>>
  minutes: number
  clashes: number
}

/** One day: who is on, who is free, who is away. */
export function peopleDayRoster<P extends { id: string }>(
  day: string,
  people: readonly P[],
  shifts: readonly (PeopleShiftTimes & { staffId: string; day: string })[],
  answers: readonly PeopleEffectiveAvailability[]
): PeopleDayRoster<P> {
  const shiftFor = new Map(shifts.filter((s) => s.day === day).map((s) => [s.staffId, s]))
  const answerFor = new Map(answers.filter((a) => a.day === day).map((a) => [a.staffId, a]))
  const on: Array<PeopleDayRosterEntry<P>> = []
  const free: Array<PeopleDayRosterEntry<P>> = []
  const away: Array<PeopleDayRosterEntry<P>> = []
  for (const person of people) {
    const shift = shiftFor.get(person.id) ?? null
    const answer = answerFor.get(person.id) ?? null
    const saidNo = answer?.status === 'unavailable'
    const entry = { person, shift, answer, clash: !!shift && saidNo, saidYes: answer?.status === 'available' }
    if (shift) on.push(entry)
    else if (saidNo) away.push(entry)
    else free.push(entry)
  }
  return {
    day,
    on,
    free,
    away,
    minutes: peopleTotalShiftMinutes(on.map((e) => e.shift!)),
    clashes: on.filter((e) => e.clash).length
  }
}

/** "Nobody on", "3 on", "3 on · 24h". */
export function peopleDayCoverLabel(roster: { on: unknown[]; minutes: number }): string {
  if (roster.on.length === 0) return 'Nobody on'
  const who = `${roster.on.length} on`
  return roster.minutes > 0 ? `${who} · ${peopleHoursLabel(roster.minutes)}` : who
}

/* ---------- calendar words ---------- */

export interface PeopleCalendarCell {
  day: string
  date: number
  inMonth: boolean
}

/** Six weeks of days for a 'YYYY-MM', Sunday first. */
export function peopleMonthGrid(month: string): PeopleCalendarCell[] {
  const [y, m] = month.split('-').map(Number)
  if (!Number.isFinite(y) || !Number.isFinite(m)) return []
  const first = Date.UTC(y!, m! - 1, 1, 12)
  const firstWeekday = new Date(first).getUTCDay()
  const daysInMonth = new Date(Date.UTC(y!, m!, 0, 12)).getUTCDate()
  const out: PeopleCalendarCell[] = []
  for (let i = 0; i < 42; i++) {
    const offset = i - firstWeekday
    const d = new Date(first + offset * DAY_MS)
    out.push({ day: d.toISOString().slice(0, 10), date: d.getUTCDate(), inMonth: offset >= 0 && offset < daysInMonth })
  }
  return out
}

export function peopleMonthOf(day: string): string {
  return day.slice(0, 7)
}

export function peopleAddMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  if (!Number.isFinite(y) || !Number.isFinite(m)) return month
  const total = y! * 12 + (m! - 1) + n
  const ny = Math.floor(total / 12)
  const nm = total - ny * 12 + 1
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}`
}

/** "August 2026". */
export function peopleMonthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  if (!Number.isFinite(y) || !Number.isFinite(m)) return month
  return `${PEOPLE_MONTH_NAMES[m! - 1] ?? month} ${y}`
}

/** "Thu 13 Aug". */
export function peopleDayLabel(day: string): string {
  const t = Date.parse(`${day}T12:00:00Z`)
  if (!Number.isFinite(t)) return day
  const d = new Date(t)
  const weekday = (PEOPLE_WEEKDAY_NAMES[d.getUTCDay()] ?? '').slice(0, 3)
  const mon = (PEOPLE_MONTH_NAMES[d.getUTCMonth()] ?? '').slice(0, 3)
  return `${weekday} ${d.getUTCDate()} ${mon}`
}

/** The seven days of a rota week starting on `monday`. */
export function peopleWeekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}
