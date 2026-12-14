import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMember, createTestApp, ownerWithWorkspace, setPlan, uniqueSlug, type Client, type TestApp } from '../../../../tests/support/harness'
import { demoSlipPdf, multipart, tinyPng } from '../../../../tests/support/slipPdf'

/**
 * Shipping, end to end through the API: a real slip PDF in, the bench steps,
 * the pick and pack hand-off, photos, tracking, a corrected copy, finishing a
 * show, the Team-only features, and the supply arithmetic.
 */

let t: TestApp

beforeAll(async () => {
  t = await createTestApp()
})

afterAll(async () => {
  await t.close()
})

interface Shop {
  owner: Awaited<ReturnType<typeof ownerWithWorkspace>>
  packer: Awaited<ReturnType<typeof addMember>>
  slug: string
  base: string
}

async function shop(plan = 'enterprise'): Promise<Shop> {
  const owner = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('ship'))
  await setPlan(owner.orgId, 'enterprise')
  const packer = await addMember(t.app, owner.client, owner.slug, 'packer', 'Pat Packer')
  if (plan !== 'enterprise') await setPlan(owner.orgId, plan)
  return { owner, packer, slug: owner.slug, base: `/api/o/${owner.slug}/shipping` }
}

async function upload(client: Client, s: Shop, pdf: Buffer, fields: Record<string, string> = {}) {
  const m = multipart([{ name: 'demo-slips.pdf', type: 'application/pdf', data: pdf }], { eventDate: '2026-03-14', sport: 'nfl', ...fields })
  return client.req('POST', `${s.base}/imports`, undefined, { payload: m.payload, headers: m.headers })
}

async function photo(client: Client, s: Shop, shipmentId: string, kind: string, data = tinyPng()) {
  const m = multipart([{ name: 'p.png', type: 'image/png', data }], { kind }, 'file')
  return client.req('POST', `${s.base}/orders/${shipmentId}/photos`, undefined, { payload: m.payload, headers: m.headers })
}

async function orders(s: Shop) {
  const r = await s.owner.client.get(`${s.base}/orders?all=1`)
  expect(r.status).toBe(200)
  return r.body.orders as Array<Record<string, any>>
}

async function breaks(s: Shop) {
  const r = await s.owner.client.get(`${s.base}/breaks?all=1`)
  expect(r.status).toBe(200)
  return r.body.breaks as Array<Record<string, any>>
}

/** Steps 1 to 3 on every break, as the owner. */
async function finishBench(s: Shop) {
  for (const b of await breaks(s)) {
    expect((await s.owner.client.post(`${s.base}/breaks/${b.id}/step`, { step: 'sleeve', done: true })).status).toBe(200)
    expect((await s.owner.client.post(`${s.base}/breaks/${b.id}/step`, { step: 'sort', done: true })).status).toBe(200)
    expect((await s.owner.client.post(`${s.base}/breaks/${b.id}/bag-all`, { bagged: true })).status).toBe(200)
  }
}

