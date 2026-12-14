import { describe, expect, it } from 'vitest'
import {
  SHIP_CLAIM_LEASE_MS,
  SHIP_CLAIM_STALE_MS,
  shipBenchDetail,
  shipBreakProgress,
  shipBreakSummaries,
  shipCanStartStep,
  shipClaimState,
  shipCostSupplyPlan,
  shipDeriveStage,
  shipFileMayUpdate,
  shipHandedOverAt,
  shipHolderOf,
  shipIsBreakReady,
  shipNeedsRepick,
  shipOrderRows,
  shipPackBlockedReason,
  shipPackPhotoRefusal,
  shipParsePages,
  shipParseTrackingFile,
  shipPhotoAddRefusal,
  shipSales,
  shipSendBackReason,
  shipStagePatch,
  shipStepBlockedReason,
  shipSupplyOrderMoveRefusal,
  shipSupplyPlan,
  shipSupplyPurchase,
  shipToCsv,
  shipVipThreshold,
  type ShipBreakStepState,
  type ShipFloor,
  type ShipParsedDataset,
  type ShipWorkClaim
} from '../../packages/domain/src/shipping'
import { slipLines } from '../support/slipPdf'

const T0 = Date.parse('2026-03-14T20:00:00Z')
const at = (ms: number) => new Date(T0 + ms).toISOString()

/** A floor built from parsed slips, the way the API loads one from the database. */
function floorFrom(d: ShipParsedDataset): ShipFloor {
  let n = 0
  const id = (p: string) => `${p}-${++n}`
  const showId = 'show-1'
  const breakIds = new Map(d.breaks.map((b) => [b.breakLabel, id('break')]))
  const customerIds = new Map(d.customers.map((c) => [c.handle, id('cust')]))
  const audits = new Map(d.breakAudit.map((a) => [a.breakLabel, a]))
  return {
    shows: [{ id: showId, importId: 'imp-1', name: null, eventName: 'Demo night', eventDate: '2026-03-14', stream: 1, streamsOnDate: 1, filename: 'slips.pdf', sport: 'nfl', streamSessionId: null, finishedAt: null, finishedBy: null, createdAt: at(0) }],
    breaks: d.breaks.map((b) => ({ id: breakIds.get(b.breakLabel)!, showId, breakLabel: b.breakLabel, breakNumber: b.breakNumber, sport: 'nfl', status: 'pending', sleevedAt: null, sleevedBy: null, sortedAt: null, sortedBy: null, audit: audits.get(b.breakLabel) ?? null })),
    customers: d.customers.map((c) => ({ id: customerIds.get(c.handle)!, showId, handle: c.handle, realName: c.realName, address: c.address, isNew: c.isNew, pages: c.pages })),
    slots: d.slots.map((s) => ({
      id: id('slot'),
      showId,
      breakId: s.breakLabel != null && !s.loose ? (breakIds.get(s.breakLabel) ?? null) : null,
      customerId: customerIds.get(s.handle)!,
      breakLabel: s.breakLabel,
      breakNumber: s.breakNumber,
      looseKind: s.loose,
      teamName: s.teamName,
      orderRef: s.orderRef,
      priceCents: s.priceCents,
      isGiveaway: s.isGiveaway,
      topSleevedAt: null,
      topSleevedBy: null,
      baggedAt: null,
      baggedBy: null,
      pickedAt: null,
      pickedBy: null,
      slipPage: s.slipPage,
      slipPosition: s.slipPosition
    })),
    shipments: d.shipments.map((s, i) => ({
      id: `ship-${i + 1}`,
      showId,
      customerId: customerIds.get(s.handle)!,
      trackingNumber: s.trackingNumber,
      carrier: s.carrier,
      serviceType: s.serviceType,
      weightTenthsOz: s.weightTenthsOz,
      statusCode: 'not_shipped',
      statusSetAt: null,
      statusSetBy: null,
      notes: null,
      packedAt: null,
      packedBy: null,
      onHold: false,
      heldReason: null,
      queueOrder: i,
      specialRequest: null,
      specialRequestAt: null,
      specialRequestBy: null,
      photoOverride: null
    })),
    bags: [],
    claims: [],
    assignments: [],
    photoCounts: {},
    names: {}
  }
}

