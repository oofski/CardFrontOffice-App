import { addDays, isBusinessDate } from '../time'
import { peopleDaysBetween, peopleMondayOf, peopleWeekdayOf, PEOPLE_MONTH_NAMES, PEOPLE_WEEKDAY_NAMES } from './schedule'

/**
 * PAY PERIODS, OVERTIME AND WHAT THE TEAM COSTS.
 *
 * Pay periods repeat every `everyDays` days from an anchor day (the first
 * day of any one period). Payroll for a period is run `runLagDays` after it
 * ends and people are paid `payLagDays` after it ends. Every date is a
 * business date in the workspace's zone, moved at UTC noon.
 *
 * Overtime is weekly: minutes over 40 hours in a Monday-to-Sunday week,
 * where the week is the one the clock-in's business day falls in.
 *
 * Money is integer cents throughout. Wages for a worked day are the rate in
 * force on that day times the minutes, rounded once per day; a monthly bonus
 * and a salary are spread over the days of each month and rounded once per
 * month.
 */

export interface PeoplePayrollSchedule {
  /** The first day of any one pay period. */
  anchor: string
  everyDays: number
  runLagDays: number
  payLagDays: number
}

/** A Monday anchor, every two weeks, run three days after, paid five days after. */
export const PEOPLE_DEFAULT_PAYROLL_SCHEDULE: PeoplePayrollSchedule = {
  anchor: '2026-08-03',
  everyDays: 14,
  runLagDays: 3,
  payLagDays: 5
}

export interface PeoplePayPeriod {
  start: string
  end: string
  /** The day payroll is run for it. */
  runOn: string
  /** The day people are paid for it. */
  paidOn: string
  /** The period today is in. */
  current: boolean
}

function step(schedule: PeoplePayrollSchedule): number {
  return Math.max(1, Math.trunc(schedule.everyDays))
}

/** The first day on or after `from` that is a whole number of periods from the anchor. */
export function peopleNextOccurrence(anchor: string, everyDays: number, from: string): string {
  const s = Math.max(1, Math.trunc(everyDays))
  const cycles = Math.ceil(peopleDaysBetween(anchor, from) / s)
  return addDays(anchor, cycles * s)
}

function periodFrom(schedule: PeoplePayrollSchedule, start: string, current: boolean): PeoplePayPeriod {
  const end = addDays(start, step(schedule) - 1)
  return { start, end, runOn: addDays(end, schedule.runLagDays), paidOn: addDays(end, schedule.payLagDays), current }
}

/** The pay period a business day falls in. */
export function peoplePayPeriodFor(schedule: PeoplePayrollSchedule, day: string): PeoplePayPeriod {
  const next = peopleNextOccurrence(schedule.anchor, schedule.everyDays, day)
  const start = next === day ? day : addDays(next, -step(schedule))
  return periodFrom(schedule, start, false)
}

/** The period today is in, then the ones before it, newest first. */
export function peopleRecentPayPeriods(schedule: PeoplePayrollSchedule, today: string, count: number): PeoplePayPeriod[] {
  const here = peoplePayPeriodFor(schedule, today)
  const out: PeoplePayPeriod[] = []
  for (let i = 0; i < Math.max(1, Math.trunc(count)); i++) {
    out.push(periodFrom(schedule, addDays(here.start, -i * step(schedule)), i === 0))
  }
  return out
}

/** The period before the one today is in. */
export function peopleLastClosedPayPeriod(schedule: PeoplePayrollSchedule, today: string): PeoplePayPeriod {
  const here = peoplePayPeriodFor(schedule, today)
  return periodFrom(schedule, addDays(here.start, -step(schedule)), false)
}

/** The weekday names a schedule falls on, for the sentence that explains it. */
export function peoplePayrollWeekdays(schedule: PeoplePayrollSchedule): { opensOn: string; closesOn: string; runOn: string; paidOn: string } {
  const p = periodFrom(schedule, schedule.anchor, false)
  const name = (day: string): string => PEOPLE_WEEKDAY_NAMES[peopleWeekdayOf(day)] ?? ''
  return { opensOn: name(p.start), closesOn: name(p.end), runOn: name(p.runOn), paidOn: name(p.paidOn) }
}

