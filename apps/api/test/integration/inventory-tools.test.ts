import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMember, createTestApp, ownerWithWorkspace, setPlan, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * The inventory tools beyond the catalog: the scan station, shipments logged by
 * hand, box numbers and their correction, case labels, stock counts from a
 * sheet, and the overview (whose costs only reach people who may see them).
 */

let t: TestApp
let A: Awaited<ReturnType<typeof ownerWithWorkspace>>
let inv: string
let mainId: string

beforeAll(async () => {
  t = await createTestApp()
  A = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('core-tools'))
  await setPlan(A.orgId, 'enterprise')
  inv = `/api/o/${A.slug}/inventory`
  const locs = await A.client.post(`${inv}/locations`, { name: 'Front Shelf' })
  mainId = locs.body.id
})

afterAll(async () => {
  await t.close()
})

async function product(name: string, extra: Record<string, unknown> = {}) {
  const res = await A.client.post(`${inv}/products`, { name, unitType: 'box', ...extra })
  expect(res.status).toBe(200)
  return res.body.id as string
}

async function onHand(id: string): Promise<number> {
  return (await A.client.get(`${inv}/products/${id}`)).body.onHand
}

describe('scan station', () => {
  it('finds a product by barcode, scans it in, and undoes the scan exactly', async () => {
    const id = await product('Demo Scan Box', { sku: 'SCAN-01', upc: '036000291452' })
    const look = await A.client.get(`${inv}/scan/lookup?code=${encodeURIComponent(' 036000291452 ')}`)
    expect(look.body.matches.map((m: { product: { id: string } }) => m.product.id)).toEqual([id])
    const bySku = await A.client.get(`${inv}/scan/lookup?code=scan-01`)
    expect(bySku.body.matches[0].how).toBe('sku')

    const scan = await A.client.post(`${inv}/scans`, { direction: 'in', clientToken: 'token-scan-a1', lines: [{ productId: id, quantity: 3, locationId: mainId, unitCostCents: 2500, rawCode: '036000291452' }] })
    expect(scan.status).toBe(200)
    expect(await onHand(id)).toBe(3)
    // The same press sent twice moves nothing twice.
    const again = await A.client.post(`${inv}/scans`, { direction: 'in', clientToken: 'token-scan-a1', lines: [{ productId: id, quantity: 3, locationId: mainId, rawCode: '036000291452' }] })
    expect(again.body).toMatchObject({ repeated: true })
    expect(await onHand(id)).toBe(3)

    const recent = await A.client.get(`${inv}/scans`)
    const row = recent.body.scans.find((s: { id: string }) => s.id === scan.body.scans[0])
    expect(row).toMatchObject({ direction: 'in', quantity: 3, canUndo: true, actorName: expect.any(String) })

    const undo = await A.client.post(`${inv}/scans/${row.id}/undo`, {})
    expect(undo.status).toBe(200)
    expect(await onHand(id)).toBe(0)
    const twice = await A.client.post(`${inv}/scans/${row.id}/undo`, {})
    expect(twice.status).toBe(409)
  })

  it('refuses to undo a scan-in once some of it has left, and never undoes a scan-out', async () => {
    const id = await product('Demo Scan Pack')
    const scan = await A.client.post(`${inv}/scans`, { direction: 'in', clientToken: 'token-scan-b1', lines: [{ productId: id, quantity: 2, locationId: mainId }] })
    const out = await A.client.post(`${inv}/scans`, { direction: 'out', clientToken: 'token-scan-b2', lines: [{ productId: id, quantity: 1, locationId: mainId }] })
    expect(out.status).toBe(200)
    expect(await onHand(id)).toBe(1)
    expect((await A.client.post(`${inv}/scans/${scan.body.scans[0]}/undo`, {})).status).toBe(409)
    expect((await A.client.post(`${inv}/scans/${out.body.scans[0]}/undo`, {})).body.code).toBe('not_reversible')
    const tooMany = await A.client.post(`${inv}/scans`, { direction: 'out', clientToken: 'token-scan-b3', lines: [{ productId: id, quantity: 5, locationId: mainId }] })
    expect(tooMany.status).toBe(409)
    expect(tooMany.body.code).toBe('not_enough_stock')
  })
})