function demoFloor(): ShipFloor {
  const pages = [
    slipLines({
      handle: 'demo_buyer_one',
      name: 'Alex Sample',
      address: ['100 Example St', 'Springfield, IL 62701 US'],
      tracking: '9400 1000 0000 0000 0002 01',
      ounces: '4',
      items: [
        { text: 'Break #1 Chicago Bears', price: '12.00' },
        { text: 'Break #2 Dallas Cowboys', price: '15.00' },
        { text: 'Giveaway Card', price: '0.00' }
      ]
    }),
    slipLines({
      handle: 'demo_buyer_two',
      name: 'Sam Example',
      address: ['200 Sample Ave', 'Lakeside, WI 53000 US'],
      tracking: '9400 1000 0000 0000 0002 02',
      ounces: '2',
      items: [{ text: 'Break #1 Minnesota Vikings', price: '9.99' }]
    })
  ].map((l) => l.join('\n'))
  return floorFrom(shipParsePages(pages, { sport: 'nfl', eventDate: '2026-03-14' }))
}

const stamp = (on: boolean) => (on ? { at: at(0), by: 'user-1' } : { at: null, by: null })
function state(sleeve: boolean, sort: boolean, bagged: number, total = 4): ShipBreakStepState {
  return { breakId: 'b', breakLabel: '7', sleeve: stamp(sleeve), sort: stamp(sort), baggedTeams: bagged, totalTeams: total }
}