describe('packing-slip upload', () => {
  it('reads a real PDF into breaks, buyers, cards and packages, in cents', async () => {
    const s = await shop()
    const res = await upload(s.owner.client, s, demoSlipPdf('11'))
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.counts).toEqual({ customers: 2, breaks: 2, teamSlots: 7, shipments: 2, warnings: 0, giveaways: 1, cardValueCents: 8151 })

    const rows = await orders(s)
    expect(rows.map((o) => [o.customer.handle, o.customer.isNew, o.cardCount, o.valueCents, o.weightTenthsOz, o.trackingNumber, o.stage])).toEqual([
      ['demo_buyer_one', true, 5, 5201, 45, '9400100000000000001101', 'to_pick'],
      ['demo_buyer_two', false, 2, 2950, 30, '9400100000000000001102', 'to_pick']
    ])
    // A shared spot splits its price, the odd cent to the first team.
    const one = rows[0]!
    const spot = one.breaks.find((b: any) => b.breakLabel === '1').teams
    expect(spot.map((x: any) => [x.teamName, x.priceCents])).toEqual([
      ['Chicago Bears', 1200],
      ['Green Bay Packers', 1251],
      ['Detroit Lions', 1250]
    ])

    const floor = (await s.owner.client.get(`${s.base}/floor`)).body
    expect(floor.totals).toMatchObject({ packages: 2, cards: 7, valueCents: 8151, looseCards: 1 })
    expect(floor.activeShowId).toBe(res.body.showIds[0])

    // The slip is kept and served by a short-lived signed link only.
    const slip = await s.owner.client.get(`${s.base}/shows/${res.body.showIds[0]}/slip`)
    expect(slip.status).toBe(200)
    expect(slip.body.url).toMatch(/^\/api\/storage\/memory\?key=org%2F/)
    expect(decodeURIComponent(slip.body.url)).toContain(`org/${s.owner.orgId}/shipping/slips/`)
    const file = await s.owner.client.get(slip.body.url)
    expect(file.status).toBe(200)
  })

  it('refuses a file that is not a PDF, a second copy of the same slip, and a packer', async () => {
    const s = await shop()
    const notPdf = await upload(s.owner.client, s, Buffer.from('hello, not a pdf'))
    expect(notPdf.status).toBe(400)
    expect((await upload(s.owner.client, s, demoSlipPdf('12'))).status).toBe(200)
    const again = await upload(s.owner.client, s, demoSlipPdf('12'))
    expect(again.status).toBe(400)
    expect(again.body.code).toBe('duplicate_upload')
    expect((await upload(s.packer.client, s, demoSlipPdf('13'))).status).toBe(403)
  })

  it('flags what it could not read for a person to check, and a packer can clear the flag', async () => {
    const s = await shop()
    expect((await upload(s.owner.client, s, demoSlipPdf('14', true))).status).toBe(200)
    const flags = (await s.packer.client.get(`${s.base}/warnings`)).body
    expect(flags).toHaveLength(1)
    expect(flags[0].message).toContain('Gotham Rockets')
    const cleared = await s.packer.client.patch(`${s.base}/warnings/${flags[0].id}`, { status: 'handled', note: 'Checked the paper' })
    expect(cleared.status).toBe(200)
    const after = (await s.owner.client.get(`${s.base}/warnings`)).body
    expect(after[0]).toMatchObject({ status: 'handled', note: 'Checked the paper', handledBy: 'Pat Packer' })
  })
})

describe('the bench steps', () => {
  it('holds bagging until the break is sleeved and sorted, and unticking sleeve clears sort', async () => {
    const s = await shop()
    await upload(s.owner.client, s, demoSlipPdf('21'))
    const [b1] = await breaks(s)
    const detail = (await s.packer.client.get(`${s.base}/breaks/${b1!.id}`)).body
    const slot = detail.slots[0]

    const early = await s.packer.client.post(`${s.base}/slots/${slot.id}/bag`, { bagged: true })
    expect(early.status).toBe(400)
    expect(early.body.code).toBe('step_locked')
    expect((await s.packer.client.post(`${s.base}/breaks/${b1!.id}/step`, { step: 'sort', done: true })).status).toBe(400)

    expect((await s.packer.client.post(`${s.base}/breaks/${b1!.id}/step`, { step: 'sleeve', done: true })).status).toBe(200)
    expect((await s.packer.client.post(`${s.base}/breaks/${b1!.id}/step`, { step: 'sort', done: true })).status).toBe(200)
    expect((await s.packer.client.post(`${s.base}/slots/${slot.id}/bag`, { bagged: true })).status).toBe(200)
    let now = (await s.packer.client.get(`${s.base}/breaks/${b1!.id}`)).body
    expect(now.break.status).toBe('picking')
    expect(now.break.ready).toBe(false)

    // Bag all also bags the teams nobody bought, which is what makes the break done.
    expect((await s.packer.client.post(`${s.base}/breaks/${b1!.id}/bag-all`, { bagged: true })).status).toBe(200)
    now = (await s.packer.client.get(`${s.base}/breaks/${b1!.id}`)).body
    expect(now.break.ready).toBe(true)
    expect(now.break.baggedCards).toBe(now.break.cards)

    expect((await s.packer.client.post(`${s.base}/breaks/${b1!.id}/step`, { step: 'sleeve', done: false })).status).toBe(200)
    now = (await s.packer.client.get(`${s.base}/breaks/${b1!.id}`)).body
    expect(now.break.sleevedAt).toBeNull()
    expect(now.break.sortedAt).toBeNull()
    expect(now.break.ready).toBe(false)

    // A lead's clear un-bags the break and puts it back to pending.
    expect((await s.packer.client.post(`${s.base}/breaks/${b1!.id}/clear`, {})).status).toBe(403)
    expect((await s.owner.client.post(`${s.base}/breaks/${b1!.id}/clear`, {})).status).toBe(200)
    now = (await s.owner.client.get(`${s.base}/breaks/${b1!.id}`)).body
    expect(now.break.status).toBe('pending')
    expect(now.break.baggedCards).toBe(0)
  })
})

