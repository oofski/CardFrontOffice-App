import { describe, expect, it } from 'vitest'
import {
  salesAddBusinessDays,
  salesBalance,
  salesBoardColumn,
  salesBoardTotals,
  salesCardFee,
  salesChargeTotal,
  salesConsignmentOutcomeProblem,
  salesCsvCell,
  salesDefaultRate,
  salesDefaultRefund,
  salesDetectCarrier,
  salesFormatAddress,
  salesIsSettled,
  salesMoneyChip,
  salesMoveRefusal,
  salesOrderDueDate,
  salesOrderProblem,
  salesOverdueChip,
  salesOverdueState,
  salesOwed,
  salesPassesFilters,
  salesPaymentProblem,
  salesPlacesOf,
  salesReconcileLineMoney,
  salesReturnLineChange,
  salesReturnRefusal,
  salesSameAddress,
  salesSellOptions,
  salesShipCoverage,
  salesSplitProblem,
  salesSummariseConsignment,
  type SalesFacts
} from '../../packages/domain/src/sales'

const facts = (over: Partial<SalesFacts> = {}): SalesFacts => ({
  status: 'invoiced',
  paymentTiming: 'delivery',
  paidAt: null,
  paidCents: 0,
  stockUnits: 2,
  drawnUnits: 2,
  dropshipUnits: 0,
  itemsInHandAt: null,
  forceReadyAt: null,
  shippingDoneAt: null,
  places: [{ key: 'here', label: 'Our shelf', kind: 'here', units: 2 }],
  parcels: [],
  shelfLines: [{ lineId: 'l1', quantity: 2 }],
  ...over
})

describe('sales dates', () => {
  it('works weekdays at UTC noon: front is due the next weekday, delivery two business days on', () => {
    // 2026-03-07 is a Saturday.
    expect(salesOrderDueDate('2026-03-07', 'Due on receipt', 'front')).toBe('2026-03-09')
    expect(salesOrderDueDate('2026-03-06', 'Due on receipt', 'delivery')).toBe('2026-03-10')
    expect(salesOrderDueDate('2026-03-06', 'Net 30', null)).toBe('2026-04-05')
    // Across the US daylight-saving change.
    expect(salesAddBusinessDays('2026-03-06', 1)).toBe('2026-03-09')
  })
})

describe('sales money', () => {
  it('keeps the agreed amount and works the rate back from it', () => {
    expect(salesReconcileLineMoney(3, 1000, 2500, 'amount')).toEqual({ rateCents: 833, amountCents: 2500 })
    expect(salesReconcileLineMoney(3, 1000, 2500, 'quantity')).toEqual({ rateCents: 1000, amountCents: 3000 })
  })

  it('adds the card fee only when card is allowed, in whole cents', () => {
    expect(salesCardFee({ totalCents: 10001, allowCard: true, cardFeeBp: 300 })).toBe(300)
    expect(salesChargeTotal({ totalCents: 10000, allowCard: false })).toBe(10000)
    expect(salesChargeTotal({ totalCents: 10000, allowCard: true })).toBe(10300)
  })

  it('refuses nothing and refuses more than is owed, with a cent of slack', () => {
    expect(salesPaymentProblem({ amountCents: 0 }, 1000)).toMatch(/more than nothing/)
    expect(salesPaymentProblem({ amountCents: 1001 }, 1000)).toBeNull()
    expect(salesPaymentProblem({ amountCents: 1002 }, 1000)).toMatch(/more than the order/)
    expect(salesPaymentProblem({ amountCents: 600 }, 1000, 500)).toMatch(/\$5\.00 still owing/)
    expect(salesBalance(1000, [{ amountCents: 999 }]).settled).toBe(true)
    expect(salesBalance(1000, [{ amountCents: 400 }]).partly).toBe(true)
  })

  it('board figures always add up: awaiting + paid = on the board; void counts for nothing', () => {
    const t = salesBoardTotals([
      { totalCents: 1000, paidCents: 400 },
      { totalCents: 2000, paidAt: '2026-01-01', paidCents: 2000 },
      { totalCents: 5000, status: 'void' }
    ])
    expect(t).toEqual({ owedCount: 1, outstandingCents: 600, collectedCents: 2400, onBoardCents: 3000 })
    expect(salesOwed({ totalCents: 1000, paidCents: 999 })).toBe(0)
  })

  it('says Part paid when some money is in', () => {
    expect(salesMoneyChip({ totalCents: 1000, paidCents: 300 }).label).toBe('Part paid')
    expect(salesMoneyChip({ totalCents: 1000, paidCents: 0, paymentTiming: 'front' }).title).toMatch(/up front/)
  })
})

