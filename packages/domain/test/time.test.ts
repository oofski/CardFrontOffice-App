import { afterEach, describe, expect, it } from 'vitest'
import {
  addDays,
  businessDateOf,
  businessStamp,
  dateAtUtcNoon,
  instantFromWallClock,
  isBusinessDate,
  isValidTimeZone,
  wallClockOf,
  zoneOffsetMs
} from '../src/time'

const CHI = 'America/Chicago'
const NY = 'America/New_York'

describe('workspace time (ported from RM businessTime)', () => {
  const originalTz = process.env.TZ
  afterEach(() => {
    process.env.TZ = originalTz
  })

  it('knows real zones and refuses junk', () => {
    expect(isValidTimeZone(CHI)).toBe(true)
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
    expect(isValidTimeZone('')).toBe(false)
    expect(isValidTimeZone(undefined)).toBe(false)
  })

  it('reads the offset that was in force at the instant, not a fixed one', () => {
    // January: CST, UTC-6. July: CDT, UTC-5.
    expect(zoneOffsetMs(Date.UTC(2026, 0, 15, 18), CHI)).toBe(-6 * 3600_000)
    expect(zoneOffsetMs(Date.UTC(2026, 6, 15, 18), CHI)).toBe(-5 * 3600_000)
  })

  it('round-trips a wall clock through an instant', () => {
    const wc = { year: 2026, month: 8, day: 7, hour: 18, minute: 20, second: 0 }
    const instant = instantFromWallClock(wc, CHI)
    expect(new Date(instant).toISOString()).toBe('2026-08-07T23:20:00.000Z')
    expect(wallClockOf(instant, CHI)).toEqual(wc)
  })

  it('files an evening show crossing midnight UTC under the local day', () => {
    // 11:15pm Central on 7 Aug is 04:15 UTC on the 8th.
    const late = instantFromWallClock({ year: 2026, month: 8, day: 7, hour: 23, minute: 15, second: 0 }, CHI)
    expect(new Date(late).toISOString().slice(0, 10)).toBe('2026-08-08')
    expect(businessDateOf(late, CHI)).toBe('2026-08-07')
    // The same instant is already the 8th in New York.
    expect(businessDateOf(late, NY)).toBe('2026-08-08')
  })

  it('gives the same answers whatever zone the machine runs in', () => {
    const run = (): string[] => {
      const i = instantFromWallClock({ year: 2026, month: 3, day: 8, hour: 1, minute: 30, second: 0 }, CHI)
      return [
        new Date(i).toISOString(),
        businessDateOf('2026-11-01T06:30:00Z', CHI),
        businessStamp('2026-08-08T04:15:00Z', CHI),
        addDays('2026-03-07', 1),
        addDays('2026-11-01', -1)
      ]
    }
    process.env.TZ = 'UTC'
    const utc = run()
    process.env.TZ = 'America/Chicago'
    const central = run()
    process.env.TZ = 'Asia/Tokyo'
    const tokyo = run()
    expect(central).toEqual(utc)
    expect(tokyo).toEqual(utc)
  })

  it('resolves the two degenerate DST cases the documented way', () => {
    // Spring forward 2026-03-08: 02:30 does not exist; it resolves to the
    // instant 01:30 CST names (07:30 UTC).
    const gap = instantFromWallClock({ year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0 }, CHI)
    expect(new Date(gap).toISOString()).toBe('2026-03-08T07:30:00.000Z')
    // Fall back 2026-11-01: 01:30 happens twice; the first (CDT, UTC-5) wins.
    const twice = instantFromWallClock({ year: 2026, month: 11, day: 1, hour: 1, minute: 30, second: 0 }, CHI)
    expect(new Date(twice).toISOString()).toBe('2026-11-01T06:30:00.000Z')
  })

  it('pins date-only strings to UTC noon so adding days never slips across DST', () => {
    expect(dateAtUtcNoon('2026-03-08')?.toISOString()).toBe('2026-03-08T12:00:00.000Z')
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08')
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09')
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })

  it('refuses dates that do not exist', () => {
    expect(isBusinessDate('2026-02-30')).toBe(false)
    expect(isBusinessDate('2026-2-3')).toBe(false)
    expect(isBusinessDate('2026-12-13')).toBe(true)
    expect(dateAtUtcNoon('nope')).toBeNull()
    expect(addDays('2026-02-30', 1)).toBe('')
  })
})