describe('the pick and pack hand-off', () => {
  it('walks pick, hand-off, pack, back and send back across two benches', async () => {
    const s = await shop()
    await upload(s.owner.client, s, demoSlipPdf('31'))
    const [one, two] = await orders(s)

    // The Orders tab's pick-all waits for the break steps.
    const early = await s.packer.client.post(`${s.base}/orders/${one!.id}/pick-all`, { picked: true })
    expect(early.status).toBe(400)
    expect(early.body.code).toBe('bench_not_done')

    // Nothing happens at a bench until someone says who is there.
    const pick = { station: 'bench-pick-0001' }
    expect((await s.packer.client.post(`${s.base}/bench/next`, pick)).status).toBe(400)
    let board = (await s.packer.client.post(`${s.base}/bench/start`, { ...pick, role: 'pick' })).body
    expect(board.session).toMatchObject({ role: 'pick', operatorName: 'Pat Packer' })
    board = (await s.packer.client.post(`${s.base}/bench/next`, pick)).body
    expect(board.current.order.id).toBe(one!.id)

    // The bench's "Picked · next order" hands the package over and takes the next one.
    const picked = await s.packer.client.post(`${s.base}/orders/${one!.id}/bench-picked`, pick)
    expect(picked.status, JSON.stringify(picked.body)).toBe(200)
    expect(picked.body.cardsTicked).toBe(5)
    expect(picked.body.board.current.order.id).toBe(two!.id)
    expect(picked.body.board.packQueue).toBe(1)

    // A packing bench takes the oldest hand-off, and is stopped until the breaks are done.
    const pack = { station: 'bench-pack-0001' }
    expect((await s.owner.client.post(`${s.base}/bench/start`, { ...pack, role: 'pack' })).status).toBe(200)
    board = (await s.owner.client.post(`${s.base}/bench/next`, pack)).body
    expect(board.current.order.id).toBe(one!.id)
    const blocked = await s.owner.client.post(`${s.base}/orders/${one!.id}/bench-packed`, pack)
    expect(blocked.status).toBe(400)
    expect(blocked.body.code).toBe('bench_not_done')

    await finishBench(s)
    const packed = await s.owner.client.post(`${s.base}/orders/${one!.id}/bench-packed`, pack)
    expect(packed.status, JSON.stringify(packed.body)).toBe(200)
    expect(packed.body.progress).toMatchObject({ total: 2, packed: 1 })
    let row = (await orders(s)).find((o) => o.id === one!.id)!
    expect(row.stage).toBe('put_together')
    expect(row.packedByName).toBeTruthy()

    // Back re-opens the last box this bench packed.
    const back = await s.owner.client.post(`${s.base}/bench/back`, pack)
    expect(back.status, JSON.stringify(back.body)).toBe(200)
    expect(back.body.current.order.id).toBe(one!.id)
    row = (await orders(s)).find((o) => o.id === one!.id)!
    expect(row.stage).toBe('to_pick')
    expect(row.packedAt).toBeNull()

    // Send back returns it to the picking run with the reason.
    const sent = await s.owner.client.post(`${s.base}/orders/${one!.id}/send-back`, { ...pack, reason: 'Wrong card' })
    expect(sent.status, JSON.stringify(sent.body)).toBe(200)
    expect(sent.body.current).toBeNull()
    expect(sent.body.packQueue).toBe(0)

    // The picker finishes buyer two, and buyer one comes back round with the reason on it.
    const next = await s.packer.client.post(`${s.base}/orders/${two!.id}/bench-picked`, pick)
    expect(next.status).toBe(200)
    expect(next.body.board.current.order.id).toBe(one!.id)
    expect(next.body.board.current.sentBackReason).toBe('Wrong card')

    // Ending the bench lets go of what it held.
    const ended = await s.packer.client.post(`${s.base}/bench/end`, pick)
    expect(ended.body.session).toBeNull()
    expect(ended.body.current).toBeNull()
  })

  it('asks for pack photos when the workspace wants them, or a written reason', async () => {
    const s = await shop()
    await upload(s.owner.client, s, demoSlipPdf('32'))
    await finishBench(s)
    const [one, two] = await orders(s)
    expect((await s.packer.client.patch(`${s.base}/settings`, { photosRequired: true })).status).toBe(403)
    expect((await s.owner.client.patch(`${s.base}/settings`, { photosRequired: true })).status).toBe(200)

    const pick = { station: 'bench-pick-0002' }
    await s.packer.client.post(`${s.base}/bench/start`, { ...pick, role: 'pick' })
    await s.packer.client.post(`${s.base}/bench/next`, pick)
    await s.packer.client.post(`${s.base}/orders/${one!.id}/bench-picked`, pick)
    await s.packer.client.post(`${s.base}/orders/${two!.id}/bench-picked`, pick)

    const pack = { station: 'bench-pack-0002' }
    await s.packer.client.post(`${s.base}/bench/start`, { ...pack, role: 'pack' })
    await s.packer.client.post(`${s.base}/bench/next`, pack)
    const refused = await s.packer.client.post(`${s.base}/orders/${one!.id}/bench-packed`, pack)
    expect(refused.status).toBe(400)
    expect(refused.body.code).toBe('photos_needed')

    // Photos: images only, one products photo, then box photos.
    const notImage = await photo(s.packer.client, s, one!.id, 'products', Buffer.from('not an image'))
    expect(notImage.status).toBe(400)
    expect(notImage.body.code).toBe('bad_type')
    expect((await photo(s.packer.client, s, one!.id, 'products')).status).toBe(200)
    const second = await photo(s.packer.client, s, one!.id, 'products')
    expect(second.status).toBe(400)
    expect(second.body.code).toBe('photo_limit')
    const withBox = await photo(s.packer.client, s, one!.id, 'box')
    expect(withBox.status).toBe(200)
    expect(withBox.body.photos.map((p: any) => p.kind)).toEqual(['products', 'box'])
    const key = decodeURIComponent(withBox.body.photos[0].url)
    expect(key).toContain(`org/${s.owner.orgId}/shipping/photos/${one!.id}/`)
    expect((await s.packer.client.get(withBox.body.photos[0].url)).status).toBe(200)

    const ok = await s.packer.client.post(`${s.base}/orders/${one!.id}/bench-packed`, pack)
    expect(ok.status, JSON.stringify(ok.body)).toBe(200)
    expect(ok.body.current.order.id).toBe(two!.id)

    // No photos, but a reason: packed, and the reason is kept on the package.
    const reasoned = await s.packer.client.post(`${s.base}/orders/${two!.id}/bench-packed`, { ...pack, photoOverride: 'Camera battery flat' })
    expect(reasoned.status).toBe(200)
    expect(reasoned.body.allDone).toBe(true)
    const row = (await orders(s)).find((o) => o.id === two!.id)!
    expect(row.photoOverride).toBe('Camera battery flat')

    // Removing a photo removes the file too.
    const removed = await s.packer.client.delete(`${s.base}/photos/${withBox.body.photos[1].id}`)
    expect(removed.status).toBe(200)
    expect(removed.body.photos).toHaveLength(1)
    const boxKey = decodeURIComponent(withBox.body.photos[1].url).match(/key=([^&]+)/)![1]!
    expect(t.storage.has(boxKey)).toBe(false)
  })
})

