import { describe, expect, it } from 'vitest'
import {
  STREAM_DEFAULT_FEE_RATES,
  streamClassifyLedgerRow,
  streamItemPriceFromPayout,
  streamParseBreakNumber,
  streamParseLedgerCents,
  streamParseLedgerCsv,
  streamParseLedgerDate,
  streamSplitByBreak,
  streamWhatnotOrder
} from '../../packages/domain/src/streaming'

const HEADER = 'Created Date,Amount,Listing ID,Order ID,Message,Status,Transaction Type,Completed Date'
const line = (when: string, amount: string, message: string, type: string): string =>
  [when, amount, 'L1', 'O1', message, 'COMPLETED', type, when].map((v) => `"${v.replace(/"/g, '""')}"`).join(',')

describe('streaming ledger cells', () => {
  it('reads both money formats as signed integer cents', () => {
    expect(streamParseLedgerCents('$46.53')).toBe(4653)
    expect(streamParseLedgerCents('-$4.15')).toBe(-415)
    expect(streamParseLedgerCents('($4.15) ')).toBe(-415)
    expect(streamParseLedgerCents('four dollars')).toBeNull()
  })

  it('reads a timestamp on the workspace clock and refuses impossible dates', () => {
    expect(streamParseLedgerDate('Jul 16, 2026, 8:15:00 PM', 'America/New_York')).toBe('2026-07-17T00:15:00.000Z')
    expect(streamParseLedgerDate('Feb 30, 2026, 1:00:00 AM', 'America/New_York')).toBeNull()
  })

  it('sorts lines into buckets; payouts are never revenue', () => {
    expect(streamClassifyLedgerRow('PAYOUT', 'Payout to bank')).toBe('payout')
    expect(streamClassifyLedgerRow('SALES', 'Earnings for selling a Demo Hobby Box - Break #1 - Dallas Cowboys')).toBe('sale')
    expect(streamClassifyLedgerRow('SALES', 'Charged deduction of $3.10 for giveaway order 1')).toBe('giveaway_shipping')
    expect(streamClassifyLedgerRow('ADJUSTMENT', 'Shipping Subsidy')).toBe('shipping_subsidy')
    expect(streamClassifyLedgerRow('ADJUSTMENT', 'Something new')).toBe('unclassified')
    expect(streamParseBreakNumber('Demo Hobby Box [Break #12] Spot')).toBe(12)
  })
})

describe('streaming ledger file', () => {
  it('parses a good file and refuses one that is not a ledger', () => {
    const good = streamParseLedgerCsv([HEADER, line('Jul 16, 2026, 8:15:00 PM', '$46.53', 'Earnings for selling a Demo Hobby Box - Break #1 - Dallas Cowboys', 'SALES')].join('\n'))
    expect(good.headerError).toBeNull()
    expect(good.rows).toHaveLength(1)
    expect(good.quarantine).toHaveLength(0)
    expect(streamParseLedgerCsv('name,email\nx,y').headerError).not.toBeNull()
  })
})

describe('streaming fees and profit per break', () => {
  it('works the item price back out of a payout', () => {
    for (const item of [100, 2500, 5000, 12345]) {
      const payout = streamWhatnotOrder(item, STREAM_DEFAULT_FEE_RATES).payoutCents
      const back = streamItemPriceFromPayout(payout, STREAM_DEFAULT_FEE_RATES).itemCents
      // Rounding can let two neighbouring prices pay out the same; the one found must pay out exactly this.
      expect(back).not.toBeNull()
      expect(Math.abs(back! - item)).toBeLessThanOrEqual(5)
      expect(streamWhatnotOrder(back!, STREAM_DEFAULT_FEE_RATES).payoutCents).toBe(payout)
    }
  })

  it('takes the recorded cost of a break off its payout', () => {
    const split = streamSplitByBreak(
      [{ breakNumber: 1, netCents: 4653, rates: STREAM_DEFAULT_FEE_RATES, message: 'Earnings for selling a Demo Hobby Box - Break #1 - Dallas Cowboys' }],
      [{ breakNumber: 1, costCents: 10000, productName: 'Demo Hobby Box' }]
    )
    const row = split.rows.find((r) => r.breakNumber === 1)!
    expect(row.costSource).toBe('recorded')
    expect(row.netProfitCents).toBe(4653 - 10000)
    expect(Number.isInteger(row.grossCents) && Number.isInteger(row.feesCents)).toBe(true)
    expect(row.grossCents + row.feesCents).toBe(4653)
  })
})
