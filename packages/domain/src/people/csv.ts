import { wallClockOf } from '../time'
import { peopleComputeHours, peopleEntryMinutes, type PeopleHoursTotals, type PeopleTimeSpan } from './payroll'

/**
 * HOURS AS SPREADSHEETS: one person's timesheet, and the team's hours in the
 * columns a payroll provider (Gusto) imports. Times are shown in the
 * workspace's zone. Lines end CRLF, as spreadsheet programs expect.
 */

/** One CSV cell, quoted when it must be. A leading = + - @ is defused so a name cannot run as a formula. */
export function peopleCsvCell(value: string | number | null | undefined): string {
  let s = value == null ? '' : String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

function hours2(minutes: number): string {
  return (minutes / 60).toFixed(2)
}

/** Blank rather than 0.00, so a provider does not read a zero as a figure to import. */
function hoursCell(minutes: number): string {
  const s = hours2(minutes)
  return s === '0.00' ? '' : s
}

const pad = (n: number): string => String(n).padStart(2, '0')

function localParts(iso: string, zone: string): { date: string; time: string } {
  const wc = wallClockOf(Date.parse(iso), zone)
  if (!wc) return { date: '', time: '' }
  return { date: `${wc.year}-${pad(wc.month)}-${pad(wc.day)}`, time: `${pad(wc.hour)}:${pad(wc.minute)}:${pad(wc.second)}` }
}

export interface PeopleCsvPerson {
  name: string
  email: string
  employeeCode: string
}

export interface PeopleCsvEntry extends PeopleTimeSpan {
  source: string
  note: string
}

/** One person's entries, one row each, then a totals line. */
export function peopleTimesheetCsv(person: PeopleCsvPerson, entries: readonly PeopleCsvEntry[], zone: string): string {
  const header = ['Employee', 'Company ID', 'Email', 'Date', 'Clock in', 'Clock out', 'Hours', 'Source', 'Note']
  const lines = [header.map(peopleCsvCell).join(',')]
  for (const e of entries) {
    const inAt = localParts(e.clockIn, zone)
    const outAt = e.clockOut ? localParts(e.clockOut, zone) : null
    lines.push(
      [
        person.name,
        person.employeeCode,
        person.email,
        inAt.date,
        inAt.time,
        outAt ? outAt.time : '',
        e.clockOut ? hours2(peopleEntryMinutes(e)) : '',
        e.source,
        e.note
      ]
        .map(peopleCsvCell)
        .join(',')
    )
  }
  const totals = peopleComputeHours(entries)
  lines.push('')
  lines.push(['Totals', '', '', '', '', '', hours2(totals.totalMinutes)].map(peopleCsvCell).join(','))
  return lines.join('\r\n')
}

/** "First" and "Rest of the name" from one name. */
export function peopleSplitName(name: string): { first: string; last: string } {
  const clean = name.trim().replace(/\s+/g, ' ')
  const i = clean.indexOf(' ')
  return i === -1 ? { first: clean, last: '' } : { first: clean.slice(0, i), last: clean.slice(i + 1) }
}

export interface PeopleGustoRow {
  person: PeopleCsvPerson
  totals: PeopleHoursTotals
}

/** The team's hours for a pay period. People with no hours are left out. `to` is the last day included. */
export function peopleGustoCsv(rows: readonly PeopleGustoRow[], from: string, to: string): string {
  const header = ['First name', 'Last name', 'Employee email', 'Company ID', 'Regular hours', 'Overtime hours', 'Total hours', 'Pay period start', 'Pay period end']
  const lines = [header.map(peopleCsvCell).join(',')]
  for (const { person, totals } of rows) {
    if (hours2(totals.totalMinutes) === '0.00') continue
    const { first, last } = peopleSplitName(person.name)
    lines.push(
      [first, last, person.email, person.employeeCode, hoursCell(totals.regularMinutes), hoursCell(totals.overtimeMinutes), hoursCell(totals.totalMinutes), from, to]
        .map(peopleCsvCell)
        .join(',')
    )
  }
  return lines.join('\r\n')
}

/** A file name that is safe on every system. */
export function peopleCsvFileName(parts: readonly string[]): string {
  return `${parts
    .map((p) => p.replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, ''))
    .filter(Boolean)
    .join('-')}.csv`
}
