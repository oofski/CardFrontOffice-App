import { describe, expect, it } from 'vitest'
import {
  SHIP_NO_SLIPS_MESSAGE,
  SHIP_USPS_BATCH_SIZE,
  shipBatchUrls,
  shipCreateTeamMatcher,
  shipDetectSport,
  shipGroupIntoLines,
  shipImportCounts,
  shipOunceTextToTenths,
  shipParsePages,
  shipShareSpotPrice,
  shipToPriceCents
} from '../../packages/domain/src/shipping'
import { slipLines, type SlipBuyer } from '../support/slipPdf'

/** Pages as the PDF reader hands them over: one string per page, a line per line. */
const page = (b: SlipBuyer) => slipLines(b).join('\n')

const one: SlipBuyer = {
  handle: 'demo_buyer_one',
  name: 'Alex Sample',
  address: ['100 Example St', 'Springfield, IL 62701 US'],
  tracking: '9400 1000 0000 0000 0001 01',
  ounces: '4.5',
  isNew: true,
  items: [
    { text: 'Break #1 Chicago Bears', price: '12.00' },
    { text: 'Break #1 Green Bay Packers / Detroit Lions', price: '25.01' },
    { text: 'Break #2 Dallas Cowboys', price: '15.00' },
    { text: 'Giveaway Card', price: '0.00' }
  ]
}
const two: SlipBuyer = {
  handle: 'demo_buyer_two',
  name: 'Sam Example',
  address: ['200 Sample Ave', 'Lakeside, WI 53000 US'],
  tracking: '9400 1000 0000 0000 0001 02',
  ounces: '3',
  items: [
    { text: 'Break #1 Minnesota Vikings', price: '9.50' },
    { text: 'Break #2 Philadelphia Eagles', price: '20.00' }
  ]
}

describe('reading numbers off a slip', () => {
  it('reads ounces into whole tenths, rounding the hundredths', () => {
    expect(shipOunceTextToTenths('4.5')).toBe(45)
    expect(shipOunceTextToTenths('3')).toBe(30)
    expect(shipOunceTextToTenths('2.25')).toBe(23)
    expect(shipOunceTextToTenths('2.24')).toBe(22)
    expect(shipOunceTextToTenths('heavy')).toBeNull()
    expect(shipOunceTextToTenths('-1')).toBeNull()
  })

  it('reads prices into cents and treats the unreadable as free', () => {
    expect(shipToPriceCents('12.00')).toBe(1200)
    expect(shipToPriceCents('1,234.56')).toBe(123456)
    expect(shipToPriceCents('')).toBe(0)
    expect(shipToPriceCents(null)).toBe(0)
  })

  it('splits a shared spot so the parts add back to the price, odd cents first', () => {
    expect(shipShareSpotPrice(2501, 2)).toEqual([1251, 1250])
    expect(shipShareSpotPrice(1000, 3)).toEqual([334, 333, 333])
    expect(shipShareSpotPrice(0, 2)).toEqual([0, 0])
    for (const [cents, n] of [[999, 4], [1, 3], [123457, 7]] as const) {
      const parts = shipShareSpotPrice(cents, n)
      expect(parts.reduce((a, b) => a + b, 0)).toBe(cents)
      expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1)
    }
  })

  it('puts PDF text items back into lines, top to bottom and left to right', () => {
    const lines = shipGroupIntoLines([
      { s: 'Bears', x: 120, y: 700 },
      { s: 'Break #1', x: 40, y: 701 },
      { s: 'To: demo_buyer_one', x: 40, y: 740 },
      { s: '$12.00', x: 300, y: 699 }
    ])
    expect(lines).toEqual(['To: demo_buyer_one', 'Break #1 Bears $12.00'])
  })

  it('makes carrier tracking links 35 numbers at a time, without repeats', () => {
    const numbers = Array.from({ length: 71 }, (_, i) => `94001000000000000${String(i).padStart(5, '0')}`)
    const urls = shipBatchUrls([...numbers, numbers[0]!, ''])
    expect(SHIP_USPS_BATCH_SIZE).toBe(35)
    expect(urls.map((u) => u.count)).toEqual([35, 35, 1])
    expect(urls[0]!.url).toContain(encodeURIComponent(`${numbers[0]},${numbers[1]}`))
  })
})