describe('incoming shipments', () => {
  it('logs a shipment, receives it at its cost, and keeps a cancelled one', async () => {
    const id = await product('Demo Incoming Box')
    const inc = await A.client.post(`${inv}/incoming`, { productId: id, locationId: mainId, quantity: 4, unitCostCents: 1000, reference: 'TRACK-0042', expectedDate: '2026-01-05' })
    expect(inc.status).toBe(200)
    const list = await A.client.get(`${inv}/incoming`)
    expect(list.body.incoming.find((i: { id: string }) => i.id === inc.body.id)).toMatchObject({ quantity: 4, late: true, totalCostCents: 4000 })
    const got = await A.client.post(`${inv}/incoming/${inc.body.id}/receive`, {})
    expect(got.status).toBe(200)
    expect(got.body.costCents).toBe(4000)
    expect(await onHand(id)).toBe(4)
    expect((await A.client.post(`${inv}/incoming/${inc.body.id}/receive`, {})).status).toBe(409)

    const other = await A.client.post(`${inv}/incoming`, { productId: id, locationId: mainId, quantity: 1 })
    expect((await A.client.post(`${inv}/incoming/${other.body.id}/cancel`, {})).status).toBe(200)
    const cancelled = await A.client.get(`${inv}/incoming?status=cancelled`)
    expect(cancelled.body.incoming.map((i: { id: string }) => i.id)).toContain(other.body.id)
  })
})

describe('box numbers and labels', () => {
  it('numbers a case and its boxes, follows a sale, and corrects which box went', async () => {
    const id = await product('Demo Numbered Case', { unitType: 'case', boxesPerCase: 4 })
    const got = await A.client.post(`${inv}/products/${id}/receive`, { quantity: 4, locationId: mainId, unitCostCents: 500 })
    expect(got.status).toBe(200)
    const caseSerial = got.body.serials[0] as string
    const found = await A.client.get(`${inv}/serials?q=${caseSerial}`)
    const boxes = found.body.serials.filter((s: { kind: string }) => s.kind === 'box')
    expect(boxes.map((b: { serial: string }) => b.serial)).toEqual([1, 2, 3, 4].map((i) => `${caseSerial}-0${i}`))

    expect((await A.client.post(`${inv}/products/${id}/sell`, { quantity: 1, unitPriceCents: 900, locationId: mainId })).status).toBe(200)
    const gone = (await A.client.get(`${inv}/serials?productId=${id}&status=gone`)).body.serials.filter((s: { kind: string }) => s.kind === 'box')
    expect(gone).toHaveLength(1)
    const onShelf = boxes.find((b: { serial: string }) => b.serial !== gone[0].serial)

    const fix = await A.client.post(`${inv}/serials/${onShelf.id}/correct`, { swapWithId: gone[0].id, note: 'The fourth box went' })
    expect(fix.status).toBe(200)
    const detail = await A.client.get(`${inv}/serials/${onShelf.id}`)
    expect(detail.body.serial.status).toBe('gone')
    expect(detail.body.events.map((e: { kind: string }) => e.kind)).toEqual(['received', 'corrected'])
    expect((await A.client.get(`${inv}/serials/${gone[0].id}`)).body.serial.status).toBe('on_hand')
    // Still one box gone, so the boxes on the shelf match the units.
    expect((await A.client.get(`${inv}/serials?productId=${id}&status=gone`)).body.serials.filter((s: { kind: string }) => s.kind === 'box')).toHaveLength(1)

    const labels = await A.client.get(`${inv}/labels?serials=${caseSerial}`)
    expect(labels.body.labels).toEqual([expect.objectContaining({ serial: caseSerial, boxes: 4, printedTimes: 0 })])
    expect((await A.client.post(`${inv}/labels/printed`, { serials: [caseSerial] })).body.printed).toBe(1)
    await A.client.post(`${inv}/labels/printed`, { serials: [caseSerial] })
    expect((await A.client.get(`${inv}/labels?serials=${caseSerial}`)).body.labels[0].printedTimes).toBe(2)
  })
})