describe('tracking and status', () => {
  it('lets a packer write notes but not tracking, and a tracking file never undoes a status set by hand', async () => {
    const s = await shop()
    await upload(s.owner.client, s, demoSlipPdf('41'))
    const [one, two] = await orders(s)
    expect((await s.packer.client.patch(`${s.base}/orders/${one!.id}`, { trackingNumber: '9400111122223333444455' })).status).toBe(403)
    expect((await s.packer.client.patch(`${s.base}/orders/${one!.id}`, { notes: 'Fragile slab' })).status).toBe(200)
    expect((await s.packer.client.post(`${s.base}/orders/${one!.id}/stage`, { stage: 'sent' })).status).toBe(403)

    const weight = await s.owner.client.patch(`${s.base}/orders/${one!.id}`, { weightOz: '5.5', carrier: 'USPS' })
    expect(weight.status).toBe(200)
    expect(weight.body.order.weightTenthsOz).toBe(55)
    expect((await s.owner.client.patch(`${s.base}/orders/${one!.id}`, { weightOz: 'heavy' })).status).toBe(400)
    expect((await s.owner.client.patch(`${s.base}/orders/${one!.id}`, { statusCode: 'delivered' })).status).toBe(200)

    const file = ['Tracking,Status', `${one!.trackingNumber},In Transit`, `${two!.trackingNumber},Accepted at USPS facility`, '9400999999999999999999,Delivered'].join('\n')
    const res = await s.owner.client.post(`${s.base}/tracking-file`, { text: file })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ updated: 1, skipped: 1, unmatched: ['9400999999999999999999'] })
    const rows = await orders(s)
    expect(rows.find((o) => o.id === one!.id)!.statusCode).toBe('delivered')
    expect(rows.find((o) => o.id === two!.id)!.statusCode).toBe('in_transit')
    expect(rows.find((o) => o.id === two!.id)!.stage).toBe('sent')
    expect(rows.find((o) => o.id === one!.id)!.notes).toBe('Fragile slab')

    // The carrier's batch links, 35 numbers to a link.
    const batches = (await s.packer.client.get(`${s.base}/batch-urls`)).body
    expect(batches).toHaveLength(1)
  })
})

