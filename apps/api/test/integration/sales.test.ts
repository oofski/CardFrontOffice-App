import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMember, createTestApp, ownerWithWorkspace, setPlan, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * Sales orders end to end: the stock an order takes and gives back, the money
 * (agreed amounts, card fee, part payments, overpayment), every board column
 * an order passes through, returns, consignment, and who may see what.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof ownerWithWorkspace>>
let base: string
let loc: string
let caseProduct: string

async function product(name: string, quantity: number, unitCostCents: number, extra: Record<string, unknown> = {}) {
  const p = await A.client.post(`${base}/inventory/products`, { name, sku: name.toUpperCase().replace(/\W+/g, '-').slice(0, 30), unitType: 'box', avgCostCents: unitCostCents, opening: quantity ? { quantity, locationId: loc } : undefined, ...extra })
  expect(p.status).toBe(200)
  return p.body.id as string
}

async function onHand(id: string): Promise<number> {
  const r = await A.client.get(`${base}/inventory/products/${id}`)
  return r.body.onHand
}

async function order(lines: unknown[], extra: Record<string, unknown> = {}) {
  const r = await A.client.post(`${base}/sales/orders`, { customerName: 'Demo Breaks', invoiceDate: '2026-03-02', locationId: loc, lines, ...extra })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return r.body
}

beforeAll(async () => {
  t = await createTestApp()
  A = await ownerWithWorkspace(t.app, 'Sample Wholesale', uniqueSlug('sales'))
  await setPlan(A.orgId, 'enterprise')
  base = `/api/o/${A.slug}`
  const l = await A.client.post(`${base}/inventory/locations`, { name: 'Front Shelf' })
  loc = l.body.id
  const c = await A.client.post(`${base}/inventory/products`, { name: 'Demo Hobby Case', sku: 'DEMO-CASE', unitType: 'case', boxesPerCase: 12, avgCostCents: 120000, opening: { quantity: 24, locationId: loc } })
  caseProduct = c.body.id
})

afterAll(async () => {
  await t.close()
})

describe('writing an order', () => {
  it('numbers it, keeps the agreed amount, and takes the stock off the shelf at cost', async () => {
    const o = await order([{ productId: caseProduct, sellUnit: 'case', quantity: 1, rateCents: 200000, amountCents: 190000 }])
    expect(o.label).toMatch(/^SO-\d{4}$/)
    expect(o.status).toBe('draft')
    expect(o.column).toBe('draft')
    expect(o.totalCents).toBe(190000)
    expect(o.lines[0].unitsPer).toBe(12)
    expect(o.lines[0].takenUnits).toBe(12)
    // 12 boxes at 100.00 a box (a case at 1,200.00 spread over 12 boxes)
    expect(o.costCents).toBe(120000)
    expect(o.profitCents).toBe(70000)
    expect(await onHand(caseProduct)).toBe(12)
    expect(o.events[0].kind).toBe('created')
    // The buyer was added to contacts.
    expect(o.customerId).toBeTruthy()
  })

  it('refuses an order with nothing on it, or a fractional quantity', async () => {
    const empty = await A.client.post(`${base}/sales/orders`, { customerName: 'Demo Breaks', invoiceDate: '2026-03-02', lines: [] })
    expect(empty.status).toBe(400)
    expect(empty.body.message).toBe('Add at least one thing they are buying.')
    const frac = await A.client.post(`${base}/sales/orders`, { customerName: 'Demo Breaks', invoiceDate: '2026-03-02', lines: [{ item: 'Shipping', quantity: 1.5, rateCents: 100 }] })
    expect(frac.status).toBe(400)
  })

  it('takes what is there, waits for the rest, and fills from stock that lands later', async () => {
    const p = await product('Waiting Box', 2, 5000)
    const o = await order([{ productId: p, quantity: 5, rateCents: 9000 }], { paymentTiming: 'delivery' })
    expect(o.drawnUnits).toBe(2)
    expect(o.stockUnits).toBe(5)
    expect(o.nextStep).toBe('3 short on the shelf')
    expect(o.stage).toBe('awaiting_items')
    expect(await onHand(p)).toBe(0)
    const rec = await A.client.post(`${base}/inventory/products/${p}/receive`, { quantity: 4, locationId: loc, unitCostCents: 6000 })
    expect(rec.status).toBe(200)
    const after = await A.client.get(`${base}/sales/orders/${o.id}`)
    expect(after.body.drawnUnits).toBe(5)
    expect(after.body.costCents).toBe(2 * 5000 + 3 * 6000)
    expect(after.body.events.some((e: { kind: string }) => e.kind === 'stock_filled')).toBe(true)
    expect(await onHand(p)).toBe(1)
  })

  it('gives stock back when a line shrinks, and takes more when it grows', async () => {
    const p = await product('Edit Box', 10, 1000)
    const o = await order([{ productId: p, quantity: 4, rateCents: 2000 }])
    expect(await onHand(p)).toBe(6)
    const line = { id: o.lines[0].id, productId: p, quantity: 1, rateCents: 2000 }
    const down = await A.client.put(`${base}/sales/orders/${o.id}`, { customerName: 'Demo Breaks', invoiceDate: '2026-03-02', locationId: loc, lines: [line] })
    expect(down.status).toBe(200)
    expect(await onHand(p)).toBe(9)
    expect(down.body.totalCents).toBe(2000)
    const up = await A.client.put(`${base}/sales/orders/${o.id}`, { customerName: 'Demo Breaks', invoiceDate: '2026-03-02', locationId: loc, lines: [{ ...line, quantity: 7 }] })
    expect(up.body.drawnUnits).toBe(7)
    expect(await onHand(p)).toBe(3)
    const empty = await A.client.put(`${base}/sales/orders/${o.id}`, { customerName: 'Demo Breaks', invoiceDate: '2026-03-02', lines: [] })
    expect(empty.status).toBe(400)
    expect(empty.body.message).toMatch(/Void it instead/)
  })

  it('voiding puts the stock back and takes it off the board', async () => {
    const p = await product('Void Box', 3, 1000)
    const o = await order([{ productId: p, quantity: 3, rateCents: 2000 }])
    expect(await onHand(p)).toBe(0)
    const v = await A.client.post(`${base}/sales/orders/${o.id}/status`, { to: 'void' })
    expect(v.status).toBe(200)
    expect(v.body.status).toBe('void')
    expect(v.body.column).toBe(null)
    expect(await onHand(p)).toBe(3)
    const edit = await A.client.put(`${base}/sales/orders/${o.id}`, { customerName: 'Demo Breaks', invoiceDate: '2026-03-02', lines: [{ productId: p, quantity: 1, rateCents: 1 }] })
    expect(edit.status).toBe(409)
    const board = await A.client.get(`${base}/sales/board`)
    expect(board.body.cards.some((c: { id: string }) => c.id === o.id)).toBe(false)
  })
})

