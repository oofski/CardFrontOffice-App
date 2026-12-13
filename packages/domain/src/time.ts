/**
 * Workspace time: wall clocks, instants and business dates.
 *
 * Ported from RM's businessTime.ts, with one structural change: RM had ONE
 * business zone for the whole app (a module-level variable set at boot). Here
 * every workspace has its own IANA zone, so the zone is ALWAYS an argument.
 * There is no default zone and no global to set; a conversion that forgets to
 * say which workspace it is for does not compile.
 *
 * THE TRAP THIS EXISTS FOR (from RM, where it cost a season of mismatched
 * ledgers): two kinds of time meet in this app.
 *
 *   - A WALL CLOCK is a local day plus local HH:MM. It is an intention: "the
 *     show starts at 7pm". It means nothing without a zone.
 *   - An INSTANT is a physical event: a clock-in, a sale row, a payment. It is
 *     stored as timestamptz and is the same moment everywhere.
 *
 * Converting between them needs the workspace's zone. RM's server ran in a
 * container whose local zone was UTC while the owner's browser was on Central,
 * so a naked "6:20 PM" from a marketplace export was read five hours early and
 * every evening sale missed its own show. Never use the machine's zone:
 * `new Date(y, m, d)`, `getHours()` and friends are banned for business logic.
 *
 * WHY A NAMED ZONE AND NOT AN OFFSET: America/Chicago is UTC-6 in winter and
 * UTC-5 in summer. A stored offset is right half the year.
 *
 * BUSINESS DATES are `date` columns, worked out in the workspace's zone. When a
 * date-only string has to become a JS Date (to add days, say), it is pinned to
 * 12:00 UTC, never midnight: midnight shifted across a daylight-saving change
 * lands on 23:00 the previous day and rounds the wrong way. Noon has eleven
 * hours of slack on either side, more than any real zone offset.
 */

/** Does the platform know this IANA name? */
export function isValidTimeZone(zone: unknown): zone is string {
  if (!zone || typeof zone !== 'string') return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/**
 * One formatter per zone. Construction is far more expensive than formatting,
 * and an import may call this once per row, tens of thousands of times.
 */
const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      // h23 rather than hour12:false: the latter renders midnight as "24" in
      // some ICU builds, which reads back as the wrong day.
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    formatters.set(zone, f)
  }
  return f
}

/** What a clock on the wall in some zone reads. Month is 1-12. */
export interface WallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

/** What the clock in `zone` reads at this instant. */
export function wallClockOf(instantMs: number, zone: string): WallClock | null {
  if (!Number.isFinite(instantMs)) return null
  const parts = formatterFor(zone).formatToParts(new Date(instantMs))
  const get = (type: string): number => {
    const p = parts.find((x) => x.type === type)
    return p ? Number(p.value) : NaN
  }
  const wc: WallClock = {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second')
  }
  for (const v of Object.values(wc)) if (!Number.isFinite(v)) return null
  return wc
}

/**
 * How far `zone` is ahead of UTC at this instant, in milliseconds.
 * Negative for the Americas (Central is -5h in summer, -6h in winter).
 */
export function zoneOffsetMs(instantMs: number, zone: string): number {
  const wc = wallClockOf(instantMs, zone)
  if (!wc) return 0
  // The wall clock READ AS IF it were UTC, minus the real instant, is the offset.
  const asUtc = Date.UTC(wc.year, wc.month - 1, wc.day, wc.hour, wc.minute, wc.second)
  // The millisecond remainder is not in the formatted parts; drop it from both sides.
  return asUtc - (instantMs - (((instantMs % 1000) + 1000) % 1000))
}

/**
 * The instant at which the clock in `zone` reads this wall clock.
 *
 * Solved rather than computed: the offset to apply depends on the instant,
 * which is what we are looking for. Two passes converge everywhere; the first
 * guess is at most an hour out (a DST shift), and the second is evaluated with
 * the offset in force at that guess.
 *
 * The two degenerate cases:
 * - Spring forward: 02:30 does not exist on the morning the clocks jump. It
 *   resolves to the same instant as 01:30.
 * - Fall back: 01:30 happens twice. This returns the FIRST (still on daylight
 *   time), the same choice `Date` makes for a local wall clock.
 */
export function instantFromWallClock(wc: WallClock, zone: string): number {
  const naive = Date.UTC(wc.year, wc.month - 1, wc.day, wc.hour, wc.minute, wc.second)
  if (!Number.isFinite(naive)) return NaN
  let guess = naive - zoneOffsetMs(naive, zone)
  guess = naive - zoneOffsetMs(guess, zone)
  return guess
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0')

/**
 * The workspace's calendar date of an instant, as YYYY-MM-DD.
 *
 * This is the key every daily report groups on. Never the machine's local date
 * and never the UTC date: a show that starts at 9pm Central is 02:00 UTC the
 * next day, so a UTC key files every evening stream under tomorrow.
 */
export function businessDateOf(instant: string | number | Date, zone: string): string {
  const ms = instant instanceof Date ? instant.getTime() : new Date(instant).getTime()
  if (Number.isNaN(ms)) return ''
  const wc = wallClockOf(ms, zone)
  if (!wc) return ''
  return `${pad(wc.year, 4)}-${pad(wc.month)}-${pad(wc.day)}`
}

/** Today's business date in the workspace's zone. */
export function businessToday(zone: string, now: number = Date.now()): string {
  return businessDateOf(now, zone)
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/** Is this a real YYYY-MM-DD calendar date (not 2026-02-30)? */
export function isBusinessDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const m = DATE_ONLY.exec(value)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12))
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3])
  )
}

/**
 * A date-only string as a Date pinned to 12:00 UTC (the noon rule).
 * Returns null for anything that is not a real calendar date.
 */
export function dateAtUtcNoon(date: string): Date | null {
  if (!isBusinessDate(date)) return null
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d, 12))
}

/** Add whole days to a business date. Works at UTC noon, so DST cannot move it. */
export function addDays(date: string, days: number): string {
  const d = dateAtUtcNoon(date)
  if (!d || !Number.isInteger(days)) return ''
  d.setUTCDate(d.getUTCDate() + days)
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/**
 * An instant reduced to its wall-clock digits in the workspace's zone:
 * YYYYMMDDHHMMSS. Useful as the identity half of an imported row's fingerprint,
 * because re-importing after a zone change still recognises the rows.
 */
export function businessStamp(instant: string | number | Date, zone: string): string {
  const ms = instant instanceof Date ? instant.getTime() : new Date(instant).getTime()
  if (Number.isNaN(ms)) return ''
  const wc = wallClockOf(ms, zone)
  if (!wc) return ''
  return pad(wc.year, 4) + pad(wc.month) + pad(wc.day) + pad(wc.hour) + pad(wc.minute) + pad(wc.second)
}

/** A short list of zones to offer first in pickers (US card businesses). */
export const COMMON_TIME_ZONES: readonly string[] = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'America/Toronto',
  'America/Vancouver',
  'Europe/London'
]
