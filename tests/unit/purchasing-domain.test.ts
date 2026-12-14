import { describe, expect, it } from 'vitest'
import {
  poAdjustmentShareCents,
  poAgeTone,
  poBusinessDaysBetween,
  poCanTransition,
  poClassifyPaidEvent,
  poColumnOf,
  poDetectCarrier,
  poDisplayNumber,
  poFold,
  poIsSettled,
  poLabelPages,
  poLineTotalCents,
  poOrderKindOf,
  poOwedCents,
  poPaidBetweenRange,
  poPaidBetweenSummary,
  poParseFreightInput,
  poReceiptCostCents,
  poReceiptLooseUnits,
  poReceiveAllQuestion,
  poReceiveProgress,
  poRecordButtonLabel,
  poRestatePaid,
  poSplitLabel,
  poSplitUnits,
  poTotalCents,
  poTrackingUrl,
  poUnpaidAging,
  poWrapLabelName,
  type PoPaidEntry
} from '../../packages/domain/src/purchasing'

const caseOf12 = { unitType: 'case', boxesPerCase: 12 }
const single = { unitType: 'single' }

describe('purchasing: stages and columns', () => {
  it('moves only along the allowed transitions', () => {
    expect(poCanTransition('ordered', 'received')).toBe(true)
    expect(poCanTransition('cancelled', 'paid')).toBe(false)
    expect(poCanTransition('cancelled', 'ordered')).toBe(true)
    expect(poCanTransition('paid', 'paid')).toBe(false)
  })

  it('reads the column off the paid and received dates', () => {
    expect(poColumnOf({ status: 'ordered' })).toBe('ordered')
    expect(poColumnOf({ status: 'received', receivedAt: '2026-03-02T15:00:00Z' })).toBe('received')
    expect(poColumnOf({ status: 'received', receivedAt: '2026-03-02T15:00:00Z', paidAt: '2026-03-03T15:00:00Z' })).toBe('completed')
    expect(poColumnOf({ status: 'ordered', paidAt: '2026-03-03T15:00:00Z' })).toBe('paid')
    expect(poColumnOf({ status: 'cancelled' })).toBe('completed')
  })

  it('treats a cent left over as settled', () => {
    expect(poOwedCents({ status: 'ordered', totalCents: 10_000, amountPaidCents: 9_999 })).toBe(0)
    expect(poOwedCents({ status: 'ordered', totalCents: 10_000, amountPaidCents: 4_000 })).toBe(6_000)
    expect(poOwedCents({ status: 'cancelled', totalCents: 10_000 })).toBe(0)
  })

  it('files a finished order away after three days', () => {
    const done = { status: 'received', paidAt: '2026-03-01T12:00:00Z', receivedAt: '2026-03-02T12:00:00Z' }
    expect(poIsSettled(done, Date.parse('2026-03-04T12:00:00Z'))).toBe(false)
    expect(poIsSettled(done, Date.parse('2026-03-05T12:00:00Z'))).toBe(true)
  })

  it('calls an order with nothing coming here a drop', () => {
    expect(poOrderKindOf(0, 4, false)).toBe('drop')
    expect(poOrderKindOf(4, 4, false)).toBe('mixed')
    expect(poOrderKindOf(4, 0, false)).toBe('stock')
    expect(poDisplayNumber('PO-1004', 'drop')).toBe('Drop-1004')
    expect(poDisplayNumber('PO-1004', 'mixed')).toBe('PO-1004')
  })
})

describe('purchasing: money in cents', () => {
  it('prices a line by the case, with boxes as their share of a case', () => {
    // 2 cases and 3 boxes at $1,200.00 a 12-box case.
    expect(poLineTotalCents(27, 120_000, 12)).toBe(270_000)
    expect(poLineTotalCents(5, 333, 1)).toBe(1_665)
  })

  it('costs receipts so the slices always add to the line total', () => {
    const total = 100_000
    const a = poReceiptCostCents(total, 3, 0, 1)
    const b = poReceiptCostCents(total, 3, 1, 1)
    const c = poReceiptCostCents(total, 3, 2, 1)
    expect(a + b + c).toBe(total)
    expect([a, b, c]).toEqual([33_333, 33_334, 33_333])
  })

  it('spreads a case adjustment over the cases it covers, exactly', () => {
    const parts = [0, 1, 2].map((i) => poAdjustmentShareCents(-1_000, 3, i, 1))
    expect(parts.reduce((n, c) => n + c, 0)).toBe(-1_000)
  })

  it('adds goods, shipping and adjustments into the total, and says how', () => {
    expect(poTotalCents([10_000, 2_500], 1_500, [-500])).toBe(13_500)
    expect(poSplitLabel({ totalCents: 13_500, shippingCostCents: 1_500, adjustmentsCents: -500 })).toBe('$125.00 product + $15.00 shipping − $5.00 adjustment')
    expect(poSplitLabel({ totalCents: 13_500 })).toBeNull()
  })

  it('reads freight typed in a box', () => {
    expect(poParseFreightInput('')).toEqual({ ok: true, value: null })
    expect(poParseFreightInput('$12.50')).toEqual({ ok: true, value: 1_250 })
    expect(poParseFreightInput('-3').ok).toBe(false)
  })

  it('takes the paid mark off when the total rises past what was paid, and puts it back when it falls', () => {
    const up = poRestatePaid({ status: 'paid', paid: true, wasCents: 10_000, nowCents: 12_000, paidCents: 10_000 })
    expect(up.action).toBe('unmark')
    if (up.action !== 'unmark') throw new Error('expected unmark')
    expect(up.backToOrdered).toBe(true)
    const down = poRestatePaid({
      status: 'ordered',
      paid: false,
      wasCents: 12_000,
      nowCents: 10_000,
      paidCents: 10_000,
      lastMarkEvent: { kind: 'unpaid', detail: up.detail, fromStage: 'paid', toStage: 'ordered' }
    })
    expect(down).toMatchObject({ action: 'remark', backToPaid: true })
    // A mark somebody took off by hand is not put back by a total change.
    expect(
      poRestatePaid({ status: 'ordered', paid: false, wasCents: 12_000, nowCents: 10_000, paidCents: 10_000, lastMarkEvent: { kind: 'unpaid', detail: 'Payment un-marked', fromStage: null, toStage: null } }).action
    ).toBe('none')
  })
})