describe('the board, from draft to completed', () => {
  it('walks an up-front order through every gate', async () => {
    const p = await product('Flow Box', 5, 1000)
    let o = await order([{ productId: p, quantity: 2, rateCents: 5000 }, { item: 'Shipping', source: 'service', quantity: 1, rateCents: 1500 }], { allowCard: true })
    expect(o.totalCents).toBe(11500)
    expect(o.cardFeeCents).toBe(345)
    expect(o.chargeTotalCents).toBe(11845)

    // Issuing needs to know how it is paid.
    const refused = await A.client.post(`${base}/sales/orders/${o.id}/issue`)
    expect(refused.status).toBe(409)
    const timing = await A.client.patch(`${base}/sales/orders/${o.id}/shipping`, { paymentTiming: 'front' })
    expect(timing.body.paymentTiming).toBe('front')
    expect(timing.body.dueDate).toBe('2026-03-02')
    const issued = await A.client.post(`${base}/sales/orders/${o.id}/issue`)
    expect(issued.status).toBe(200)
    o = issued.body
    expect(o.invoiceNumber).toMatch(/^\d+$/)
    expect(o.status).toBe('invoiced')
    // Up front and unpaid: held in Invoiced.
    expect(o.column).toBe('invoiced')
    expect(o.readyBlocked).toMatch(/pays up front/)
    expect(o.chips[0].label).toBe('Unpaid')

    // Part payment releases it to Ready to ship; overpaying is refused.
    const part = await A.client.post(`${base}/sales/orders/${o.id}/payments`, { amountCents: 5000, method: 'Zelle' })
    expect(part.status).toBe(200)
    expect(part.body.chips[0].label).toBe('Part paid')
    expect(part.body.owedCents).toBe(6845)
    expect(part.body.column).toBe('ready')
    const over = await A.client.post(`${base}/sales/orders/${o.id}/payments`, { amountCents: 7000 })
    expect(over.status).toBe(400)
    expect(over.body.message).toMatch(/still owing/)
    const rest = await A.client.post(`${base}/sales/orders/${o.id}/payments`, { amountCents: 6845, method: 'Zelle' })
    expect(rest.body.chips[0].label).toBe('Paid')
    expect(rest.body.paidAt).toBeTruthy()
    expect(rest.body.owedCents).toBe(0)
    expect(rest.body.chips[2].label).toBe('Paid up front')

    // A parcel with a tracking number: shipped and paid, so completed.
    const parcel = await A.client.post(`${base}/sales/orders/${o.id}/parcels`, { trackingNumber: '1Z999AA10123456784', labelCostCents: 1250 })
    expect(parcel.status).toBe(200)
    expect(parcel.body.parcels[0].carrier).toBe('ups')
    expect(parcel.body.parcels[0].trackingUrl).toMatch(/ups\.com/)
    expect(parcel.body.chips[1].label).toBe('Shipped')
    expect(parcel.body.column).toBe('completed')

    // Mark not paid withdraws the money and the card leaves Completed.
    const unpaid = await A.client.delete(`${base}/sales/orders/${o.id}/payments`)
    expect(unpaid.body.paidCents).toBe(0)
    expect(unpaid.body.column).toBe('invoiced')
    const full = await A.client.post(`${base}/sales/orders/${o.id}/mark-paid`, { method: 'Cash' })
    expect(full.body.paidCents).toBe(11845)
    expect(full.body.column).toBe('completed')
    const del = await A.client.delete(`${base}/sales/orders/${o.id}`)
    expect(del.status).toBe(409)
  })

  it('holds a supplier-shipped order until somebody says the goods are in hand', async () => {
    const o = await order([{ item: 'Sealed case from supplier', source: 'dropship', supplierName: 'Sample Wholesale', quantity: 2, rateCents: 30000 }], { paymentTiming: 'delivery' })
    expect(o.kind).toBe('dropship')
    await A.client.post(`${base}/sales/orders/${o.id}/issue`)
    let r = await A.client.get(`${base}/sales/orders/${o.id}`)
    expect(r.body.column).toBe('invoiced')
    expect(r.body.nextStep).toBe('Waiting on the supplier')
    r = await A.client.post(`${base}/sales/orders/${o.id}/flag`, { flag: 'inHand', on: true })
    expect(r.body.column).toBe('ready')
  })

  it('Send anyway and Ready to pack move a held order by hand, and come back off', async () => {
    const p = await product('Pack Box', 3, 1000)
    const o = await order([{ productId: p, quantity: 1, rateCents: 3000 }], { paymentTiming: 'front' })
    await A.client.post(`${base}/sales/orders/${o.id}/issue`)
    let r = await A.client.post(`${base}/sales/orders/${o.id}/flag`, { flag: 'packReady', on: true })
    expect(r.status).toBe(200)
    expect(r.body.column).toBe('ready')
    expect(r.body.onPackList).toBe(true)
    r = await A.client.post(`${base}/sales/orders/${o.id}/flag`, { flag: 'packReady', on: false })
    expect(r.body.column).toBe('invoiced')
    r = await A.client.post(`${base}/sales/orders/${o.id}/flag`, { flag: 'sendAnyway', on: true })
    expect(r.body.column).toBe('ready')
  })

  it('needs every place to send something before an order from two places is finished', async () => {
    const p = await product('Two Place Box', 5, 1000)
    const o = await order([
      { productId: p, quantity: 1, rateCents: 3000 },
      { item: 'Direct case', source: 'dropship', supplierName: 'Sample Wholesale', quantity: 1, rateCents: 9000 }
    ], { paymentTiming: 'delivery' })
    expect(o.coverage.sources).toBe(2)
    await A.client.post(`${base}/sales/orders/${o.id}/mark-paid`, {})
    let r = await A.client.post(`${base}/sales/orders/${o.id}/parcels`, { trackingNumber: '9400100000000000000001' })
    expect(r.body.coverage.placesOut).toBe(1)
    expect(r.body.column).not.toBe('completed')
    r = await A.client.post(`${base}/sales/orders/${o.id}/parcels`, { trackingNumber: '9400100000000000000002', shipsFrom: o.places.find((x: { kind: string }) => x.kind === 'dropship').key })
    expect(r.body.coverage.covered).toBe(true)
    expect(r.body.column).toBe('completed')
  })
})