describe('the bench steps', () => {
  it('runs sleeve, sort, bag in order', () => {
    expect(shipCanStartStep('sleeve', state(false, false, 0))).toBe(true)
    expect(shipCanStartStep('sort', state(false, false, 0))).toBe(false)
    expect(shipStepBlockedReason('sort', state(false, false, 0))).toBe('Sleeve and top-load this break first.')
    expect(shipStepBlockedReason('bag', state(true, false, 0))).toBe('Sort this break into trays first.')
    expect(shipCanStartStep('bag', state(true, true, 0))).toBe(true)
  })

  it('counts a break done only when every team is bagged, and weighs bagging as most of the work', () => {
    expect(shipIsBreakReady(state(true, true, 3))).toBe(false)
    expect(shipIsBreakReady(state(true, true, 4))).toBe(true)
    expect(shipBreakProgress(state(true, true, 0))).toBeCloseTo(0.2)
    expect(shipBreakProgress(state(true, true, 2))).toBeCloseTo(0.6)
    expect(shipBreakProgress(state(true, true, 4))).toBe(1)
  })

  it('names the unfinished breaks that keep a package off the pack bench', () => {
    const floor = demoFloor()
    const breakIds = floor.breaks.map((b) => b.id)
    expect(shipPackBlockedReason(floor, breakIds)).toMatch(/^These breaks are not finished on the bench yet: #1 \(Sleeve & top-load\), #2/)
    // A loose giveaway is never held up by a break.
    expect(shipPackBlockedReason(floor, [null])).toBeNull()
    const bench = shipBenchDetail(floor, breakIds[0]!)!
    expect(bench.rows.filter((r) => r.handle)).toHaveLength(2)
    expect(bench.rows).toHaveLength(32)
  })
})

describe('packages', () => {
  it('derives the stage from the carrier status and the packed stamp', () => {
    expect(shipDeriveStage({ statusCode: 'not_shipped', packedAt: null })).toBe('to_pick')
    expect(shipDeriveStage({ statusCode: 'not_shipped', packedAt: at(0) })).toBe('put_together')
    expect(shipDeriveStage({ statusCode: 'label_created', packedAt: null })).toBe('put_together')
    expect(shipDeriveStage({ statusCode: 'out_for_delivery', packedAt: at(0) })).toBe('sent')
    expect(shipDeriveStage({ statusCode: 'delivered', packedAt: at(0) })).toBe('all_good')
    expect(shipDeriveStage({ statusCode: 'returned', packedAt: at(0) })).toBe('returned')
  })

  it('keeps the first packer’s credit and un-packs on the way back', () => {
    const packed = shipStagePatch({ statusCode: 'not_shipped', packedAt: null, packedBy: null, statusSetAt: null, statusSetBy: null }, 'put_together', at(1), 'packer-a')
    expect(packed).toMatchObject({ packedAt: at(1), packedBy: 'packer-a', statusCode: 'not_shipped' })
    const sent = shipStagePatch({ ...packed }, 'sent', at(2), 'lead-b')
    expect(sent).toMatchObject({ packedAt: at(1), packedBy: 'packer-a', statusCode: 'in_transit', statusSetBy: 'lead-b' })
    expect(shipStagePatch({ ...sent }, 'to_pick', at(3), 'lead-b')).toMatchObject({ packedAt: null, packedBy: null, statusCode: 'not_shipped' })
  })

  it('totals each buyer’s cards and money in cents, in slip order', () => {
    const rows = shipOrderRows(demoFloor())
    expect(rows.map((o) => [o.customer.handle, o.cardCount, o.valueCents, o.giveawayCount, o.breakCount])).toEqual([
      ['demo_buyer_one', 3, 2700, 1, 2],
      ['demo_buyer_two', 1, 999, 0, 1]
    ])
  })

  it('sums sales in whole cents and rounds averages half up', () => {
    const sales = shipSales(demoFloor())
    expect(sales).toMatchObject({ revenueCents: 3699, cardCount: 4, paidCardCount: 3, giveawayCount: 1, customerCount: 2, breakCount: 2 })
    expect(sales.avgOrderCents).toBe(1850)
    expect(sales.avgCardCents).toBe(1233)
    expect(shipVipThreshold([500, 100, 900, 300, 700])).toBe(900)
    const summaries = shipBreakSummaries(demoFloor())
    expect(summaries.map((b) => [b.breakLabel, b.cards, b.valueCents, b.totalTeams])).toEqual([
      ['1', 2, 2199, 32],
      ['2', 1, 1500, 32]
    ])
  })
})

describe('bench claims', () => {
  const claim = (over: Partial<ShipWorkClaim>): ShipWorkClaim => ({
    id: 'c1',
    shipmentId: 'ship-1',
    role: 'pick',
    stationId: 'bench-a',
    operatorId: 'user-a',
    claimedAt: at(0),
    heartbeatAt: at(0),
    finishedAt: null,
    releasedAt: null,
    supersedes: null,
    note: null,
    ...over
  })

  it('goes stale after 90 seconds and lapses after ten minutes', () => {
    const c = claim({})
    expect(shipClaimState(c, new Set(), T0 + SHIP_CLAIM_STALE_MS - 1)).toBe('live')
    expect(shipClaimState(c, new Set(), T0 + SHIP_CLAIM_STALE_MS + 1)).toBe('stale')
    expect(shipClaimState(c, new Set(), T0 + SHIP_CLAIM_LEASE_MS + 1)).toBe('expired')
    expect(shipClaimState(c, new Set(['c1']), T0)).toBe('dead')
  })

  it('gives a package to the earliest live claim when two benches grab it at once', () => {
    const a = claim({ id: 'a', stationId: 'bench-a', claimedAt: at(10) })
    const b = claim({ id: 'b', stationId: 'bench-b', claimedAt: at(5) })
    expect(shipHolderOf([a, b], 'pick', T0 + 20)?.id).toBe('b')
    // A lapsed claim can be taken over; the new claim names the one it replaces.
    const lapsed = claim({ id: 'old', heartbeatAt: at(0) })
    const taker = claim({ id: 'new', stationId: 'bench-b', claimedAt: at(SHIP_CLAIM_LEASE_MS + 5), heartbeatAt: at(SHIP_CLAIM_LEASE_MS + 5), supersedes: 'old' })
    expect(shipHolderOf([lapsed, taker], 'pick', T0 + SHIP_CLAIM_LEASE_MS + 10)?.id).toBe('new')
  })

  it('hands a package over when picked, and a send-back cancels the hand-off until it is picked again', () => {
    const picked = claim({ id: 'p1', finishedAt: at(100) })
    expect(shipHandedOverAt([picked])).toBe(at(100))
    const back = claim({ id: 'k1', role: 'pack', stationId: 'bench-b', claimedAt: at(150), releasedAt: at(200), note: 'sent back: Wrong card' })
    expect(shipHandedOverAt([picked, back])).toBeNull()
    expect(shipSendBackReason([picked, back])).toBe('Wrong card')
    expect(shipNeedsRepick([picked, back])).toBe(true)
    const again = claim({ id: 'p2', claimedAt: at(250), finishedAt: at(300) })
    expect(shipHandedOverAt([picked, back, again])).toBe(at(300))
    expect(shipNeedsRepick([picked, back, again])).toBe(false)
  })
})

describe('pack photos', () => {
  it('allows one products photo and up to twenty box photos', () => {
    expect(shipPhotoAddRefusal('products', { products: 0, box: 0 })).toBeNull()
    expect(shipPhotoAddRefusal('products', { products: 1, box: 0 })).toMatch(/already a products photo/)
    expect(shipPhotoAddRefusal('box', { products: 1, box: 19 })).toBeNull()
    expect(shipPhotoAddRefusal('box', { products: 1, box: 20 })).toMatch(/at most 20/)
  })

  it('asks for both photos when the workspace wants them, unless a reason is given', () => {
    expect(shipPackPhotoRefusal(false, { products: 0, box: 0 }, null)).toBeNull()
    expect(shipPackPhotoRefusal(true, { products: 0, box: 0 }, null)).toBe('This package still needs a products photo and a box photo. Take it, or say why it is being packed without one.')
    expect(shipPackPhotoRefusal(true, { products: 1, box: 0 }, '  ')).toMatch(/a box photo/)
    expect(shipPackPhotoRefusal(true, { products: 0, box: 0 }, 'Camera battery flat')).toBeNull()
    expect(shipPackPhotoRefusal(true, { products: 1, box: 2 }, null)).toBeNull()
  })
})

describe('tracking files and CSV', () => {
  it('reads tracking lines and the carrier’s words into statuses', () => {
    const rows = shipParseTrackingFile(['Tracking,Status', '9400 1000 0000 0000 0003 01,Delivered', '9400100000000000000302\tOut for Delivery', 'not a number,Delivered', '9400100000000000000303,???'].join('\r\n'))
    expect(rows).toEqual([
      { trackingNumber: '9400100000000000000301', code: 'delivered' },
      { trackingNumber: '9400100000000000000302', code: 'out_for_delivery' }
    ])
  })

  it('never lets a file undo a status a person set, but lets it move one forward', () => {
    expect(shipFileMayUpdate({ statusCode: 'delivered', statusSource: 'manual' }, 'in_transit')).toBe(false)
    expect(shipFileMayUpdate({ statusCode: 'in_transit', statusSource: 'manual' }, 'delivered')).toBe(true)
    expect(shipFileMayUpdate({ statusCode: 'label_created', statusSource: 'manual' }, 'in_transit')).toBe(true)
    expect(shipFileMayUpdate({ statusCode: 'delivered', statusSource: 'file' }, 'exception')).toBe(true)
  })

  it('quotes cells that need it', () => {
    expect(shipToCsv(['A', 'B'], [['plain', 'has, comma'], ['say "hi"', true]])).toBe('A,B\r\nplain,"has, comma"\r\n"say ""hi""",Yes\r\n')
  })
})

describe('supplies', () => {
  it('plans labels, sleeves, bags and mailers from the floor, rounding up', () => {
    const plan = shipSupplyPlan({
      breaks: [{ slateSize: 32 }, { slateSize: 30 }],
      orders: [
        { cardCount: 3, giveawayCount: 1 },
        { cardCount: 1, giveawayCount: 1 },
        { cardCount: 0, giveawayCount: 0 }
      ]
    })
    const q = Object.fromEntries(plan.lines.map((l) => [l.role, l.quantity]))
    expect(plan.packs).toBe(62)
    expect(q).toEqual({ break_label_2x1: 62, top_sleeve: 59, toploader: 31, team_bag: 67, shipping_label_4x6: 3, bubble_mailer: 4 })
  })

  it('prices the plan against linked supplies and shows what is short', () => {
    const plan = shipSupplyPlan({ breaks: [{ slateSize: 30 }], orders: [{ cardCount: 2, giveawayCount: 0 }] })
    const costed = shipCostSupplyPlan(plan, (role) => (role === 'team_bag' ? { id: 's1', name: 'Team bags', quantity: 20, unitCostCents: 3 } : null))
    const bags = costed.lines.find((l) => l.role === 'team_bag')!
    expect(bags).toMatchObject({ quantity: 35, lineCostCents: 105, shortBy: 15 })
    expect(costed.totalCostCents).toBe(105)
    expect(costed.shortRoles).toEqual(['team_bag'])
    expect(costed.unmappedRoles).toHaveLength(5)
  })

  it('works out a purchase per item in whole cents, and only moves supply orders forward', () => {
    expect(shipSupplyPurchase(2, 50, 2400)).toEqual({ items: 100, unitCostCents: 24 })
    expect(shipSupplyPurchase(3, 1, 1000)).toEqual({ items: 3, unitCostCents: 333 })
    expect(shipSupplyOrderMoveRefusal('ordered', 'in_transit')).toBeNull()
    expect(shipSupplyOrderMoveRefusal('in_transit', 'ordered')).not.toBeNull()
    expect(shipSupplyOrderMoveRefusal('delivered', 'cancelled')).not.toBeNull()
  })
})