describe('a corrected copy and finishing a show', () => {
  it('keeps the show id and the work done when a corrected slip replaces it', async () => {
    const s = await shop()
    const first = await upload(s.owner.client, s, demoSlipPdf('51'))
    const showId = first.body.showIds[0]
    await finishBench(s)
    const [one] = await orders(s)
    await s.owner.client.patch(`${s.base}/orders/${one!.id}`, { notes: 'Ship with the slab' })
    const before = await breaks(s)

    const fixed = await upload(s.owner.client, s, demoSlipPdf('51', true), { replaceShowId: showId })
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200)
    expect(fixed.body.showIds).toEqual([showId])
    expect(fixed.body.carriedForward).toBe(true)

    const after = await breaks(s)
    expect(after.map((b) => b.id)).toEqual(before.map((b) => b.id))
    // Bags carry over; steps 1 and 2 are asked for again, since the slip changed.
    expect(after[0]!.baggedCards).toBe(before[0]!.baggedCards)
    expect(after[0]!.sleevedAt).toBeNull()
    const rows = await orders(s)
    expect(rows.find((o) => o.id === one!.id)!.notes).toBe('Ship with the slab')
    expect(rows.reduce((n, o) => n + o.cardCount, 0)).toBe(8)
    expect((await s.owner.client.get(`${s.base}/warnings`)).body).toHaveLength(1)
  })

  it('saves a report when a show is finished, then takes the show and its slip off the floor', async () => {
    const s = await shop()
    const up = await upload(s.owner.client, s, demoSlipPdf('52'))
    const showId = up.body.showIds[0]
    const slip = (await s.owner.client.get(`${s.base}/shows/${showId}/slip`)).body
    const slipKey = decodeURIComponent(slip.url).match(/key=([^&]+)/)![1]!
    expect(t.storage.has(slipKey)).toBe(true)

    expect((await s.packer.client.post(`${s.base}/shows/${showId}/finish`, {})).status).toBe(403)
    const done = await s.owner.client.post(`${s.base}/shows/${showId}/finish`, {})
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(done.body).toMatchObject({ packagesRemoved: 2, packagesNotOut: 2, next: null })
    expect(t.storage.has(slipKey)).toBe(false)
    expect((await s.owner.client.get(`${s.base}/floor`)).body.hasDataset).toBe(false)

    const snaps = (await s.packer.client.get(`${s.base}/snapshots`)).body
    expect(snaps).toHaveLength(1)
    const full = (await s.owner.client.get(`${s.base}/snapshots/${done.body.snapshotId}`)).body
    expect(full.payload.orders).toHaveLength(2)
    expect(full.payload.sales.revenueCents).toBe(8151)
    // A packer sees the packages in a report, not the money.
    const forPacker = (await s.packer.client.get(`${s.base}/snapshots/${done.body.snapshotId}`)).body
    expect(forPacker.payload.sales).toBeNull()
    const csv = await s.owner.client.get(`${s.base}/snapshots/${done.body.snapshotId}/csv`)
    expect(csv.status).toBe(200)
    expect(String(csv.headers['content-type'])).toContain('text/csv')

    // The calendar shows the report on the show's day.
    const cal = (await s.packer.client.get(`${s.base}/calendar?month=2026-03`)).body
    expect(cal.days).toEqual([{ date: '2026-03-14', items: [expect.objectContaining({ kind: 'report', packages: 2, valueCents: 8151 })] }])
  })

  it('exports CSVs with money as decimals, for people who manage shipping', async () => {
    const s = await shop()
    await upload(s.owner.client, s, demoSlipPdf('53'))
    expect((await s.packer.client.get(`${s.base}/export?kind=orders&all=1`)).status).toBe(403)
    const sales = await s.owner.client.get(`${s.base}/export?kind=sales&all=1`)
    expect(sales.status).toBe(200)
    expect(String(sales.body)).toContain('TOTAL,7,6,1,2,81.51')
    expect((await s.owner.client.get(`${s.base}/export?kind=nonsense`)).status).toBe(400)
    const summary = (await s.owner.client.get(`${s.base}/sales?all=1`)).body.sales
    expect(summary).toMatchObject({ revenueCents: 8151, cardCount: 7, paidCardCount: 6, giveawayCount: 1, customerCount: 2 })
  })
})