/** The sentence under "Pay periods" that explains how the schedule runs. */
export function peoplePayrollExplainer(schedule: PeoplePayrollSchedule): string {
  const w = peoplePayrollWeekdays(schedule)
  const days = step(schedule)
  const span = days === 7 ? 'week' : days === 14 ? 'fortnight' : 'period'
  return (
    `A period is ${days} days of work, ${w.opensOn} to ${w.closesOn}. Payroll is run ${schedule.runLagDays} days after it closes ` +
    `and the money lands ${schedule.payLagDays} days after it closes, so a ${span} ending on a ${w.closesOn} is run that ` +
    `${w.runOn} and paid that ${w.paidOn}.`
  )
}

export function peopleValidatePayrollSchedule(s: PeoplePayrollSchedule): string | null {
  if (!isBusinessDate(s.anchor)) return 'Give the first day of a pay period as a real calendar day.'
  if (s.everyDays !== 7 && s.everyDays !== 14) return 'Pay periods are one week or two weeks.'
  if (!Number.isInteger(s.runLagDays) || s.runLagDays < 0 || s.runLagDays > 30) return 'Payroll is run between 0 and 30 days after a period ends.'
  if (!Number.isInteger(s.payLagDays) || s.payLagDays < 0 || s.payLagDays > 30) return 'Pay day is between 0 and 30 days after a period ends.'
  if (s.payLagDays < s.runLagDays) return 'Pay day cannot come before payroll is run.'
  return null
}

/** "Nov 23". */
export function peopleShortDay(day: string): string {
  const t = Date.parse(`${day}T12:00:00Z`)
  if (!Number.isFinite(t)) return day
  const d = new Date(t)
  return `${(PEOPLE_MONTH_NAMES[d.getUTCMonth()] ?? '').slice(0, 3)} ${d.getUTCDate()}`
}

/** "Wednesday, Dec 9". */
export function peopleLongDay(day: string): string {
  const t = Date.parse(`${day}T12:00:00Z`)
  if (!Number.isFinite(t)) return day
  const d = new Date(t)
  return `${PEOPLE_WEEKDAY_NAMES[d.getUTCDay()]}, ${peopleShortDay(day)}`
}

/** "Nov 23 – Dec 6". */
export function peoplePeriodWords(start: string, end: string): string {
  return `${peopleShortDay(start)} – ${peopleShortDay(end)}`
}

export interface PeopleRangePreset {
  id: 'this-week' | 'last-week' | 'last-payroll' | 'this-payroll' | 'this-month' | 'last-month'
  label: string
  /** First business day, inclusive. */
  from: string
  /** Last business day, inclusive. */
  to: string
}

/** The quick ranges the timesheet offers, for a given business today. */
export function peopleRangePresets(schedule: PeoplePayrollSchedule, today: string): PeopleRangePreset[] {
  const monday = peopleMondayOf(today)
  const current = peoplePayPeriodFor(schedule, today)
  const last = peopleLastClosedPayPeriod(schedule, today)
  const month = today.slice(0, 7)
  const firstOfMonth = `${month}-01`
  const lastOfMonth = addDays(`${peopleMonthAfter(month)}-01`, -1)
  const prevMonth = peopleMonthBefore(month)
  return [
    { id: 'this-week', label: 'This week', from: monday, to: addDays(monday, 6) },
    { id: 'last-week', label: 'Last week', from: addDays(monday, -7), to: addDays(monday, -1) },
    { id: 'last-payroll', label: `Last payroll (${peoplePeriodWords(last.start, last.end)})`, from: last.start, to: last.end },
    { id: 'this-payroll', label: `Current payroll (${peoplePeriodWords(current.start, current.end)})`, from: current.start, to: current.end },
    { id: 'this-month', label: 'This month', from: firstOfMonth, to: lastOfMonth },
    { id: 'last-month', label: 'Last month', from: `${prevMonth}-01`, to: addDays(firstOfMonth, -1) }
  ]
}

