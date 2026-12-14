import { describe, expect, it } from 'vitest'
import {
  invBuildCountPlan,
  invCountMappingProblems,
  invCountSheetText,
  invDescribeQty,
  invParseCountSheet,
  invParseSheetMoney,
  invFormatBoxSerial,
  invIdentifierGap,
  invNormalizeUpc,
  invParseSerial,
  invPlanFormTake,
  invProductMatches,
  invProrateCents,
  invReconcileForms,
  invSliceCost,
  invSpreadPercent,
  invValidatePicks,
  invValuation
} from '../../packages/domain/src/inventory'

describe('inventory: exact cents', () => {
  it('prorates a total without losing a cent', () => {
    expect(invProrateCents(1000, 1, 3)).toBe(333)
    expect(invProrateCents(1000, 2, 3)).toBe(667)
    let left = 1000
    let units = 3
    const slices: number[] = []
    while (units > 0) {
      const c = invSliceCost(left, units, 1)
      slices.push(c)
      left -= c
      units -= 1
    }
    expect(slices.reduce((a, b) => a + b, 0)).toBe(1000)
  })

  it('values stock at the high bid, or at cost when unpriced, and leaves $0 stock out', () => {
    const p = { unitType: 'case', boxesPerCase: 12 }
    const v = invValuation(p, { units: 24, costCents: 2400_00, uncostedUnits: 0, highBidCents: 1500_00 })
    expect(v.marketCents).toBe(3000_00)
    expect(v.spreadCents).toBe(600_00)
    expect(invSpreadPercent(v.spreadCents, v.costCents)).toBe('+25.0%')
    const unpriced = invValuation(p, { units: 12, costCents: 900_00, uncostedUnits: 0, highBidCents: null })
    expect(unpriced.spreadCents).toBe(0)
  })
})

describe('inventory: cases and loose boxes', () => {
  it('describes a count in cases and boxes', () => {
    const p = { unitType: 'case', boxesPerCase: 12 }
    expect(invDescribeQty(p, 27, 3)).toBe('2 cases + 3 boxes')
    expect(invDescribeQty(p, 12, 0)).toBe('1 case')
    expect(invDescribeQty({ unitType: 'box' }, 1)).toBe('1 box')
  })

  it('takes whole cases sealed and opens the oldest case for odd boxes', () => {
    const layers = [
      { id: 'old', boxes: 12, loose: 0 },
      { id: 'new', boxes: 12, loose: 0 }
    ]
    const odd = invPlanFormTake(layers, 12, 3)
    expect(odd.takes).toEqual([{ id: 'old', boxes: 3, looseBoxes: 3 }])
    expect(odd.after[0]).toEqual({ id: 'old', boxes: 9, loose: 9 })
    const aCase = invPlanFormTake(odd.after, 12, 12)
    expect(aCase.takes).toEqual([{ id: 'new', boxes: 12, looseBoxes: 0 }])
    expect(invPlanFormTake(layers, 12, 30).short).toBe(6)
  })

  it('opens the oldest sealed case when the shelf says more are loose', () => {
    const after = invReconcileForms(
      [
        { id: 'a', boxes: 12, loose: 0 },
        { id: 'b', boxes: 12, loose: 0 }
      ],
      12,
      12
    )
    expect(after.map((l) => l.loose)).toEqual([12, 0])
  })
})