describe('sales lines', () => {
  it('sells a case of a counted-in-boxes product as that many boxes', () => {
    const p = { unitType: 'case', boxesPerCase: 12, salePriceCents: 240000 }
    expect(salesSellOptions(p).map((o) => [o.unit, o.unitsPer])).toEqual([
      ['case', 12],
      ['box', 1]
    ])
    expect(salesDefaultRate(p, 'box')).toBe(20000)
  })

  it('checks an order and its splits in words', () => {
    expect(salesOrderProblem({ customerName: '', invoiceDate: '2026-03-02', lines: [] })).toBe('Say who the order is for.')
    expect(salesOrderProblem({ customerName: 'Demo Breaks', invoiceDate: '2026-03-02', dueDate: '2026-03-01', lines: [] })).toMatch(/before the invoice date/)
    expect(salesOrderProblem({ customerName: 'Demo Breaks', invoiceDate: '2026-03-02', lines: [{ item: 'x', quantity: 0, rateCents: 1 }] })).toMatch(/Line 1 needs a whole-number quantity/)
    expect(salesSplitProblem([{ quantity: 2 }, { quantity: 1 }], 4)).toMatch(/1 of the 4 is not accounted for/)
    expect(salesSplitProblem([{ quantity: 4 }], 4)).toMatch(/just the line/)
  })
})

describe('sales board columns', () => {
  it('moves through invoiced, ready and completed from the facts', () => {
    expect(salesBoardColumn(facts({ status: 'draft' }))).toBe('draft')
    expect(salesBoardColumn(facts())).toBe('ready')
    expect(salesBoardColumn(facts({ paymentTiming: 'front' }))).toBe('invoiced')
    expect(salesBoardColumn(facts({ paymentTiming: 'front', paidCents: 100 }))).toBe('ready')
    expect(salesBoardColumn(facts({ drawnUnits: 1 }))).toBe('invoiced')
    expect(salesBoardColumn(facts({ drawnUnits: 1, itemsInHandAt: '2026-03-02T15:00:00Z' }))).toBe('ready')
    const shipped = { parcels: [{ carrier: 'usps', trackingNumber: '9400100000000000000000', shipsFrom: null, shippedAt: '2026-03-03T15:00:00Z' }] }
    expect(salesBoardColumn(facts(shipped))).toBe('invoiced')
    expect(salesBoardColumn(facts({ ...shipped, paidAt: '2026-03-04T15:00:00Z' }))).toBe('completed')
    expect(salesMoveRefusal(facts({ paymentTiming: 'front' }), 'ready')).toMatch(/pays up front/)
    expect(salesMoveRefusal(facts(), 'draft')).toMatch(/cannot go back to a draft/)
  })

  it('leaves the board four days after it is both paid and gone', () => {
    const f = facts({ paidAt: '2026-03-04T15:00:00Z', parcels: [{ carrier: 'local', trackingNumber: null, shipsFrom: null, shippedAt: '2026-03-03T15:00:00Z' }] })
    expect(salesIsSettled(f, Date.parse('2026-03-07T15:00:00Z'))).toBe(false)
    expect(salesIsSettled(f, Date.parse('2026-03-08T15:00:00Z'))).toBe(true)
  })

  it('counts places: our shelf only once every shelf unit is in a parcel that has gone', () => {
    const places = salesPlacesOf([
      { source: 'stock', quantity: 3, hasProduct: true },
      { source: 'dropship', supplierName: 'Sample Wholesale', quantity: 1 }
    ])
    expect(places.map((p) => p.key)).toEqual(['here', 'drop:sample wholesale'])
    const partial = salesShipCoverage({ places, shelfLines: [{ lineId: 'a', quantity: 3 }], parcels: [{ carrier: 'usps', trackingNumber: '1', shipsFrom: null, lines: [{ lineId: 'a', quantity: 2 }] }] })
    expect(partial.shelfShort).toBe(true)
    expect(partial.placesOut).toBe(0)
    const both = salesShipCoverage({
      places,
      shelfLines: [{ lineId: 'a', quantity: 3 }],
      parcels: [
        { carrier: 'usps', trackingNumber: '1', shipsFrom: null, lines: [{ lineId: 'a', quantity: 3 }] },
        { carrier: 'ups', trackingNumber: '2', shipsFrom: 'drop:sample wholesale' }
      ]
    })
    expect(both.covered).toBe(true)
  })

  it('filters combine with AND', () => {
    const f = { ...facts(), totalCents: 100, readyToPack: true, overdue: false }
    expect(salesPassesFilters(f, new Set(['unpaid', 'readyToPack'] as const))).toBe(true)
    expect(salesPassesFilters(f, new Set(['unpaid', 'overdue'] as const))).toBe(false)
  })
})