function peopleMonthAfter(month: string): string {
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

function peopleMonthBefore(month: string): string {
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/* ---------- hours and overtime ---------- */

/** Weekly overtime starts after 40 hours. */
export const PEOPLE_WEEKLY_OVERTIME_MINUTES = 40 * 60

export interface PeopleTimeSpan {
  clockIn: string
  clockOut: string | null
  /** The business day the clock-in fell on. */
  workDay: string
}

/** Minutes between clock-in and clock-out; an open entry counts nothing yet. */
export function peopleEntryMinutes(e: { clockIn: string; clockOut: string | null }): number {
  if (!e.clockOut) return 0
  const m = (Date.parse(e.clockOut) - Date.parse(e.clockIn)) / 60000
  return Number.isFinite(m) && m > 0 ? m : 0
}

export interface PeopleHoursTotals {
  totalMinutes: number
  regularMinutes: number
  overtimeMinutes: number
}

/** Regular and overtime minutes, bucketed by the Monday-to-Sunday week of each clock-in. */
export function peopleComputeHours(entries: readonly PeopleTimeSpan[]): PeopleHoursTotals {
  const byWeek = new Map<string, number>()
  for (const e of entries) {
    const m = peopleEntryMinutes(e)
    if (m <= 0) continue
    const week = peopleMondayOf(e.workDay)
    byWeek.set(week, (byWeek.get(week) ?? 0) + m)
  }
  let total = 0
  let regular = 0
  let overtime = 0
  for (const weekMin of byWeek.values()) {
    total += weekMin
    regular += Math.min(weekMin, PEOPLE_WEEKLY_OVERTIME_MINUTES)
    overtime += Math.max(0, weekMin - PEOPLE_WEEKLY_OVERTIME_MINUTES)
  }
  return { totalMinutes: Math.round(total), regularMinutes: Math.round(regular), overtimeMinutes: Math.round(overtime) }
}

/** Minutes worked per person per business day, from closed entries. */
export function peopleWorkedDays(entries: readonly (PeopleTimeSpan & { staffId: string })[]): PeopleWorkedDay[] {
  const bucket = new Map<string, number>()
  for (const e of entries) {
    const m = peopleEntryMinutes(e)
    if (m <= 0) continue
    const key = `${e.staffId}|${e.workDay}`
    bucket.set(key, (bucket.get(key) ?? 0) + m)
  }
  return [...bucket.entries()].map(([key, minutes]) => {
    const [staffId, day] = key.split('|') as [string, string]
    return { staffId, day, minutes }
  })
}

/* ---------- pay ---------- */

export type PeoplePayType = 'hourly' | 'salary'
export const PEOPLE_PAY_TYPES: readonly PeoplePayType[] = ['hourly', 'salary']

export interface PeoplePayRate {
  id: string
  staffId: string
  payType: PeoplePayType
  hourlyRateCents: number
  monthlyBonusCents: number
  annualSalaryCents: number
  /** The first day this pay applies. */
  effectiveFrom: string
}

export interface PeopleBonusMonth {
  staffId: string
  /** 'YYYY-MM'. */
  month: string
  amountCents: number
}

export interface PeopleWorkedDay {
  staffId: string
  day: string
  minutes: number
}

export interface PeoplePayrollPerson {
  staffId: string
  name: string
  /** Hourly minutes that were costed. */
  minutes: number
  /** Hourly wages plus salary. */
  wagesCents: number
  salaryCents: number
  bonusCents: number
  totalCents: number
  /** Days worked with no pay rate in force: named, not costed. */
  unratedDays: string[]
  unratedMinutes: number
}

export interface PeoplePayrollBreakdown {
  from: string
  to: string
  wagesCents: number
  bonusesCents: number
  totalCents: number
  people: PeoplePayrollPerson[]
  gaps: string[]
}

export interface PeoplePayrollInput {
  from: string
  to: string
  worked: readonly PeopleWorkedDay[]
  rates: readonly PeoplePayRate[]
  bonusMonths: readonly PeopleBonusMonth[]
  people: ReadonlyArray<{ id: string; name: string; leftOn?: string | null }>
}

export function peopleIsMonthKey(month: unknown): month is string {
  if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) return false
  const m = Number(month.slice(5, 7))
  return m >= 1 && m <= 12
}

export function peopleDaysInMonth(month: string): number {
  if (!peopleIsMonthKey(month)) return 0
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0, 12)).getUTCDate()
}

/** The pay in force on a day: the latest that has started. */
export function peopleRateOn<T extends { effectiveFrom: string }>(rates: readonly T[], day: string): T | null {
  if (!isBusinessDate(day)) return null
  let best: T | null = null
  for (const r of rates) {
    if (!isBusinessDate(r.effectiveFrom) || r.effectiveFrom > day) continue
    if (!best || r.effectiveFrom > best.effectiveFrom) best = r
  }
  return best
}