describe('inventory: identifiers, search and serials', () => {
  it('matches one barcode in every form it is printed', () => {
    expect(invNormalizeUpc('0 12345 67890 5')).toBe(invNormalizeUpc('012345678905'))
    expect(invNormalizeUpc('0012345678905')).toBe(invNormalizeUpc('12345678905'))
    expect(invIdentifierGap({ sku: 'BOX', upc: '' })).toBe('both')
  })

  it('finds a product by any words of its name, SKU or barcode', () => {
    const p = { name: '2026 Demo Baseball Hobby Box', sku: 'DEMO-BB', upc: '012345678905', category: 'Baseball' }
    expect(invProductMatches('hobby 2026', p)).toBe(true)
    expect(invProductMatches('demo-bb', p)).toBe(true)
    expect(invProductMatches('football', p)).toBe(false)
  })

  it('numbers boxes under their case', () => {
    expect(invFormatBoxSerial('10042', 3, 12)).toBe('10042-03')
    expect(invParseSerial('10042 03')).toMatchObject({ kind: 'box', caseSerial: '10042', boxIndex: 3 })
    expect(invParseSerial('hello')).toBeNull()
  })

  it('checks a cost-layer pick adds up', () => {
    const lots = [
      { id: 'a', qtyRemaining: 2, costRemainingCents: 2800_00, receivedAt: '2026-01-01T12:00:00Z', sourceLabel: null, vendor: null },
      { id: 'b', qtyRemaining: 1, costRemainingCents: 1600_00, receivedAt: '2026-02-01T12:00:00Z', sourceLabel: null, vendor: null }
    ]
    expect(invValidatePicks(lots, [{ lotId: 'a', quantity: 2 }, { lotId: 'b', quantity: 1 }], 3)).toBeNull()
    expect(invValidatePicks(lots, [{ lotId: 'a', quantity: 3 }], 3)).toMatch(/only has 2/)
    expect(invValidatePicks(lots, [{ lotId: 'a', quantity: 1 }], 3)).toMatch(/still to place/)
  })
})

describe('count sheets', () => {
  const products = [
    { id: 'p1', name: 'Demo Hobby Case', sku: 'DH-1', upc: '036000291452', unitType: 'case', boxesPerCase: 12 },
    { id: 'p2', name: 'Demo Blaster', sku: 'DB-1', upc: null, unitType: 'box', boxesPerCase: null },
    { id: 'p3', name: 'Demo Blaster', sku: 'DB-2', upc: null, unitType: 'box', boxesPerCase: null }
  ]
  const locations = [
    { id: 'l1', name: 'Front Shelf' },
    { id: 'l2', name: 'Back Room' }
  ]
  const onHand = new Map([
    ['p1', new Map([['l1', 24]])],
    ['p2', new Map([['l2', 3]])]
  ])
  const plan = (text: string, wholeWarehouse = false) => {
    const sheet = invParseCountSheet(text)
    return invBuildCountPlan({ sheet, mapping: sheet.mapping, products, locations, defaultLocationId: 'l1', onHand, wholeWarehouse })
  }

  it('reads a header and guesses each column', () => {
    expect(invParseCountSheet('Product,SKU,UPC,Location,Qty on hand,Cost each\n').mapping).toEqual(['name', 'sku', 'upc', 'location', 'quantity', 'costEach'])
    expect(invCountMappingProblems(['name', 'ignore'])).toContain('Say which column is the quantity on hand.')
  })

  it('counts cases in boxes, and refuses part of a box', () => {
    const p = plan('UPC,Location,Qty\n036000291452,Front Shelf,1.5\n')
    expect(p.rows[0]).toMatchObject({ status: 'change', units: 18, beforeUnits: 24 })
    expect(plan('UPC,Qty\n036000291452,1.55\n').rows[0]!.status).toBe('invalid')
  })

  it('blocks a row that names two products or none, and lists shelves the sheet leaves out', () => {
    const p = plan('Product,Qty\nDemo Blaster,2\nNo Such Thing,1\n', true)
    expect(p.rows.map((r) => r.status)).toEqual(['ambiguous', 'unmatched'])
    expect(p.blocking).toHaveLength(1)
    const ok = plan('SKU,Location,Qty\nDB-1,Back Room,3\n', true)
    expect(ok.rows[0]!.status).toBe('same')
    expect(ok.missing).toEqual([expect.objectContaining({ productId: 'p1', locationId: 'l1', beforeUnits: 24 })])
    expect(ok.warnings).toHaveLength(1)
  })

  it('reads money as cents and writes a sheet that reads back', () => {
    expect(invParseSheetMoney('$1,250.5')).toBe(125050)
    expect(invParseSheetMoney('')).toBeNull()
    expect(Number.isNaN(invParseSheetMoney('ten'))).toBe(true)
    const text = invCountSheetText([{ name: '=Demo', sku: 'DH-1', upc: null, location: 'Front Shelf', units: 18, product: products[0]! }], false)
    expect(text.split('\n')[1]).toBe("'=Demo\tDH-1\t\tFront Shelf\t1.5")
  })
})