describe('sales overdue', () => {
  it('starts the delivery clock when it ships', () => {
    const base = { status: 'invoiced', totalCents: 1000, invoiceDate: '2026-03-02', dueDate: '2026-03-04', paymentTiming: 'delivery' }
    expect(salesOverdueState(base, '2026-03-20').kind).toBe('awaiting-shipment')
    const s = salesOverdueState({ ...base, firstShippedDay: '2026-03-05' }, '2026-03-12')
    expect(s.kind).toBe('overdue')
    expect(salesOverdueChip(s)).toBe('Overdue · 3 days')
    expect(salesOverdueState({ ...base, status: 'draft' }, '2026-04-01').kind).toBe('not-chased')
  })
})

describe('sales returns and consignment', () => {
  it('refunds pro rata and removes a line that came back whole', () => {
    expect(salesDefaultRefund({ quantity: 3, amountCents: 1000 }, 1)).toBe(333)
    expect(salesReturnLineChange({ quantity: 2, amountCents: 1000 }, { quantity: 2, refundCents: 1000, restock: true })).toEqual({ remove: true })
    expect(salesReturnLineChange({ quantity: 2, amountCents: 1000 }, { quantity: 1, refundCents: 200, restock: false })).toEqual({ quantity: 2, amountCents: 800 })
    expect(salesReturnRefusal({ quantity: 1, amountCents: 500, productId: 'p' }, { quantity: 1, refundCents: 500, restock: true }, 0)).toMatch(/Void the order/)
  })

  it('settles consignment in whole units and sums what is owed', () => {
    expect(salesConsignmentOutcomeProblem(3, { sold: 2, returned: 2, unitPriceCents: null })).toMatch(/Only 3 are out/)
    const s = salesSummariseConsignment([
      { status: 'out', quantity: 2, costCents: 200, proceedsCents: null, paidAt: null },
      { status: 'sold', quantity: 1, costCents: 100, proceedsCents: 180, paidAt: null },
      { status: 'sold', quantity: 1, costCents: 100, proceedsCents: null, paidAt: null }
    ])
    expect(s).toMatchObject({ status: 'part', unitsOut: 2, unitsSold: 2, owedCents: 180, soldUnpriced: 1 })
  })
})

describe('sales words and files', () => {
  it('guesses carriers and compares addresses the way people write them', () => {
    expect(salesDetectCarrier('1Z999AA10123456784')).toBe('ups')
    expect(salesDetectCarrier('9400 1000 0000 0000 0000 00')).toBe('usps')
    expect(salesDetectCarrier('123456789012')).toBe('fedex')
    expect(salesSameAddress({ line1: '12 Main St.', city: 'Springfield' }, { line1: '12 main street', city: 'springfield' })).toBe(true)
    expect(salesFormatAddress({ line1: '12 Main St', city: 'Springfield', region: 'IL', postalCode: '62701' }, ', ')).toBe('12 Main St, Springfield, IL 62701')
  })

  it('keeps spreadsheet cells as text', () => {
    expect(salesCsvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(salesCsvCell('a, b')).toBe('"a, b"')
    expect(salesCsvCell(-5)).toBe('-5')
  })
})