describe('Team features', () => {
  it('keeps the crew handout and shared bench accounts to plans that include them', async () => {
    const s = await shop('solo')
    await upload(s.owner.client, s, demoSlipPdf('61'))
    const crew = await s.owner.client.get(`${s.base}/crew`)
    expect(crew.status).toBe(403)
    expect(crew.body.code).toBe('not_in_plan')
    const asOther = await s.owner.client.post(`${s.base}/bench/start`, { station: 'shared-bench-01', role: 'pick', operatorId: s.packer.userId })
    expect(asOther.status).toBe(403)
    // Working the bench as yourself needs no Team plan.
    expect((await s.owner.client.post(`${s.base}/bench/start`, { station: 'shared-bench-01', role: 'pick' })).status).toBe(200)

    await setPlan(s.owner.orgId, 'team')
    const shared = await s.owner.client.post(`${s.base}/bench/start`, { station: 'shared-bench-01', role: 'pick', operatorId: s.packer.userId })
    expect(shared.status).toBe(200)
    expect(shared.body.session.operatorName).toBe('Pat Packer')
    expect(shared.body.roster.map((m: any) => m.name)).toContain('Pat Packer')
    const pickedBy = await s.owner.client.post(`${s.base}/bench/next`, { station: 'shared-bench-01' })
    const sid = pickedBy.body.current.order.id
    expect((await s.owner.client.post(`${s.base}/orders/${sid}/bench-picked`, { station: 'shared-bench-01' })).status).toBe(200)
    const row = (await orders(s)).find((o) => o.id === sid)!
    expect(row.breaks[0].teams[0].pickedBy).toBe(s.packer.userId)

    const [b1] = await breaks(s)
    expect((await s.packer.client.post(`${s.base}/breaks/${b1!.id}/crew`, { userId: s.packer.userId })).status).toBe(403)
    const given = await s.owner.client.post(`${s.base}/breaks/${b1!.id}/crew`, { userId: s.packer.userId, note: 'Start here' })
    expect(given.status).toBe(200)
    const sheet = (await s.packer.client.get(`${s.base}/crew`)).body
    expect(sheet.assignments).toEqual([expect.objectContaining({ breakId: b1!.id, name: 'Pat Packer', note: 'Start here' })])
    expect(sheet.unassignedBreaks).toBe(1)
    expect(sheet.breaks[0].valueCents).toBeNull()
    expect((await s.owner.client.delete(`${s.base}/crew/${given.body.id}`)).status).toBe(200)
  })
})