/** How many days of `month` fall inside from..to. */
export function peopleDaysCovered(month: string, from: string, to: string): number {
  if (!peopleIsMonthKey(month) || !isBusinessDate(from) || !isBusinessDate(to) || from > to) return 0
  const first = `${month}-01`
  const last = `${month}-${String(peopleDaysInMonth(month)).padStart(2, '0')}`
  const lo = from > first ? from : first
  const hi = to < last ? to : last
  if (lo > hi) return 0
  return peopleDaysBetween(lo, hi) + 1
}

/** A hundred years of months is the most one range may span. */
export const PEOPLE_MAX_PAYROLL_MONTHS = 1200

export function peopleMonthsBetween(from: string, to: string): string[] {
  if (!isBusinessDate(from) || !isBusinessDate(to) || from > to) return []
  const out: string[] = []
  let cursor = from.slice(0, 7)
  const end = to.slice(0, 7)
  while (cursor <= end) {
    if (out.length >= PEOPLE_MAX_PAYROLL_MONTHS) return []
    out.push(cursor)
    cursor = peopleMonthAfter(cursor)
  }
  return out
}

/** What the team cost for from..to inclusive: wages from hours, salary and bonus spread by day. */
export function peoplePayrollForRange(input: PeoplePayrollInput): PeoplePayrollBreakdown {
  const from = isBusinessDate(input.from) ? input.from : ''
  const to = isBusinessDate(input.to) ? input.to : ''
  if (!from || !to || from > to) return { from: '', to: '', wagesCents: 0, bonusesCents: 0, totalCents: 0, people: [], gaps: [] }

  const nameOf = new Map(input.people.map((p) => [p.id, p.name]))
  const leftOnOf = new Map(input.people.filter((p) => isBusinessDate(p.leftOn ?? '')).map((p) => [p.id, p.leftOn as string]))
  const ratesBy = new Map<string, PeoplePayRate[]>()
  for (const r of input.rates) {
    const list = ratesBy.get(r.staffId)
    if (list) list.push(r)
    else ratesBy.set(r.staffId, [r])
  }
  const bonusAt = new Map<string, number>()
  for (const b of input.bonusMonths) if (peopleIsMonthKey(b.month)) bonusAt.set(`${b.staffId}|${b.month}`, Math.max(0, Math.trunc(b.amountCents)))

  interface Acc {
    wage: number
    bonus: number
    salary: number
    minutes: number
    unratedDays: string[]
    unratedMinutes: number
  }
  const acc = new Map<string, Acc>()
  const reach = (id: string): Acc => {
    let a = acc.get(id)
    if (!a) {
      a = { wage: 0, bonus: 0, salary: 0, minutes: 0, unratedDays: [], unratedMinutes: 0 }
      acc.set(id, a)
    }
    return a
  }

  // Hourly wages, one worked day at a time at that day's rate.
  for (const w of input.worked) {
    if (!isBusinessDate(w.day) || w.day < from || w.day > to) continue
    const minutes = Math.max(0, Number(w.minutes) || 0)
    if (minutes === 0) continue
    const a = reach(w.staffId)
    const rate = peopleRateOn(ratesBy.get(w.staffId) ?? [], w.day)
    if (!rate) {
      a.unratedMinutes += minutes
      if (!a.unratedDays.includes(w.day)) a.unratedDays.push(w.day)
      continue
    }
    if (rate.payType === 'salary') continue
    a.minutes += minutes
    a.wage += Math.round((rate.hourlyRateCents * minutes) / 60)
  }

  const months = peopleMonthsBetween(from, to)
  for (const [staffId, rates] of ratesBy) {
    const dated = rates.filter((r) => isBusinessDate(r.effectiveFrom))
    if (dated.length === 0) continue
    const left = leftOnOf.get(staffId)
    const until = left && left < to ? left : to

    // Monthly bonus: a month's own figure replaces the standing one and is not stopped by leaving.
    const firstMonth = dated.map((r) => r.effectiveFrom).sort()[0]!.slice(0, 7)
    for (const month of months) {
      if (month < firstMonth) continue
      const monthDays = peopleDaysInMonth(month)
      const own = bonusAt.get(`${staffId}|${month}`)
      const covered = peopleDaysCovered(month, from, own !== undefined ? to : until)
      if (covered <= 0) continue
      let share = 0
      if (own !== undefined) share = own * covered
      else {
        let day = `${month}-01` > from ? `${month}-01` : from
        for (let i = 0; i < covered; i++, day = addDays(day, 1)) share += peopleRateOn(rates, day)?.monthlyBonusCents ?? 0
      }
      if (share !== 0) reach(staffId).bonus += Math.round(share / monthDays)
    }

    // Salary: a twelfth of the year's pay each month, spread over its days.
    const salaried = dated.filter((r) => r.payType === 'salary').map((r) => r.effectiveFrom).sort()
    if (salaried.length === 0) continue
    const firstSalaryMonth = salaried[0]!.slice(0, 7)
    for (const month of months) {
      if (month < firstSalaryMonth) continue
      const monthDays = peopleDaysInMonth(month)
      const covered = peopleDaysCovered(month, from, until)
      if (covered <= 0) continue
      let yearCents = 0
      let day = `${month}-01` > from ? `${month}-01` : from
      for (let i = 0; i < covered; i++, day = addDays(day, 1)) {
        const inForce = peopleRateOn(rates, day)
        if (inForce?.payType === 'salary') yearCents += inForce.annualSalaryCents
      }
      if (yearCents === 0) continue
      const share = Math.round(yearCents / (12 * monthDays))
      const a = reach(staffId)
      a.wage += share
      a.salary += share
    }
  }

  const people: PeoplePayrollPerson[] = []
  let wages = 0
  let bonuses = 0
  for (const [staffId, a] of acc) {
    wages += a.wage
    bonuses += a.bonus
    people.push({
      staffId,
      name: nameOf.get(staffId) ?? 'Somebody no longer on the team',
      minutes: Math.round(a.minutes),
      wagesCents: a.wage,
      salaryCents: a.salary,
      bonusCents: a.bonus,
      totalCents: a.wage + a.bonus,
      unratedDays: a.unratedDays.slice().sort(),
      unratedMinutes: Math.round(a.unratedMinutes)
    })
  }
  people.sort((x, y) => y.totalCents - x.totalCents || x.name.localeCompare(y.name))
  return { from, to, wagesCents: wages, bonusesCents: bonuses, totalCents: wages + bonuses, people, gaps: peoplePayrollGaps(people) }
}

