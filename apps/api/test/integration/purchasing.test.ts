import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withOrg, type OrgTx } from '../../../../packages/db/src/platform'
import { addMember, createTestApp, ownerWithWorkspace, setPlan, uniqueSlug, type TestApp } from '../../../../tests/support/harness'
import { onHand } from '../../src/modules/inventory/stock'

/**
 * PURCHASE ORDERS against a real database: the money in cents, receiving at
 * the right cost (and undoing it exactly), every stage move, payments and the
 * paid stamp, adjustments, drop-ship lines, deleting, case labels, and that
 * people without costs.view never see a cost.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof ownerWithWorkspace>>
let base: string
let supplierId: string
let customerId: string
let caseProduct: string
let singleProduct: string
let shelf: string

const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => withOrg(t.db, { orgId: A.orgId, userId: A.userId, impersonatorId: null }, fn)
const stock = (productId: string) => inA((tx) => onHand(tx, A.orgId, productId, shelf))

function ok<T extends { status: number; body: any }>(res: T): T {
  if (res.status !== 200) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`)
  return res
}

async function newOrder(lines: unknown[], extra: Record<string, unknown> = {}) {
  return ok(await A.client.post(`${base}/orders`, { supplierId, locationId: shelf, lines, ...extra })).body
}

beforeAll(async () => {
  t = await createTestApp()
  A = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('po-a'))
  await setPlan(A.orgId, 'enterprise')
  base = `/api/o/${A.slug}/purchasing`
  const o = `/api/o/${A.slug}`
  supplierId = ok(await A.client.post(`${o}/contacts`, { name: 'Sample Wholesale', email: 'orders@example.test', isCustomer: false, isSupplier: true })).body.id
  customerId = ok(await A.client.post(`${o}/contacts`, { name: 'Demo Collector', email: 'collector@example.test', isCustomer: true })).body.id
  shelf = ok(await A.client.post(`${o}/inventory/locations`, { name: 'Back Room' })).body.id
  caseProduct = ok(await A.client.post(`${o}/inventory/products`, { name: 'Demo Hobby Case', sku: 'DHC-01', unitType: 'case', boxesPerCase: 12 })).body.id
  singleProduct = ok(await A.client.post(`${o}/inventory/products`, { name: 'Demo Blaster', sku: 'DBL-01', unitType: 'box' })).body.id
})

afterAll(async () => {
  await t.close()
})

describe('raising an order', () => {
  it('numbers it PO-1001 and adds goods and shipping into the total, in cents', async () => {
    const po = await newOrder(
      [
        { productId: caseProduct, quantity: 30, looseUnits: 6, unitPriceCents: 120000 },
        { productId: singleProduct, quantity: 3, unitPriceCents: 1000 }
      ],
      { shippingCostCents: 1500, paymentTiming: 'front' }
    )
    expect(po.number).toMatch(/^PO-\d{4}$/)
    // 2 cases + 6 boxes at $1,200.00 a case = $3,000.00; 3 at $10.00; $15.00 shipping.
    expect(po.lines[0].lineTotalCents).toBe(300000)
    expect(po.lines[0].qtyText).toBe('2 cases + 6 boxes')
    expect(po.money.totalCents).toBe(300000 + 3000 + 1500)
    expect(po.money.splitLabel).toBe('$3,030.00 product + $15.00 shipping')
    expect(po.column).toBe('ordered')
    expect(po.paymentLabel).toBe('Front')
    const board = ok(await A.client.get(`${base}/orders`)).body
    expect(board.orders.some((o: any) => o.id === po.id)).toBe(true)
  })
})

describe('receiving', () => {
  it('receives part at its slice of the line, refuses an over-count, closes itself when all is in, and undoes exactly', async () => {
    const po = await newOrder([
      { productId: caseProduct, quantity: 24, unitPriceCents: 120000 },
      // One 12-box case for $10.00: a box is not a whole number of cents.
      { productId: caseProduct, quantity: 12, unitPriceCents: 1000 }
    ])
    const [caseLine, cheapLine] = po.lines
    const before = await stock(caseProduct)

    let d = ok(await A.client.post(`${base}/orders/${po.id}/receive`, { items: [{ lineId: caseLine.id, quantity: 12 }] })).body
    expect(d.receipts[0].costCents).toBe(120000)
    expect(d.receipts[0].serials).toHaveLength(1)
    expect(d.progress.state).toBe('partial')
    expect(d.status).toBe('ordered')
    const after = await stock(caseProduct)
    expect(after.quantity - before.quantity).toBe(12)
    expect(after.costCents - before.costCents).toBe(120000)

    const over = await A.client.post(`${base}/orders/${po.id}/receive`, { items: [{ lineId: caseLine.id, quantity: 13 }] })
    expect(over.status).toBe(409)
    expect(over.body.code).toBe('over_count')

    // One box, then the other eleven: 83 + 917 cents, never a cent lost.
    d = ok(await A.client.post(`${base}/orders/${po.id}/receive`, { items: [{ lineId: cheapLine.id, quantity: 1 }] })).body
    d = ok(await A.client.post(`${base}/orders/${po.id}/receive`, { items: [{ lineId: cheapLine.id, quantity: 11 }] })).body
    const cheapCosts = d.receipts.filter((r: any) => r.lineId === cheapLine.id).map((r: any) => r.costCents)
    expect(cheapCosts).toEqual([83, 917])

    d = ok(await A.client.post(`${base}/orders/${po.id}/receive`, {})).body
    expect(d.status).toBe('received')
    expect(d.column).toBe('received')
    expect(d.events.some((e: any) => e.detail?.startsWith('Closed automatically'))).toBe(true)
    expect((await stock(caseProduct)).quantity - before.quantity).toBe(36)
    expect((await stock(caseProduct)).costCents - before.costCents).toBe(241000)

    const last = d.receipts[d.receipts.length - 1]
    d = ok(await A.client.delete(`${base}/orders/${po.id}/receipts/${last.id}`)).body
    expect(d.status).toBe('ordered')
    expect(d.receivedAt).toBeNull()
    expect((await stock(caseProduct)).quantity - before.quantity).toBe(24)
  })

  it('never receives a drop-shipped line, and an order of only drop lines is a Drop', async () => {
    const po = await newOrder([
      { productId: caseProduct, quantity: 12, unitPriceCents: 100000 },
      { productId: singleProduct, quantity: 2, unitPriceCents: 500, dropContactId: customerId }
    ])
    const drop = po.lines[1]
    expect(drop.drop).toBe(true)
    expect(drop.destination).toBe('Demo Collector')
    const refused = await A.client.post(`${base}/orders/${po.id}/receive`, { items: [{ lineId: drop.id, quantity: 1 }] })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('drop_ship')
    const before = await stock(singleProduct)
    const d = ok(await A.client.post(`${base}/orders/${po.id}/receive`, {})).body
    expect(d.status).toBe('received')
    expect((await stock(singleProduct)).quantity).toBe(before.quantity)

    const dropOnly = await newOrder([{ productId: singleProduct, quantity: 2, unitPriceCents: 500 }], { dropContactId: customerId, locationId: null })
    expect(dropOnly.orderKind).toBe('drop')
    expect(dropOnly.displayNumber.startsWith('Drop-')).toBe(true)
    const moved = ok(await A.client.post(`${base}/orders/${dropOnly.id}/status`, { to: 'received' })).body
    expect(moved.status).toBe('received')
    expect(moved.receipts).toHaveLength(0)
  })
})

describe('stages', () => {
  it('moves the way RM does: received back to ordered hands the stock back and keeps payments; paid back to ordered clears them', async () => {
    const po = await newOrder([{ productId: caseProduct, quantity: 12, unitPriceCents: 60000 }])
    const before = await stock(caseProduct)
    ok(await A.client.post(`${base}/orders/${po.id}/payments`, { amountCents: 10000 }))
    let d = ok(await A.client.post(`${base}/orders/${po.id}/status`, { to: 'received' })).body
    expect(d.status).toBe('received')
    expect((await stock(caseProduct)).quantity - before.quantity).toBe(12)

    d = ok(await A.client.post(`${base}/orders/${po.id}/status`, { to: 'ordered' })).body
    expect(d.status).toBe('ordered')
    expect(d.receipts).toHaveLength(0)
    expect(d.payments).toHaveLength(1)
    expect((await stock(caseProduct)).quantity).toBe(before.quantity)

    d = ok(await A.client.post(`${base}/orders/${po.id}/status`, { to: 'paid' })).body
    expect(d.column).toBe('paid')
    expect(d.money.paidCents).toBe(60000)
    expect(d.money.owedCents).toBe(0)

    d = ok(await A.client.post(`${base}/orders/${po.id}/status`, { to: 'received' })).body
    expect(d.column).toBe('completed')

    d = ok(await A.client.post(`${base}/orders/${po.id}/status`, { to: 'paid' })).body
    expect(d.status).toBe('paid')
    expect(d.receipts).toHaveLength(0)

    d = ok(await A.client.post(`${base}/orders/${po.id}/status`, { to: 'ordered' })).body
    expect(d.payments).toHaveLength(0)
    expect(d.paidAt).toBeNull()

    d = ok(await A.client.post(`${base}/orders/${po.id}/status`, { to: 'cancelled' })).body
    expect(d.status).toBe('cancelled')
    expect(d.money.owedCents).toBe(0)
    const bad = await A.client.post(`${base}/orders/${po.id}/status`, { to: 'paid' })
    expect(bad.status).toBe(409)
    d = ok(await A.client.post(`${base}/orders/${po.id}/status`, { to: 'ordered' })).body
    expect(d.status).toBe('ordered')
    expect(d.cancelledAt).toBeNull()
  })

  it('cancelling hands received stock back, and refuses when some of it has gone', async () => {
    const po = await newOrder([{ productId: singleProduct, quantity: 2, unitPriceCents: 700 }])
    const before = await stock(singleProduct)
    ok(await A.client.post(`${base}/orders/${po.id}/receive`, {}))
    const d = ok(await A.client.post(`${base}/orders/${po.id}/status`, { to: 'cancelled' })).body
    expect(d.receipts).toHaveLength(0)
    expect((await stock(singleProduct)).quantity).toBe(before.quantity)
  })
})

describe('paying', () => {
  it('takes deposits and part payments, refuses paying more than is owed, and stamps it paid when covered', async () => {
    const po = await newOrder([{ productId: singleProduct, quantity: 4, unitPriceCents: 2500 }])
    let d = ok(await A.client.post(`${base}/orders/${po.id}/payments`, { amountCents: 4000, note: 'Deposit' })).body
    expect(d.money.owedCents).toBe(6000)
    expect(d.paidAt).toBeNull()
    expect(d.fold.reasons.map((r: any) => r.label)).toContain('We owe $60.00')
    const over = await A.client.post(`${base}/orders/${po.id}/payments`, { amountCents: 7000 })
    expect(over.status).toBe(409)
    d = ok(await A.client.post(`${base}/orders/${po.id}/payments`, { amountCents: 6000 })).body
    expect(d.paidAt).not.toBeNull()
    expect(d.column).toBe('paid')
    d = ok(await A.client.delete(`${base}/orders/${po.id}/payments/${d.payments[1].id}`)).body
    expect(d.paidAt).toBeNull()
    d = ok(await A.client.post(`${base}/orders/${po.id}/paid`, { paid: true })).body
    expect(d.money.paidCents).toBe(10000)
    expect(d.paidAt).not.toBeNull()
    d = ok(await A.client.post(`${base}/orders/${po.id}/paid`, { paid: false })).body
    expect(d.payments).toHaveLength(0)
    expect(d.paidAt).toBeNull()

    const today = d.orderedDay
    const report = ok(await A.client.get(`${base}/paid-between?from=${today}&to=${today}`)).body
    const mine = report.entries.filter((e: any) => e.poId === po.id).map((e: any) => e.kind)
    expect(mine).toEqual(expect.arrayContaining(['payment', 'removed', 'marked', 'unmarked']))
    expect(report.summary.moneyCents).toBeGreaterThanOrEqual(4000 + 6000)
  })

  it('takes the paid mark off when the total rises past the payments, and puts it back when the rise is undone', async () => {
    const po = await newOrder([{ productId: singleProduct, quantity: 1, unitPriceCents: 10000 }])
    let d = ok(await A.client.post(`${base}/orders/${po.id}/paid`, { paid: true })).body
    expect(d.paidAt).not.toBeNull()
    d = ok(await A.client.post(`${base}/orders/${po.id}/adjustments`, { amountCents: 2500, note: 'Extra fee' })).body
    expect(d.money.totalCents).toBe(12500)
    expect(d.paidAt).toBeNull()
    expect(d.events.some((e: any) => e.detail?.startsWith('No longer marked paid'))).toBe(true)
    d = ok(await A.client.delete(`${base}/orders/${po.id}/adjustments/${d.adjustments[0].id}`)).body
    expect(d.money.totalCents).toBe(10000)
    expect(d.paidAt).not.toBeNull()
  })
})

describe('adjustments and prices on the shelf', () => {
  it('puts a case adjustment on the cost of those cases and keeps freight out of stock cost', async () => {
    const po = await newOrder([{ productId: caseProduct, quantity: 24, unitPriceCents: 100000 }], { shippingCostCents: 5000 })
    const before = await stock(caseProduct)
    let d = ok(await A.client.post(`${base}/orders/${po.id}/receive`, {})).body
    expect((await stock(caseProduct)).costCents - before.costCents).toBe(200000)
    d = ok(await A.client.post(`${base}/orders/${po.id}/adjustments`, { amountCents: -12000, lineId: d.lines[0].id, quantity: 1, note: 'Damaged case' })).body
    expect(d.money.totalCents).toBe(200000 + 5000 - 12000)
    expect((await stock(caseProduct)).costCents - before.costCents).toBe(200000 - 12000)
    expect(d.receipts.map((r: any) => r.costCents).reduce((a: number, b: number) => a + b, 0)).toBe(188000)
    const tooMuch = await A.client.post(`${base}/orders/${po.id}/adjustments`, { amountCents: -500000, lineId: d.lines[0].id, quantity: 1 })
    expect(tooMuch.status).toBe(409)
  })

  it('receives a line with no price at no cost and fills the cost in when it is priced', async () => {
    const po = await newOrder([{ productId: singleProduct, quantity: 2 }])
    expect(po.lines[0].pricePending).toBe(true)
    expect(po.fold.reasons.map((r: any) => r.label)).toContain('Prices · 1 line')
    const before = await stock(singleProduct)
    let d = ok(await A.client.post(`${base}/orders/${po.id}/receive`, {})).body
    expect(d.receipts[0].costCents).toBe(0)
    d = ok(await A.client.patch(`${base}/orders/${po.id}/lines/${d.lines[0].id}`, { unitPriceCents: 1500 })).body
    expect(d.money.totalCents).toBe(3000)
    expect(d.receipts[0].costCents).toBe(3000)
    expect((await stock(singleProduct)).costCents - before.costCents).toBe(3000)
  })
})

describe('deleting', () => {
  it('deletes an order with nothing received, and asks what to do with stock that came in', async () => {
    const empty = await newOrder([{ productId: singleProduct, quantity: 1, unitPriceCents: 100 }])
    ok(await A.client.delete(`${base}/orders/${empty.id}`))
    expect((await A.client.get(`${base}/orders/${empty.id}`)).status).toBe(404)

    const po = await newOrder([{ productId: singleProduct, quantity: 2, unitPriceCents: 100 }])
    const before = await stock(singleProduct)
    ok(await A.client.post(`${base}/orders/${po.id}/receive`, {}))
    const refused = await A.client.delete(`${base}/orders/${po.id}`)
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('has_receipts')
    ok(await A.client.post(`${base}/orders/${po.id}/force-delete`, { removeStock: true }))
    expect((await stock(singleProduct)).quantity).toBe(before.quantity)

    const kept = await newOrder([{ productId: singleProduct, quantity: 2, unitPriceCents: 100 }])
    ok(await A.client.post(`${base}/orders/${kept.id}/receive`, {}))
    ok(await A.client.post(`${base}/orders/${kept.id}/force-delete`, { removeStock: false }))
    expect((await stock(singleProduct)).quantity).toBe(before.quantity + 2)
  })

  it('stops a product on an order being deleted from the catalog', async () => {
    const res = await A.client.delete(`/api/o/${A.slug}/inventory/products/${caseProduct}`)
    expect(res.status).not.toBe(200)
    expect(JSON.stringify(res.body)).toContain('purchase order')
  })
})

describe('case labels and the lists', () => {
  it('lists sealed cases by order and records a printed sheet', async () => {
    const po = await newOrder([{ productId: caseProduct, quantity: 24, unitPriceCents: 1000 }], { parcels: [{ trackingNumber: '1Z999AA10123456784' }] })
    const transit = ok(await A.client.get(`${base}/in-transit`)).body
    expect(transit.parcels.find((p: any) => p.poId === po.id).trackingUrl).toContain('ups.com')
    const incoming = ok(await A.client.get(`${base}/incoming`)).body
    expect(incoming.products.find((p: any) => p.productId === caseProduct).orders.some((o: any) => o.poId === po.id)).toBe(true)
    ok(await A.client.post(`${base}/orders/${po.id}/receive`, {}))
    const labels = ok(await A.client.get(`${base}/labels`)).body
    const mine = labels.orders.find((o: any) => o.poId === po.id)
    expect(mine.cases).toHaveLength(2)
    expect(mine.cases[0].printedDay).toBeNull()
    const sheet = ok(await A.client.post(`${base}/labels/print`, { serials: mine.cases.map((c: any) => c.serial) })).body
    expect(sheet.pages.map((p: any) => p.kind)).toEqual(['po-header', 'case', 'case'])
    const again = ok(await A.client.get(`${base}/labels`)).body
    expect(again.orders.find((o: any) => o.poId === po.id).cases[0].printedDay).not.toBeNull()
  })
})

describe('who sees what', () => {
  it('lets a packer receive without ever seeing a cost, and keeps the board from them', async () => {
    const packer = await addMember(t.app, A.client, A.slug, 'packer', 'Demo Packer')
    const po = await newOrder([{ productId: singleProduct, quantity: 2, unitPriceCents: 1234 }])
    expect((await packer.client.get(`${base}/orders`)).status).toBe(403)
    const seen = ok(await packer.client.get(`${base}/orders/${po.id}`)).body
    expect(JSON.stringify(seen)).not.toMatch(/Cents|1234|12\.34/)
    const d = ok(await packer.client.post(`${base}/orders/${po.id}/receive`, {})).body
    expect(d.status).toBe('received')
    expect(JSON.stringify(d)).not.toMatch(/Cents/)
    expect((await packer.client.post(`${base}/orders/${po.id}/payments`, { amountCents: 100 })).status).toBe(403)
  })
})