describe('purchasing: receiving', () => {
  it('pins a part delivery between 1 and 99 percent', () => {
    expect(poReceiveProgress(1000, 1).percent).toBe(1)
    expect(poReceiveProgress(1000, 999).percent).toBe(99)
    expect(poReceiveProgress(4, 4).state).toBe('complete')
    expect(poReceiveProgress(4, 0).state).toBe('none')
  })

  it('splits units into cases and loose boxes', () => {
    expect(poSplitUnits(caseOf12, 27)).toEqual({ cases: 2, boxes: 3 })
    expect(poSplitUnits(single, 5)).toEqual({ cases: 5, boxes: 0 })
  })

  it('sends sealed cases first and loose boxes last on a line that says which is which', () => {
    // 2 sealed cases + 6 loose boxes (30 units).
    const base = { product: caseOf12, lineQuantity: 30, lineLoose: 6 }
    expect(poReceiptLooseUnits({ ...base, receivedBefore: 0, receiving: 12 })).toBe(0)
    expect(poReceiptLooseUnits({ ...base, receivedBefore: 12, receiving: 18 })).toBe(6)
    expect(poReceiptLooseUnits({ ...base, receivedBefore: 0, receiving: 30 })).toBe(6)
    expect(poReceiptLooseUnits({ ...base, lineLoose: null, receivedBefore: 0, receiving: 30 })).toBeNull()
  })

  it('words the receive buttons', () => {
    expect(poRecordButtonLabel({ units: 2, boxes: 0, whole: false })).toBe('Record 2 units')
    expect(poRecordButtonLabel({ units: 1, boxes: 3, whole: false })).toBe('Record 1 unit + 3 loose boxes')
    expect(poRecordButtonLabel({ units: 4, boxes: 0, whole: true })).toBe('Record all of it')
    expect(poRecordButtonLabel({ units: 0, boxes: 0, whole: false })).toBe('Record delivery')
    expect(poReceiveAllQuestion({ poNumber: 'PO-1001', units: 15, destination: 'Main' })).toBe('Receive all 15 units of PO-1001 into Main?')
  })
})

describe('purchasing: aging and waiting on', () => {
  it('counts weekdays only', () => {
    // Friday to the next Monday is one business day.
    expect(poBusinessDaysBetween('2026-03-06', '2026-03-09')).toBe(1)
    expect(poBusinessDaysBetween('2026-03-02', '2026-03-09')).toBe(5)
    expect(poAgeTone(1)).toBe('fresh')
    expect(poAgeTone(3)).toBe('due')
    expect(poAgeTone(4)).toBe('late')
  })

  it('ages received, unpaid orders from the day they were received in the workspace zone', () => {
    const aging = poUnpaidAging(
      [
        { poNumber: 'PO-1001', status: 'received', totalCents: 5_000, receivedAt: '2026-03-02T15:00:00Z' },
        { poNumber: 'PO-1002', status: 'ordered', totalCents: 7_000 },
        { poNumber: 'PO-1003', status: 'received', totalCents: 9_000, paidAt: '2026-03-03T15:00:00Z', receivedAt: '2026-03-02T15:00:00Z' }
      ],
      '2026-03-09',
      'America/Chicago'
    )
    const late = aging.bands.find((b) => b.tone === 'late')!
    expect(late.poNumbers).toEqual(['PO-1001'])
    expect(late.owedCents).toBe(5_000)
    expect(aging.bands.find((b) => b.tone === 'incoming')!.poNumbers).toEqual(['PO-1002'])
    expect(aging.count).toBe(2)
  })

  it('says what an open order waits on, and keeps money out when the viewer may not see it', () => {
    const facts = { status: 'ordered' as const, supplier: 'Sample Wholesale', totalCents: 20_000, paidCents: 5_000, receivableUnits: 4, receivedUnits: 1, dropUnits: 0, lineCount: 2 }
    const fold = poFold(facts)
    expect(fold.lead).toBe('Waiting on')
    expect(fold.reasons.map((r) => r.label)).toEqual(['Goods · 1 of 4 in', 'We owe $150.00'])
    const hidden = poFold({ ...facts, totalCents: null, paidCents: null })
    expect(hidden.reasons.map((r) => r.label)).toEqual(['Goods · 1 of 4 in'])
    expect(poFold({ ...facts, receivableUnits: 0, dropUnits: 2, destination: 'Demo Breaks' }).reasons[0]!.label).toBe('Supplier to ship it')
    expect(poFold({ ...facts, status: 'cancelled' }).lead).toBe('Done')
  })
})