describe('stock count from a sheet', () => {
  it('blocks a sheet it cannot fully read, then sets counts and zeroes what the sheet leaves out', async () => {
    const a = await product('Demo Count Alpha', { sku: 'CNT-A' })
    const b = await product('Demo Count Beta', { sku: 'CNT-B' })
    const c = await product('Demo Count Gamma', { sku: 'CNT-C' })
    for (const id of [a, b, c]) await A.client.post(`${inv}/products/${id}/receive`, { quantity: 5, locationId: mainId, unitCostCents: 100 })

    const bad = await A.client.post(`${inv}/counts/preview`, { text: 'SKU,Location,Qty\nCNT-A,Front Shelf,7\nNO-SUCH,Front Shelf,1\n', wholeWarehouse: true })
    expect(bad.status).toBe(200)
    expect(bad.body.plan.blocking).toHaveLength(1)
    expect((await A.client.post(`${inv}/counts/apply`, { text: 'SKU,Location,Qty\nCNT-A,Front Shelf,7\nNO-SUCH,Front Shelf,1\n', wholeWarehouse: true })).body.code).toBe('count_blocked')

    // Without "whole warehouse", only the named shelves change.
    const sheet = 'SKU,Location,Qty,Cost\nCNT-A,Front Shelf,7,2.00\nCNT-B,Front Shelf,5,\n'
    const preview = await A.client.post(`${inv}/counts/preview`, { text: sheet })
    expect(preview.body.plan.rows.map((r: { status: string }) => r.status)).toEqual(['change', 'same'])
    const run = await A.client.post(`${inv}/counts/apply`, { text: sheet, source: 'count.csv' })
    expect(run.status).toBe(200)
    expect(run.body.reset).toMatchObject({ rowsApplied: 1, rowsSkipped: 1, shelvesZeroed: 0 })
    expect(await onHand(a)).toBe(7)
    expect((await A.client.get(`${inv}/products/${a}`)).body.costCents).toBe(1400)
    expect(await onHand(c)).toBe(5)

    const detail = await A.client.get(`${inv}/counts/${run.body.reset.id}`)
    expect(detail.body.count.detail).toEqual([expect.objectContaining({ product: 'Demo Count Alpha', before: 5, after: 7 })])
    const history = await A.client.get(`${inv}/counts`)
    expect(history.body.counts[0].id).toBe(run.body.reset.id)

    const sheetOut = await A.client.get(`${inv}/counts-sheet`)
    expect(sheetOut.headers['content-type']).toContain('text/tab-separated-values')
    expect(typeof sheetOut.body === 'string' ? sheetOut.body : JSON.stringify(sheetOut.body)).toContain('Demo Count Alpha')
  })
})

describe('overview', () => {
  it('totals stock at cost and market, and leaves cost out for someone who may not see it', async () => {
    const id = await product('Demo Overview Box', { highBidCents: 5000, reorderPoint: 10 })
    await A.client.post(`${inv}/products/${id}/receive`, { quantity: 2, locationId: mainId, unitCostCents: 3000 })
    const o = await A.client.get(`${inv}/overview`)
    expect(o.status).toBe(200)
    expect(o.body.totals.valueCents).toBeGreaterThanOrEqual(6000)
    expect(o.body.totals.marketCents).toBeGreaterThanOrEqual(10000)
    expect(o.body.lowStock.map((p: { id: string }) => p.id)).toContain(id)

    const sales = await addMember(t.app, A.client, A.slug, 'sales', 'Demo Counter')
    const seen = await sales.client.get(`${inv}/overview`)
    expect(seen.status).toBe(200)
    const text = JSON.stringify(seen.body)
    for (const key of ['valueCents', 'spreadCents', 'costCents', 'totalCostCents']) expect(text).not.toContain(`"${key}"`)
    expect(seen.body.totals.marketCents).toBeGreaterThanOrEqual(10000)
    expect((await sales.client.get(`${inv}/counts`)).body.counts[0]).not.toHaveProperty('costBeforeCents')
  })
})