describe('returns', () => {
  it('corrects the sale, puts the units back at their cost, and pays back what was overpaid', async () => {
    const p = await product('Return Box', 4, 2500)
    const o = await order([{ productId: p, quantity: 2, rateCents: 6000 }, { item: 'Handling', source: 'service', quantity: 1, rateCents: 500 }], { paymentTiming: 'delivery' })
    await A.client.post(`${base}/sales/orders/${o.id}/mark-paid`, {})
    const r = await A.client.post(`${base}/sales/orders/${o.id}/returns`, { lineId: o.lines[0].id, quantity: 1, refundCents: 6000, restock: true, reason: 'Damaged corner' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.lines[0].quantity).toBe(1)
    expect(r.body.totalCents).toBe(6500)
    expect(r.body.returns[0].costCents).toBe(2500)
    expect(r.body.paidCents).toBe(6500)
    expect(await onHand(p)).toBe(3)
    const whole = await A.client.post(`${base}/sales/orders/${o.id}/returns`, { lineId: o.lines[0].id, quantity: 1, refundCents: 100, restock: true })
    expect(whole.status).toBe(400)
    expect(whole.body.message).toMatch(/whole line/)
  })
})

describe('who sees what', () => {
  it('a sales rep sees and changes only their own orders, and never a cost', async () => {
    const rep = await addMember(t.app, A.client, A.slug, 'sales', 'Riley Rep')
    const p = await product('Rep Box', 5, 1000)
    const mine = await rep.client.post(`${base}/sales/orders`, { customerName: 'Demo Breaks', invoiceDate: '2026-03-03', lines: [{ productId: p, quantity: 1, rateCents: 4000 }] })
    expect(mine.status, JSON.stringify(mine.body)).toBe(200)
    expect(mine.body.costCents).toBeUndefined()
    expect(mine.body.profitCents).toBeUndefined()
    expect(mine.body.lines[0].costCents).toBeUndefined()
    const owners = await order([{ productId: p, quantity: 1, rateCents: 4000 }])
    expect((await rep.client.get(`${base}/sales/orders/${owners.id}`)).status).toBe(404)
    expect((await rep.client.post(`${base}/sales/orders/${owners.id}/status`, { to: 'void' })).status).toBe(404)
    const board = await rep.client.get(`${base}/sales/board`)
    expect(board.body.cards.map((c: { id: string }) => c.id)).toEqual([mine.body.id])
    // Recording money is the payments permission, which a rep does not hold.
    expect((await rep.client.post(`${base}/sales/orders/${mine.body.id}/payments`, { amountCents: 100 })).status).toBe(403)
  })
})

describe('consignment', () => {
  it('sends stock out at cost, then settles part sold and part returned', async () => {
    const p = await product('Consigned Box', 6, 1000)
    const c = await A.client.post(`${base}/sales/consignments`, { consignee: 'Demo Card Shop', items: [{ productId: p, locationId: loc, quantity: 5 }] })
    expect(c.status, JSON.stringify(c.body)).toBe(200)
    expect(c.body.label).toMatch(/^CONS-\d{4}$/)
    expect(c.body.costOutCents).toBe(5000)
    expect(await onHand(p)).toBe(1)
    const s = await A.client.post(`${base}/sales/consignment-items/${c.body.items[0].id}/settle`, { sold: 2, returned: 1, unitPriceCents: 1800 })
    expect(s.status, JSON.stringify(s.body)).toBe(200)
    expect(s.body.status).toBe('part')
    expect(s.body.unitsSold).toBe(2)
    expect(s.body.unitsBack).toBe(1)
    expect(s.body.unitsOut).toBe(2)
    expect(s.body.owedCents).toBe(3600)
    expect(await onHand(p)).toBe(2)
    const sold = s.body.items.find((i: { status: string }) => i.status === 'sold')
    const paid = await A.client.post(`${base}/sales/consignment-items/${sold.id}/paid`, { paid: true })
    expect(paid.body.owedCents).toBe(0)
  })
})

describe('documents', () => {
  it('prints the invoice with every value escaped, and exports a spreadsheet', async () => {
    const o = await order([{ item: '<b>Mystery</b> pack', source: 'service', quantity: 2, rateCents: 1250 }], { customerName: 'Demo <Breaks>' })
    const html = await A.client.req('GET', `${base}/sales/orders/${o.id}/print`)
    expect(html.status).toBe(200)
    const text = String(html.body)
    expect(text).toContain('Demo &lt;Breaks&gt;')
    expect(text).not.toContain('<b>Mystery</b>')
    const csv = await A.client.req('GET', `${base}/sales/export.csv`)
    expect(csv.status).toBe(200)
    const body = String(csv.body)
    expect(body.split('\n')[0]).toMatch(/^Invoice Number,Customer/)
  })
})