describe('purchasing: freight, paid between, labels', () => {
  it('recognises tracking numbers by shape', () => {
    expect(poDetectCarrier('1Z999AA10123456784')).toBe('ups')
    expect(poDetectCarrier('9400111899223197428490')).toBe('usps')
    expect(poDetectCarrier('123456789012')).toBe('fedex')
    expect(poTrackingUrl(null, '1Z999AA10123456784')).toContain('ups.com')
    expect(poTrackingUrl('local', 'whatever')).toBeNull()
  })

  it('keeps the report range to real days, in order, within a year', () => {
    expect(poPaidBetweenRange('2026-03-09', '2026-03-01')).toEqual({ from: '2026-03-01', to: '2026-03-09' })
    expect(poPaidBetweenRange('2026-02-30', '2026-03-01')).toBeNull()
    expect(poPaidBetweenRange('2024-01-01', '2026-03-01')).toBeNull()
  })

  it('classifies history lines and sums only money that went out', () => {
    expect(poClassifyPaidEvent({ kind: 'stage', fromStage: 'ordered', toStage: 'paid' })?.kind).toBe('moved')
    expect(poClassifyPaidEvent({ kind: 'stage', fromStage: 'ordered', toStage: 'received' })).toBeNull()
    expect(poClassifyPaidEvent({ kind: 'payment', detail: 'Paid $50.00', amountCents: 5_000 })).toEqual({ kind: 'payment', what: 'Paid $50.00', amountCents: 5_000 })
    const base: Omit<PoPaidEntry, 'id' | 'kind' | 'amountCents' | 'poId'> = {
      poNumber: 'PO-1001',
      supplier: null,
      at: '2026-03-02T15:00:00Z',
      day: '2026-03-02',
      what: '',
      actorName: null,
      totalCents: 5_000,
      paidSoFarCents: 5_000,
      paidNow: true,
      status: 'paid'
    }
    const s = poPaidBetweenSummary([
      { ...base, id: '1', poId: 'a', kind: 'payment', amountCents: 5_000 },
      { ...base, id: '2', poId: 'a', kind: 'marked', amountCents: null },
      { ...base, id: '3', poId: 'b', kind: 'removed', amountCents: 2_000, paidNow: false }
    ])
    expect(s).toEqual({ orders: 2, paidOn: 1, stillPaid: 1, takenBack: 1, moneyCents: 5_000 })
  })

  it('wraps long names onto two lines and puts a summary sticker ahead of each order', () => {
    const long = poWrapLabelName('Sample Brand Premier Hobby Box Collection Series Two Factory Sealed Case Edition Extra Words')
    expect(long.lines).toHaveLength(2)
    const pages = poLabelPages([
      { poNumber: 'PO-1001', supplier: 'Sample Wholesale', orderedDay: '2026-03-02', units: [{ productId: 'p', productName: 'Demo Hobby Case', sku: 'DHC-1', serial: 'C-0001' }] },
      { poNumber: 'PO-1002', supplier: null, orderedDay: null, units: [] }
    ])
    expect(pages.map((p) => p.kind)).toEqual(['po-header', 'case'])
    expect(pages[0]).toMatchObject({ poNumber: 'PO-1001', dateText: 'Mar 2, 2026', cases: 1 })
  })
})

describe('purchasing: case adjustments on the shelf', () => {
  it('puts an adjustment on the last units of a line and keeps every slice adding up', async () => {
    const { poRangeCostCents, poLineBasisCents, poLineCostRefusal } = await import('../../packages/domain/src/purchasing')
    // 3 single units at $100.00 each, $30.00 off the last one.
    const b = { lineTotalCents: 30_000, lineUnits: 3, adjustments: [{ amountCents: -3_000, units: 1 }] }
    expect(poRangeCostCents(b, 0, 1)).toBe(10_000)
    expect(poRangeCostCents(b, 2, 1)).toBe(7_000)
    expect(poRangeCostCents(b, 0, 2) + poRangeCostCents(b, 2, 1)).toBe(poLineBasisCents(b))
    expect(poLineCostRefusal(b, 1, 'Demo Box')).toBeNull()
    expect(poLineCostRefusal({ ...b, adjustments: [{ amountCents: -20_000, units: 1 }] }, 1, 'Demo Box')).toContain('more off a case')
  })
})