describe('supplies', () => {
  it('stocks, averages cost in whole cents, refuses to go negative, and receives orders', async () => {
    const s = await shop()
    await upload(s.owner.client, s, demoSlipPdf('81'))
    const created = await s.owner.client.post(`${s.base}/supplies`, { name: 'Bubble mailers', shipRole: 'bubble_mailer', reorderPoint: 50 })
    expect(created.status).toBe(200)
    const id = created.body.id
    expect((await s.packer.client.post(`${s.base}/supplies`, { name: 'Sleeves' })).status).toBe(403)

    let sup = (await s.owner.client.post(`${s.base}/supplies/${id}/purchase`, { units: 2, itemsPerUnit: 50, totalCents: 2400 })).body
    expect(sup).toMatchObject({ quantity: 100, unitCostCents: 24, low: false })
    sup = (await s.owner.client.post(`${s.base}/supplies/${id}/purchase`, { units: 1, itemsPerUnit: 100, totalCents: 3000 })).body
    expect(sup).toMatchObject({ quantity: 200, unitCostCents: 27, stockValueCents: 5400 })

    const tooMany = await s.packer.client.post(`${s.base}/supplies/${id}/use`, { quantity: 250 })
    expect(tooMany.status).toBe(400)
    sup = (await s.packer.client.post(`${s.base}/supplies/${id}/use`, { quantity: 160 })).body
    expect(sup).toMatchObject({ quantity: 40, low: true })
    expect((await s.owner.client.post(`${s.base}/supplies/${id}/adjust`, { quantityChange: -41 })).status).toBe(400)
    sup = (await s.owner.client.post(`${s.base}/supplies/${id}/adjust`, { quantityChange: -40 })).body
    expect(sup.quantity).toBe(0)

    const order = await s.owner.client.post(`${s.base}/supply-orders`, { supplyId: id, units: 1, itemsPerUnit: 100, totalCents: 2000 })
    expect(order.status).toBe(200)
    expect((await s.owner.client.post(`${s.base}/supply-orders/${order.body.id}/status`, { status: 'in_transit' })).status).toBe(200)
    expect((await s.owner.client.post(`${s.base}/supply-orders/${order.body.id}/status`, { status: 'delivered' })).status).toBe(200)
    expect((await s.owner.client.post(`${s.base}/supply-orders/${order.body.id}/status`, { status: 'cancelled' })).status).toBe(400)
    const list = (await s.owner.client.get(`${s.base}/supplies`)).body
    expect(list.supplies[0]).toMatchObject({ quantity: 100, unitCostCents: 20 })
    expect(list.transactions.map((x: any) => x.type).sort()).toEqual(['adjust', 'purchase', 'purchase', 'purchase', 'use'])
    expect(list.stats.spendThisMonthCents).toBe(7400)
    const forPacker = (await s.packer.client.get(`${s.base}/supplies`)).body
    expect(forPacker.supplies[0].unitCostCents).toBeNull()

    // What tonight's floor needs: a label per pack, two mailers per package with cards.
    const plan = (await s.owner.client.get(`${s.base}/supply-plan`)).body
    expect(plan.plan.packs).toBe(64)
    const mailers = plan.costed.lines.find((l: any) => l.role === 'bubble_mailer')
    expect(mailers).toMatchObject({ quantity: 4, onHand: 100, unitCostCents: 20, lineCostCents: 80, shortBy: 0 })
    expect(plan.costed.unmappedRoles).toContain('team_bag')
    expect((await s.packer.client.get(`${s.base}/supply-plan`)).body.costed).toBeNull()
  })
})