describe('matching team names', () => {
  it('matches full names, nicknames and short forms within a league', () => {
    const nfl = shipCreateTeamMatcher('nfl')
    expect(nfl.matchTeam('Green Bay Packers')?.team).toBe('Green Bay Packers')
    expect(nfl.matchTeam('packers')?.team).toBe('Green Bay Packers')
    expect(nfl.matchTeam('Gotham Rockets')?.team ?? null).toBeNull()
  })

  it('tells the league from the teams on the slips', () => {
    const d = shipDetectSport(['Chicago Bears', 'Dallas Cowboys', 'Detroit Lions', 'Minnesota Vikings', 'Philadelphia Eagles', 'Green Bay Packers'])
    expect(d.sport).toBe('nfl')
  })
})

describe('parsing packing slips', () => {
  it('turns slips into buyers, packages, breaks and cards, in cents', () => {
    const d = shipParsePages([page(one), page(two)], { sport: 'nfl', eventDate: '2026-03-14' })
    expect(d.customers.map((c) => [c.handle, c.realName, c.isNew, c.pages])).toEqual([
      ['demo_buyer_one', 'Alex Sample', true, [1]],
      ['demo_buyer_two', 'Sam Example', false, [2]]
    ])
    expect(d.shipments.map((s) => [s.handle, s.trackingNumber, s.weightTenthsOz])).toEqual([
      ['demo_buyer_one', '9400100000000000000101', 45],
      ['demo_buyer_two', '9400100000000000000102', 30]
    ])
    expect(d.breaks.map((b) => b.breakLabel)).toEqual(['1', '2'])
    expect(d.slots.map((s) => [s.breakLabel, s.teamName, s.priceCents, s.isGiveaway, s.loose])).toEqual([
      ['1', 'Chicago Bears', 1200, false, null],
      ['1', 'Green Bay Packers', 1251, false, null],
      ['1', 'Detroit Lions', 1250, false, null],
      ['2', 'Dallas Cowboys', 1500, false, null],
      [null, 'Giveaway Card', 0, true, 'giveaway'],
      ['1', 'Minnesota Vikings', 950, false, null],
      ['2', 'Philadelphia Eagles', 2000, false, null]
    ])
    expect(d.warnings).toEqual([])
    expect(shipImportCounts(d)).toEqual({ customers: 2, breaks: 2, teamSlots: 7, shipments: 2, warnings: 0, giveaways: 1, cardValueCents: 8151 })
    const audit = d.breakAudit.find((a) => a.breakLabel === '1')!
    expect(audit).toMatchObject({ maxTeams: 32, distinctTeamCount: 4, hasAll: false, collisions: [] })
    expect(audit.missingTeams).toHaveLength(28)
  })

  it('flags a team sold to two buyers in one break, and a team it cannot match', () => {
    const clash: SlipBuyer = { ...two, items: [{ text: 'Break #1 Chicago Bears', price: '9.00' }, { text: 'Break #1 Gotham Rockets', price: '1.00' }] }
    const d = shipParsePages([page(one), page(clash)], { sport: 'nfl' })
    const messages = d.warnings.map((w) => w.message)
    expect(messages.some((m) => m.includes('Chicago Bears is assigned to 2 customers'))).toBe(true)
    expect(messages.some((m) => m.includes('Could not match “Gotham Rockets”'))).toBe(true)
    // Nothing is dropped: both cards stay on the floor for a person to sort out.
    expect(d.slots.filter((s) => s.teamName === 'Chicago Bears')).toHaveLength(2)
  })

  it('says so plainly when a file has no packing slips in it', () => {
    const d = shipParsePages(['Quarterly newsletter\nNothing to ship here'], {})
    expect(d.customers).toEqual([])
    expect(d.warnings.map((w) => w.message)).toContain(SHIP_NO_SLIPS_MESSAGE)
  })
})
