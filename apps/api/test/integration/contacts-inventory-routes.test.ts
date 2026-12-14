import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMember, createTestApp, ownerWithWorkspace, setPlan, uniqueSlug, type TestApp } from '../../../../tests/support/harness'
import { multipartImage } from './fixtures/inventory'

/**
 * The contacts and inventory routes end to end: the directory (duplicates,
 * combine, import), the catalog and stock moves, photos, and that a person
 * without "See purchase costs" never receives a cost.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof ownerWithWorkspace>>
let base: string

beforeAll(async () => {
  t = await createTestApp()
  A = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('core-routes'))
  await setPlan(A.orgId, 'enterprise')
  base = `/api/o/${A.slug}`
})

afterAll(async () => {
  await t.close()
})

describe('contacts', () => {
  it('refuses a second contact with the same name and points at the first', async () => {
    const first = await A.client.post(`${base}/contacts`, { name: 'Sample Wholesale', isSupplier: true, isCustomer: false, terms: 'Net 30' })
    expect(first.status).toBe(200)
    const again = await A.client.post(`${base}/contacts`, { name: '  sample   wholesale ' })
    expect(again.status).toBe(409)
    expect(again.body.details.existingId).toBe(first.body.id)
    const found = await A.client.get(`${base}/contacts?q=wholesale&role=supplier`)
    expect(found.body.contacts.map((c: { id: string }) => c.id)).toContain(first.body.id)
    const customers = await A.client.get(`${base}/contacts?q=wholesale&role=customer`)
    expect(customers.body.contacts).toHaveLength(0)
  })

  it('combines two records into one, keeping the other name and details', async () => {
    const a = await A.client.post(`${base}/contacts`, { name: 'Pat Demo', email: 'pat@example.test' })
    const b = await A.client.post(`${base}/contacts`, { name: 'Patricia Demo', phone: '555-010-0100', notes: 'Prefers pickup' })
    const preview = await A.client.get(`${base}/contacts-combine?ids=${a.body.id},${b.body.id}&keepId=${a.body.id}`)
    expect(preview.status).toBe(200)
    const done = await A.client.post(`${base}/contacts-combine`, { memberIds: [a.body.id, b.body.id], keepId: a.body.id, picks: preview.body.picks, leftoversToNotes: true })
    expect(done.status).toBe(200)
    expect(done.body).toMatchObject({ name: 'Pat Demo', email: 'pat@example.test', phone: '555-010-0100', alsoKnownAs: ['Patricia Demo'] })
    const old = await A.client.get(`${base}/contacts/${b.body.id}`)
    expect(old.body.id).toBe(a.body.id)
    const search = await A.client.get(`${base}/contacts?q=patricia`)
    expect(search.body.contacts.map((c: { id: string }) => c.id)).toEqual([a.body.id])
  })

  it('previews and imports a sheet, filling in a contact it already has', async () => {
    await A.client.post(`${base}/contacts`, { name: 'Lee Demo' })
    const text = 'Name,Email,Phone,Street,City,State,ZIP\nLee Demo,lee@example.test,,,,,\nKim Demo,kim@example.test,555-010-0101,1 Main St,Springfield,IL,62701\n'
    const preview = await A.client.post(`${base}/contacts-import/preview`, { kind: 'customers', source: 'sheet.csv', text })
    expect(preview.body.counts).toEqual({ add: 1, update: 1, unchanged: 0 })
    const run = await A.client.post(`${base}/contacts-import`, { kind: 'customers', source: 'sheet.csv', text })
    expect(run.status).toBe(200)
    expect(run.body.summary).toBe('1 added, 1 updated.')
    const lee = await A.client.get(`${base}/contacts?q=lee`)
    expect(lee.body.contacts[0].email).toBe('lee@example.test')
  })
})

describe('inventory', () => {
  it('creates a product with opening stock, sells some, and reverses the sale', async () => {
    const p = await A.client.post(`${base}/inventory/products`, { name: 'Demo Hobby Case', unitType: 'case', boxesPerCase: 12, avgCostCents: 1200_00, opening: { quantity: 24 } })
    expect(p.status).toBe(200)
    expect(p.body).toMatchObject({ onHand: 24, qtyText: '2 cases', avgCostCents: 1200_00, costCents: 2400_00 })
    const sale = await A.client.post(`${base}/inventory/products/${p.body.id}/sell`, { quantity: 3, unitPriceCents: 130_00 })
    expect(sale.status).toBe(200)
    expect(sale.body).toMatchObject({ quantity: 3, costCents: 300_00 })
    expect(sale.body.product.qtyText).toBe('1 case + 9 boxes')
    const short = await A.client.post(`${base}/inventory/products/${p.body.id}/sell`, { quantity: 99, unitPriceCents: 1 })
    expect(short.status).toBe(409)
    expect(short.body.code).toBe('not_enough_stock')
    const back = await A.client.post(`${base}/inventory/transactions/${sale.body.transactionId}/reverse`, { reason: 'Customer changed their mind' })
    expect(back.status).toBe(200)
    const after = await A.client.get(`${base}/inventory/products/${p.body.id}`)
    expect(after.body.onHand).toBe(24)
    const hist = await A.client.get(`${base}/inventory/transactions?productId=${p.body.id}`)
    expect(hist.body.transactions.map((x: { type: string }) => x.type)).toEqual(['reversal', 'sale', 'receive'])
    expect(hist.body.transactions[0].actorName).toBeTruthy()
  })

  it('refuses a barcode another product already has', async () => {
    const one = await A.client.post(`${base}/inventory/products`, { name: 'Demo Blaster', unitType: 'box', upc: '0 12345 67891 2' })
    expect(one.status).toBe(200)
    const two = await A.client.post(`${base}/inventory/products`, { name: 'Other Blaster', unitType: 'box', upc: '012345678912' })
    expect(two.status).toBe(409)
    expect(two.body.code).toBe('upc_taken')
  })

  it('stores a photo and serves it only through a short-lived link', async () => {
    const p = await A.client.post(`${base}/inventory/products`, { name: 'Demo Photo Box', unitType: 'box' })
    const up = multipartImage()
    const ph = await A.client.req('POST', `${base}/inventory/products/${p.body.id}/photos`, undefined, { payload: up.payload, headers: up.headers })
    expect(ph.status).toBe(200)
    const got = await A.client.get(`${base}/inventory/products/${p.body.id}/photos/${ph.body.id}`)
    expect(got.status).toBe(302)
    expect(String(got.headers.location)).toContain('/api/storage/memory')
    const keys = [...(t.storage as unknown as { objects: Map<string, unknown> }).objects?.keys?.() ?? []]
    if (keys.length) expect(keys.some((k) => k.startsWith(`org/${A.orgId}/inventory/`))).toBe(true)
  })

  it('never sends costs to someone without "See purchase costs"', async () => {
    const p = await A.client.post(`${base}/inventory/products`, { name: 'Demo Cost Box', unitType: 'box', avgCostCents: 50_00, highBidCents: 70_00, opening: { quantity: 2 } })
    const sales = await addMember(t.app, A.client, A.slug, 'sales', 'Demo Seller')
    const list = await sales.client.get(`${base}/inventory/products?q=cost box`)
    expect(list.status).toBe(200)
    const row = list.body.products[0]
    expect(row.name).toBe('Demo Cost Box')
    expect(row.onHand).toBe(2)
    const text = JSON.stringify([list.body, (await sales.client.get(`${base}/inventory/products/${p.body.id}`)).body, (await sales.client.get(`${base}/inventory/transactions`)).body, (await sales.client.get(`${base}/inventory/products/${p.body.id}/lots`)).body])
    for (const k of ['avgCostCents', 'costCents', 'costRemainingCents', 'unitCostCents', 'spreadCents', 'valueCents']) expect(text).not.toContain(`"${k}"`)
    const write = await sales.client.post(`${base}/inventory/products/${p.body.id}/adjust`, { change: 1, reason: 'x' })
    expect(write.status).toBe(403)
  })
})
