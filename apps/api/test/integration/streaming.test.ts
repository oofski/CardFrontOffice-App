import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMember, createTestApp, ownerWithWorkspace, setPlan, uniqueSlug, type TestApp } from '../../../../tests/support/harness'
import { costsFor } from '../../src/modules/streaming/common'
import { LEDGER_HEADER, ledgerLine, multipartCsv } from './fixtures/streaming'

/**
 * Streaming end to end: a show logged and edited, products broken on it at
 * FIFO cost through the stock service (and put back when removed), the
 * Whatnot ledger upload (repair, quarantine, carry-back, de-duplication,
 * trash and restore), profit per break and per day, month close, and who
 * may see cost and profit.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof ownerWithWorkspace>>
let base: string
let productId: string
let locationId: string
let showId: string

const upload = async (name: string, lines: string[]) => {
  const up = multipartCsv(name, [LEDGER_HEADER, ...lines].join('\n'))
  return A.client.req('POST', `${base}/streaming/ledger/imports`, undefined, { payload: up.payload, headers: up.headers })
}

const onHand = async (): Promise<number> => {
  const p = await A.client.get(`${base}/inventory/products/${productId}`)
  return p.body.onHand ?? p.body.byLocation.reduce((s: number, l: { quantity: number }) => s + l.quantity, 0)
}

beforeAll(async () => {
  t = await createTestApp()
  A = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('streaming'))
  await setPlan(A.orgId, 'enterprise')
  base = `/api/o/${A.slug}`
  const loc = await A.client.post(`${base}/inventory/locations`, { name: 'Stream Shelf' })
  locationId = loc.body.id
  const p = await A.client.post(`${base}/inventory/products`, { name: 'Demo Hobby Case', unitType: 'case', boxesPerCase: 12, avgCostCents: 120000, opening: { quantity: 24, locationId } })
  expect(p.status).toBe(200)
  productId = p.body.id
})

afterAll(async () => {
  await t.close()
})

describe('shows', () => {
  it('logs a show afterwards on the workspace clock and refuses an overlapping one', async () => {
    const s = await A.client.post(`${base}/streaming/shows`, { title: 'Friday Night Breaks', day: '2026-07-16', start: '19:00', end: '23:30' })
    expect(s.status).toBe(200)
    showId = s.body.id
    expect(s.body.streamDate).toBe('2026-07-16')
    // 19:00 in Chicago in July is 00:00 UTC the next day.
    expect(s.body.startedAt).toBe('2026-07-17T00:00:00.000Z')
    expect(s.body.durationMinutes).toBe(270)
    const clash = await A.client.post(`${base}/streaming/shows`, { day: '2026-07-16', start: '23:00', end: '23:45' })
    expect(clash.status).toBe(409)
    expect(clash.body.message).toContain('overlaps')
    const late = await A.client.post(`${base}/streaming/shows`, { day: '2026-07-14', start: '22:00', end: '01:00' })
    expect(late.status).toBe(200)
    expect(late.body.durationMinutes).toBe(180)
    expect((await A.client.req('DELETE', `${base}/streaming/shows/${late.body.id}`)).status).toBe(200)
  })

  it('goes live once at a time and ends', async () => {
    const live = await A.client.post(`${base}/streaming/shows/live`, { title: 'Live now' })
    expect(live.status).toBe(200)
    expect(live.body.status).toBe('live')
    expect((await A.client.post(`${base}/streaming/shows/live`, {})).status).toBe(409)
    const ov = await A.client.get(`${base}/streaming/overview`)
    expect(ov.body.live.id).toBe(live.body.id)
    const end = await A.client.post(`${base}/streaming/shows/${live.body.id}/end`)
    expect(end.status).toBe(200)
    expect(end.body.status).toBe('ended')
    expect((await A.client.req('DELETE', `${base}/streaming/shows/${live.body.id}`)).status).toBe(200)
  })

  it('keeps crew on shows to plans that have it', async () => {
    const crew = await A.client.patch(`${base}/streaming/shows/${showId}`, { crew: [A.userId] })
    expect(crew.status).toBe(200)
    expect(crew.body.crew[0].userId).toBe(A.userId)
    expect(crew.body.hostUserId).toBe(A.userId)
    await setPlan(A.orgId, 'solo')
    const refused = await A.client.patch(`${base}/streaming/shows/${showId}`, { crew: [A.userId] })
    expect(refused.status).toBe(403)
    await setPlan(A.orgId, 'enterprise')
  })

  it('plans a show and starts it from the plan', async () => {
    const plan = await A.client.post(`${base}/streaming/schedule`, { title: 'Sunday Case Break', day: '2099-01-04', start: '18:30' })
    expect(plan.status).toBe(200)
    expect(plan.body.startTime).toBe('18:30')
    const ov = await A.client.get(`${base}/streaming/overview`)
    expect(ov.body.upcoming.map((p: { id: string }) => p.id)).toContain(plan.body.id)
    expect((await A.client.req('DELETE', `${base}/streaming/schedule/${plan.body.id}`)).status).toBe(200)
  })
})

describe('products broken on a show', () => {
  it('takes them off the shelf at FIFO cost and puts them back when the line is removed', async () => {
    expect(await onHand()).toBe(24)
    const add = await A.client.post(`${base}/streaming/shows/${showId}/items`, { kind: 'break', productId, quantity: 3, locationId, breakNumber: 1 })
    expect(add.status).toBe(200)
    expect(add.body.costCents).toBe(30000)
    expect(add.body.lots.length).toBeGreaterThan(0)
    expect(await onHand()).toBe(21)
    const del = await A.client.req('DELETE', `${base}/streaming/items/${add.body.id}`)
    expect(del.status).toBe(200)
    expect(del.body.restocked).toBe(true)
    expect(await onHand()).toBe(24)
  })

  it('refuses more than the shelf holds', async () => {
    const add = await A.client.post(`${base}/streaming/shows/${showId}/items`, { kind: 'break', productId, quantity: 99, locationId, breakNumber: 2 })
    expect(add.status).toBe(409)
  })

  it('records a break and a giveaway, and keeps the product from being deleted', async () => {
    const b = await A.client.post(`${base}/streaming/shows/${showId}/items`, { kind: 'break', productId, quantity: 1, locationId, breakNumber: 1 })
    expect(b.body.costCents).toBe(10000)
    const g = await A.client.post(`${base}/streaming/shows/${showId}/items`, { kind: 'giveaway', productId, quantity: 1, locationId, recipient: 'viewer one' })
    expect(g.status).toBe(200)
    // A reconciliation typed afterwards takes nothing off the shelf.
    const typed = await A.client.post(`${base}/streaming/shows/${showId}/items`, { kind: 'break', productId, quantity: 6, breakNumber: 3, costFrom: 'price', unitPriceCents: 120000 })
    expect(typed.body.costCents).toBe(60000)
    expect(typed.body.tookStock).toBe(false)
    expect(await onHand()).toBe(22)
    expect((await A.client.req('DELETE', `${base}/streaming/items/${typed.body.id}`)).status).toBe(200)
    const detail = await A.client.get(`${base}/streaming/shows/${showId}`)
    expect(detail.body.items).toHaveLength(2)
    expect(detail.body.show.breakLines).toBe(1)
    expect(detail.body.show.giveawayLines).toBe(1)
    const gone = await A.client.req('DELETE', `${base}/inventory/products/${productId}`)
    expect(gone.status).not.toBe(200)
    expect(JSON.stringify(gone.body)).toContain('show')
    const refuse = await A.client.req('DELETE', `${base}/streaming/shows/${showId}`)
    expect(refuse.status).toBe(409)
  })
})

describe('the Whatnot ledger', () => {
  const week = [
    ledgerLine('Jul 16, 2026, 8:15:00 PM', '$46.53', 'L1', 'O1', 'Earnings for selling a 3x Demo Hobby Box - Break #1 - Kansas City Chiefs', 'SALES'),
    ledgerLine('Jul 16, 2026, 8:20:00 PM', '$20.00', 'L1', 'O2', 'Earnings for selling a 3x Demo Hobby Box - Break #1 - Dallas Cowboys', 'SALES'),
    ledgerLine('Jul 16, 2026, 9:00:00 PM', '$5.00', '', '', 'Tip from a viewer', 'TIP'),
    ledgerLine('Jul 17, 2026, 9:00:00 AM', '($3.50) ', '', 'O1', 'Whatnot platform charge for shipping adjustment', 'ADJUSTMENT'),
    ledgerLine('Jul 18, 2026, 10:00:00 AM', '$100.00', '', '', 'Payout', 'PAYOUT'),
    ledgerLine('Jul 20, 2026, 3:00:00 PM', '$80.00', 'L9', 'O9', 'Earnings for selling a Sample Blaster - Break #2 - Green Bay Packers', 'SALES'),
    // Whatnot writes titles with unescaped quotes; the anchored repair reads them.
    '"Jul 16, 2026, 8:30:00 PM","$10.00","L1","O3","Earnings for selling a 3x Demo "Hobby" Box - Break #1 - Chicago Bears","COMPLETED","SALES","Jul 16, 2026, 8:30:00 PM"',
    ledgerLine('Not a date', '$1.00', '', '', 'x', 'SALES')
  ]
  let importId: string

  it('reads the file, repairs and quarantines lines, and files rows to their show', async () => {
    const res = await upload('week-29.csv', week)
    expect(res.status).toBe(200)
    importId = res.body.id
    expect(res.body.rowsParsed).toBe(8)
    expect(res.body.rowsImported).toBe(7)
    expect(res.body.rowsRepaired).toBe(1)
    expect(res.body.rowsQuarantined).toBe(1)
    expect(res.body.warnings.join(' ')).toContain('quarantined')
    expect(res.body.warnings.join(' ')).toContain('has no show logged')
    const rows = await A.client.get(`${base}/streaming/ledger/rows?sessionId=${showId}`)
    const attr = rows.body.rows.map((r: { attribution: string; bucket: string }) => `${r.bucket}:${r.attribution}`).sort()
    expect(attr).toEqual(['sale:in_window', 'sale:in_window', 'sale:in_window', 'shipping_charge:carried_back', 'tip:in_window'])
    const waiting = await A.client.get(`${base}/streaming/ledger/rows?waiting=1`)
    expect(waiting.body.rows).toHaveLength(1)
    const detail = await A.client.get(`${base}/streaming/ledger/imports/${importId}`)
    expect(detail.body.quarantine[0].reason).toContain('Created Date')
  })

  it('recognises rows it already holds when the same file comes again', async () => {
    const again = await upload('week-29.csv', week)
    expect(again.status).toBe(200)
    expect(again.body.folded).toBe(true)
    expect(again.body.rowsNew).toBe(0)
    const other = await upload('week-29-longer.csv', week.slice(0, 2))
    expect(other.body.rowsNew).toBe(0)
    expect(other.body.rowsDuplicate).toBe(2)
    expect((await A.client.req('DELETE', `${base}/streaming/ledger/imports/${other.body.id}`)).body.rowsRemoved).toBe(0)
  })

  it('refuses a file that is not a ledger', async () => {
    const res = await upload('notes.csv', []).catch(() => null)
    expect(res?.status).toBe(400)
    const up = multipartCsv('other.csv', 'Name,Email\nPat,pat@example.test\n')
    const bad = await A.client.req('POST', `${base}/streaming/ledger/imports`, undefined, { payload: up.payload, headers: up.headers })
    expect(bad.status).toBe(400)
    expect(bad.body.code).toBe('not_a_ledger')
  })

  it('works out profit per break and per day from the ledger and the cost of what was broken', async () => {
    const res = await A.client.get(`${base}/streaming/profit?from=2026-07-01&to=2026-07-31`)
    expect(res.status).toBe(200)
    const day = res.body.days.find((d: { date: string }) => d.date === '2026-07-16')
    // 46.53 + 20.00 + 5.00 + 10.00 - 3.50 in; one box broken and one given away at 100.00 each.
    const inCents = 4653 + 2000 + 500 + 1000 - 350
    expect(day.figures.revenueCents + day.figures.feesCents).toBe(inCents)
    expect(day.figures.cogsCents).toBe(20000)
    expect(day.figures.netProfitCents).toBe(inCents - 20000)
    const b1 = day.breaks.rows.find((r: { breakNumber: number | null }) => r.breakNumber === 1)
    expect(b1.saleCount).toBe(3)
    expect(b1.costSource).toBe('recorded')
    expect(b1.netProfitCents).toBe(4653 + 2000 + 1000 - 10000)
    expect(b1.grossCents).toBeGreaterThan(b1.netCents)
    expect(res.body.waiting.rowCount).toBe(1)
    const csv = await A.client.get(`${base}/streaming/profit/breaks.csv?from=2026-07-01&to=2026-07-31`)
    expect(csv.status).toBe(200)
    expect(String(csv.body)).toContain('Net profit')
  })

  it('files waiting rows once their show is logged', async () => {
    const s = await A.client.post(`${base}/streaming/shows`, { title: 'Monday', day: '2026-07-20', start: '14:00', end: '16:00' })
    expect(s.status).toBe(200)
    expect(s.body.ledgerRowsMoved).toBe(1)
    const waiting = await A.client.get(`${base}/streaming/ledger/rows?waiting=1`)
    expect(waiting.body.rows).toHaveLength(0)
  })

  it('deletes an upload to the trash and restores it', async () => {
    const del = await A.client.req('DELETE', `${base}/streaming/ledger/imports/${importId}`)
    expect(del.status).toBe(200)
    expect(del.body.rowsRemoved).toBe(7)
    expect((await A.client.get(`${base}/streaming/ledger/rows?sessionId=${showId}`)).body.rows).toHaveLength(0)
    const back = await A.client.post(`${base}/streaming/ledger/trash/${del.body.trashId}/restore`)
    expect(back.status).toBe(200)
    expect(back.body.rowsRestored).toBe(7)
    expect((await A.client.get(`${base}/streaming/ledger/rows?sessionId=${showId}`)).body.rows).toHaveLength(5)
    expect((await A.client.post(`${base}/streaming/ledger/trash/${del.body.trashId}/restore`)).status).toBe(409)
  })

  it('checks fee periods', async () => {
    const bad = await A.client.post(`${base}/streaming/fee-periods`, { fromDate: '2026-01-01', toDate: null, commissionPpm: 600000, taxPpm: 0, processingPpm: 0, processingFlatCents: 0 })
    expect(bad.status).toBe(400)
    const ok = await A.client.post(`${base}/streaming/fee-periods`, { fromDate: '2026-01-01', toDate: null, commissionPpm: 70000, taxPpm: 51800, processingPpm: 29000, processingFlatCents: 30 })
    expect(ok.status).toBe(200)
    const clash = await A.client.post(`${base}/streaming/fee-periods`, { fromDate: '2026-06-01', toDate: '2026-06-30', commissionPpm: 70000, taxPpm: 51800, processingPpm: 29000, processingFlatCents: 30 })
    expect(clash.status).toBe(409)
  })
})

describe('month close', () => {
  it('closes a finished month, shows drift after a change, and reopens with a reason', async () => {
    const close = await A.client.post(`${base}/streaming/month-closes`, { month: '2026-07' })
    expect(close.status).toBe(200)
    const view = await A.client.get(`${base}/streaming/month-closes?month=2026-07`)
    expect(view.body.drift.matches).toBe(true)
    const add = await A.client.post(`${base}/streaming/shows/${showId}/items`, { kind: 'break', productId, quantity: 1, locationId, breakNumber: 4 })
    expect(add.status).toBe(200)
    const drift = (await A.client.get(`${base}/streaming/month-closes?month=2026-07`)).body.drift
    expect(drift.matches).toBe(false)
    expect(drift.totalsDelta.cogsCents).toBe(10000)
    expect((await A.client.post(`${base}/streaming/month-closes/${close.body.id}/reopen`, { reason: '' })).status).toBe(400)
    expect((await A.client.post(`${base}/streaming/month-closes/${close.body.id}/reopen`, { reason: 'A box was missed' })).status).toBe(200)
    expect((await A.client.post(`${base}/streaming/month-closes`, { month: '2099-01' })).status).toBe(400)
  })
})

describe('who sees what', () => {
  it('strips cost and profit for someone without costs.view', () => {
    const body = { items: [{ costCents: 100, lots: [{ costCents: 1 }], productName: 'x' }], figures: { netProfitCents: 5, cogsCents: 3, revenueCents: 9 } }
    const hidden = costsFor({ can: () => false } as never, body) as typeof body
    expect(JSON.stringify(hidden)).not.toMatch(/costCents|lots|netProfit|cogs/)
    expect(hidden.figures.revenueCents).toBe(9)
    expect(costsFor({ can: () => true } as never, body)).toEqual(body)
  })

  it('keeps the ledger and profit from people without the P&L, and shows from people without Streaming', async () => {
    const manager = await addMember(t.app, A.client, A.slug, 'manager', 'Demo Manager')
    expect((await manager.client.get(`${base}/streaming/shows/${showId}`)).body.profit).toBeNull()
    expect((await manager.client.get(`${base}/streaming/ledger/imports`)).status).toBe(403)
    expect((await manager.client.get(`${base}/streaming/profit`)).status).toBe(403)
    const packer = await addMember(t.app, A.client, A.slug, 'packer', 'Demo Packer')
    expect((await packer.client.get(`${base}/streaming/shows`)).status).toBe(403)
    const keeper = await addMember(t.app, A.client, A.slug, 'bookkeeper', 'Demo Keeper')
    expect((await keeper.client.get(`${base}/streaming/profit`)).status).toBe(200)
    expect((await keeper.client.get(`${base}/streaming/shows`)).status).toBe(403)
  })

  it('gives the planner its history', async () => {
    const res = await A.client.get(`${base}/streaming/planner?from=2026-07-01&to=2026-07-31`)
    expect(res.status).toBe(200)
    const p = res.body.products.find((x: { productId: string }) => x.productId === productId)
    expect(p.perBoxCents).toBe(10000)
    expect(p.boxesAvailable).toBeGreaterThan(0)
  })
})