/** One sentence per person whose hours could not be costed. */
export function peoplePayrollGaps(people: readonly PeoplePayrollPerson[]): string[] {
  const out: string[] = []
  for (const p of people) {
    if (p.unratedMinutes <= 0) continue
    const hours = Math.round((p.unratedMinutes / 60) * 10) / 10
    const days = p.unratedDays.length
    out.push(
      `${p.name} worked ${hours} ${hours === 1 ? 'hour' : 'hours'} over ${days} ${days === 1 ? 'day' : 'days'} with no pay rate on file, so those hours are not in this figure.`
    )
  }
  return out
}

export interface PeoplePayRateInput {
  payType: PeoplePayType
  hourlyRateCents: number
  monthlyBonusCents: number
  annualSalaryCents: number
  effectiveFrom: string
}

/** Why this pay cannot be saved, or null. The caps catch a typed extra zero. */
export function peopleValidatePayRate(input: PeoplePayRateInput): string | null {
  if (!isBusinessDate(input.effectiveFrom) || input.effectiveFrom >= '9000-01-01') return 'Give the date this pay starts, as a real calendar day.'
  if (!PEOPLE_PAY_TYPES.includes(input.payType)) return 'Pick Hourly or Salary.'
  const whole = (n: number): boolean => Number.isSafeInteger(n) && n >= 0
  if (!whole(input.monthlyBonusCents)) return 'A monthly bonus cannot be negative.'
  if (input.payType === 'salary') {
    if (!whole(input.annualSalaryCents)) return 'A salary cannot be negative.'
    if (input.annualSalaryCents > 1_000_000_000) return 'That salary looks like a typo. Check it before saving.'
  } else {
    if (!whole(input.hourlyRateCents)) return 'An hourly rate cannot be negative.'
    if (input.hourlyRateCents > 1_000_000) return 'That hourly rate looks like a typo. Check it before saving.'
  }
  if (input.monthlyBonusCents > 100_000_000) return 'That bonus looks like a typo. Check it before saving.'
  return null
}
