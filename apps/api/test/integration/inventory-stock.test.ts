import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { inventoryLots, inventoryProducts, inventorySerials, inventoryStock, inventoryTransactions, inventoryTxnLots, stockLocations, withOrg, type OrgTx } from '../../../../packages/db/src/platform'
import { createTestApp, ownerWithWorkspace, setPlan, uniqueSlug, type TestApp } from '../../../../tests/support/harness'
import {
  adjustStock,
  consumeStock,
  defaultLocationId,
  onHand,
  onStockLanded,
  openCase,
  receiveStock,
  reverseTransaction,
  setCount,
  transferStock
} from '../../src/modules/inventory/stock'

/**
 * THE STOCK SERVICES, against a real database: FIFO cost layers, exact cents,
 * sealed cases and loose boxes, refusing to run short, exact reversals, moves
 * between locations, and that one workspace can never touch another's stock.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof ownerWithWorkspace>>
let B: Awaited<ReturnType<typeof ownerWithWorkspace>>

beforeAll(async () => {
  t = await createTestApp()
  A = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('stock-a'))
  B = await ownerWithWorkspace(t.app, 'Sample Wholesale', uniqueSlug('stock-b'))
  await setPlan(A.orgId, 'enterprise')
  await setPlan(B.orgId, 'enterprise')
})

afterAll(async () => {
  await t.close()
})

const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => withOrg(t.db, { orgId: A.orgId, userId: A.userId, impersonatorId: null }, fn)
const inB = <T>(fn: (tx: OrgTx) => Promise<T>) => withOrg(t.db, { orgId: B.orgId, userId: B.userId, impersonatorId: null }, fn)

async function product(fields: Partial<typeof inventoryProducts.$inferInsert> & { name: string }): Promise<string> {
  return inA(async (tx) => {
    const [p] = await tx.insert(inventoryProducts).values({ orgId: A.orgId, unitType: 'box', ...fields }).returning({ id: inventoryProducts.id })
    return p!.id
  })
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'ok'
  } catch (e) {
    return (e as { code?: string }).code ?? String(e)
  }
}

describe('receive and consume (FIFO, exact cents)', () => {
  it('takes the oldest layer first and costs exactly the layers taken', async () => {
    const id = await product({ name: 'Demo Hobby Box' })
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 3, unitCostCents: 10_00, sourceKind: 'manual', sourceId: null }))
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 2, unitCostCents: 15_00, sourceKind: 'manual', sourceId: null }))
    const used = await inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 4, sourceKind: 'test', sourceId: null, reason: 'Opened on a break' }))
    expect(used.costCents).toBe(3 * 10_00 + 15_00)
    expect(used.lots.map((l) => [l.quantity, l.unitCostCents])).toEqual([
      [3, 10_00],
      [1, 15_00]
    ])
    const left = await inA((tx) => onHand(tx, A.orgId, id))
    expect(left).toEqual({ quantity: 1, looseUnits: 0, costCents: 15_00 })
    const [p] = await inA((tx) => tx.select().from(inventoryProducts).where(eq(inventoryProducts.id, id)))
    expect(p!.avgCostCents).toBe(15_00)
  })

  it('splits a total cost across units without losing a cent', async () => {
    const id = await product({ name: 'Demo Blaster' })
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 3, totalCostCents: 10_00, sourceKind: 'manual', sourceId: null }))
    let total = 0
    for (let i = 0; i < 3; i++) total += (await inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 1, sourceKind: 'test', sourceId: null, reason: 'one' }))).costCents
    expect(total).toBe(10_00)
    expect(await inA((tx) => onHand(tx, A.orgId, id))).toEqual({ quantity: 0, looseUnits: 0, costCents: 0 })
  })

  it('refuses to run short by default, and takes what is there when asked', async () => {
    const id = await product({ name: 'Demo Mega Box' })
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 2, unitCostCents: 5_00, sourceKind: 'manual', sourceId: null }))
    expect(await code(inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 5, sourceKind: 'test', sourceId: null, reason: 'too many' })))).toBe('not_enough_stock')
    expect((await inA((tx) => onHand(tx, A.orgId, id))).quantity).toBe(2)
    const some = await inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 5, sourceKind: 'test', sourceId: null, reason: 'what is there', ifShort: 'take_available' }))
    expect(some).toMatchObject({ quantity: 2, short: 3, costCents: 10_00 })
    const none = await inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 1, sourceKind: 'test', sourceId: null, reason: 'empty', ifShort: 'take_available' }))
    expect(none).toMatchObject({ transactionId: null, quantity: 0, short: 1 })
  })

  it('values a receipt with no cost at the product average', async () => {
    const id = await product({ name: 'Demo Cello Box', avgCostCents: 7_00 })
    const r = await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 2, sourceKind: 'manual', sourceId: null }))
    expect(r.costCents).toBe(14_00)
  })
})

describe('reversals', () => {
  it('puts a consumption back on the exact layers, once', async () => {
    const id = await product({ name: 'Demo Jumbo Box' })
    const r1 = await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 2, unitCostCents: 20_00, sourceKind: 'manual', sourceId: null }))
    const r2 = await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 2, unitCostCents: 30_00, sourceKind: 'manual', sourceId: null }))
    const used = await inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 3, sourceKind: 'test', sourceId: null, reason: 'sold' }))
    expect(used.costCents).toBe(70_00)
    await inA((tx) => reverseTransaction(tx, A.orgId, { transactionId: used.transactionId!, reason: 'Sale cancelled' }))
    const lots = await inA((tx) => tx.select().from(inventoryLots).where(eq(inventoryLots.productId, id)))
    const byId = new Map(lots.map((l) => [l.id, l]))
    expect(byId.get(r1.lotId)).toMatchObject({ qtyRemaining: 2, costRemainingCents: 40_00 })
    expect(byId.get(r2.lotId)).toMatchObject({ qtyRemaining: 2, costRemainingCents: 60_00 })
    expect((await inA((tx) => onHand(tx, A.orgId, id))).quantity).toBe(4)
    expect(await code(inA((tx) => reverseTransaction(tx, A.orgId, { transactionId: used.transactionId!, reason: 'again' })))).toBe('already_reversed')
    const [orig] = await inA((tx) => tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.id, used.transactionId!)))
    expect(orig!.reversedById).toBeTruthy()
    expect(await code(inA((tx) => reverseTransaction(tx, A.orgId, { transactionId: orig!.reversedById!, reason: 'undo the undo' })))).toBe('not_reversible')
  })

  it('undoes a receipt only while all of it is still on the shelf', async () => {
    const id = await product({ name: 'Demo Fat Pack' })
    const r = await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 3, unitCostCents: 4_00, sourceKind: 'manual', sourceId: null }))
    await inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 1, sourceKind: 'test', sourceId: null, reason: 'one gone' }))
    expect(await code(inA((tx) => reverseTransaction(tx, A.orgId, { transactionId: r.transactionId, reason: 'wrong product' })))).toBe('already_used')
    const r2 = await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 5, unitCostCents: 1_00, sourceKind: 'manual', sourceId: null }))
    await inA((tx) => reverseTransaction(tx, A.orgId, { transactionId: r2.transactionId, reason: 'typed twice' }))
    expect(await inA((tx) => onHand(tx, A.orgId, id))).toEqual({ quantity: 2, looseUnits: 0, costCents: 8_00 })
  })
})

describe('cases and loose boxes', () => {
  it('takes whole cases sealed, opens the oldest case for odd boxes, and numbers each case and box', async () => {
    const id = await product({ name: 'Demo Hobby Case', unitType: 'case', boxesPerCase: 12 })
    const r = await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 24, totalCostCents: 2400_00, sourceKind: 'manual', sourceId: null, sourceLabel: 'Opening count' }))
    expect(r.serials).toHaveLength(2)
    const serials = await inA((tx) => tx.select().from(inventorySerials).where(eq(inventorySerials.lotId, r.lotId)))
    expect(serials.filter((s) => s.kind === 'case')).toHaveLength(2)
    expect(serials.filter((s) => s.kind === 'box')).toHaveLength(24)

    const three = await inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 3, sourceKind: 'test', sourceId: null, reason: 'three boxes' }))
    expect(three.costCents).toBe(300_00)
    expect(await inA((tx) => onHand(tx, A.orgId, id))).toMatchObject({ quantity: 21, looseUnits: 9 })

    const aCase = await inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 12, sourceKind: 'test', sourceId: null, reason: 'a sealed case' }))
    expect(aCase.costCents).toBe(1200_00)
    // The sealed case left whole; the nine loose boxes are still there.
    expect(await inA((tx) => onHand(tx, A.orgId, id))).toMatchObject({ quantity: 9, looseUnits: 9 })
    const gone = await inA((tx) => tx.select().from(inventorySerials).where(eq(inventorySerials.lotId, r.lotId)))
    expect(gone.filter((s) => s.status === 'gone').length).toBeGreaterThanOrEqual(15)
  })

  it('opens a case on request and reseals it', async () => {
    const id = await product({ name: 'Demo Jumbo Case', unitType: 'case', boxesPerCase: 6 })
    const loc = await inA((tx) => defaultLocationId(tx, A.orgId))
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 12, unitCostCents: 50_00, sourceKind: 'manual', sourceId: null }))
    await inA((tx) => openCase(tx, A.orgId, { productId: id, locationId: loc }))
    expect(await inA((tx) => onHand(tx, A.orgId, id))).toMatchObject({ quantity: 12, looseUnits: 6 })
    await inA((tx) => openCase(tx, A.orgId, { productId: id, locationId: loc, reseal: true }))
    expect(await inA((tx) => onHand(tx, A.orgId, id))).toMatchObject({ quantity: 12, looseUnits: 0 })
  })
})

describe('adjust, count and transfer', () => {
  it('never adjusts below zero, and values found stock at the shelf average', async () => {
    const id = await product({ name: 'Demo Value Box' })
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 2, unitCostCents: 9_00, sourceKind: 'manual', sourceId: null }))
    expect(await code(inA((tx) => adjustStock(tx, A.orgId, { productId: id, change: -3, reason: 'miscount' })))).toBe('not_enough_stock')
    const up = await inA((tx) => adjustStock(tx, A.orgId, { productId: id, change: 1, reason: 'found one' }))
    expect(up.costCents).toBe(9_00)
    const down = await inA((tx) => adjustStock(tx, A.orgId, { productId: id, change: -2, reason: 'damaged' }))
    expect(down.costCents).toBe(18_00)
    await inA((tx) => setCount(tx, A.orgId, { productId: id, locationId: up.locationId, counted: 5, reason: 'Stock count' }))
    expect((await inA((tx) => onHand(tx, A.orgId, id))).quantity).toBe(5)
  })

  it('moves stock between locations with its layers, and reverses the move as a pair', async () => {
    const id = await product({ name: 'Demo Transfer Box', unitType: 'case', boxesPerCase: 12 })
    const main = await inA((tx) => defaultLocationId(tx, A.orgId))
    const [back] = await inA((tx) => tx.insert(stockLocations).values({ orgId: A.orgId, name: 'Back Room' }).returning())
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, locationId: main, quantity: 12, unitCostCents: 10_00, sourceKind: 'manual', sourceId: null }))
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, locationId: main, quantity: 12, unitCostCents: 20_00, sourceKind: 'manual', sourceId: null }))
    const moved = await inA((tx) => transferStock(tx, A.orgId, { productId: id, fromLocationId: main, toLocationId: back!.id, quantity: 15 }))
    expect(moved.costCents).toBe(12 * 10_00 + 3 * 20_00)
    expect(await inA((tx) => onHand(tx, A.orgId, id, back!.id))).toMatchObject({ quantity: 15, costCents: 180_00 })
    expect(await inA((tx) => onHand(tx, A.orgId, id, main))).toMatchObject({ quantity: 9, costCents: 180_00 })
    // The moved serials are at the new location.
    const there = await inA((tx) => tx.select().from(inventorySerials).where(eq(inventorySerials.locationId, back!.id)))
    expect(there.filter((s) => s.kind === 'box' && s.status === 'on_hand').length).toBe(15)

    expect(await code(inA((tx) => transferStock(tx, A.orgId, { productId: id, fromLocationId: back!.id, toLocationId: main, quantity: 99 })))).toBe('not_enough_stock')
    await inA((tx) => reverseTransaction(tx, A.orgId, { transactionId: moved.inTransactionId, reason: 'wrong shelf' }))
    expect(await inA((tx) => onHand(tx, A.orgId, id, back!.id))).toMatchObject({ quantity: 0, costCents: 0 })
    expect(await inA((tx) => onHand(tx, A.orgId, id, main))).toMatchObject({ quantity: 24, costCents: 360_00 })
    const rows = await inA((tx) => tx.select().from(inventoryStock).where(eq(inventoryStock.productId, id)))
    expect(rows.reduce((n, r) => n + r.quantity, 0)).toBe(24)
  })

  it('records the layers each movement touched', async () => {
    const id = await product({ name: 'Demo Ledger Box' })
    const r = await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 4, unitCostCents: 2_50, sourceKind: 'manual', sourceId: null }))
    const used = await inA((tx) => consumeStock(tx, A.orgId, { productId: id, quantity: 3, sourceKind: 'sales_order', sourceId: null, reason: 'Sold' }))
    const slices = await inA((tx) => tx.select().from(inventoryTxnLots).where(eq(inventoryTxnLots.txnId, used.transactionId!)))
    expect(slices).toHaveLength(1)
    expect(slices[0]).toMatchObject({ lotId: r.lotId, quantity: 3, costCents: 7_50 })
  })
})

describe('hooks and isolation', () => {
  it('tells a registered module when stock lands, and a failing hook never blocks the stock', async () => {
    const landed: string[] = []
    onStockLanded(async (_tx, _org, l) => {
      landed.push(l.productId)
    })
    onStockLanded(async () => {
      throw new Error('a waiting sale broke')
    })
    const id = await product({ name: 'Demo Hook Box' })
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 1, unitCostCents: 1_00, sourceKind: 'manual', sourceId: null }))
    expect(landed).toContain(id)
    expect((await inA((tx) => onHand(tx, A.orgId, id))).quantity).toBe(1)
  })

  it('another workspace cannot see or move this workspace’s stock', async () => {
    const id = await product({ name: 'Demo Private Box' })
    await inA((tx) => receiveStock(tx, A.orgId, { productId: id, quantity: 2, unitCostCents: 3_00, sourceKind: 'manual', sourceId: null }))
    expect(await code(inB((tx) => consumeStock(tx, B.orgId, { productId: id, quantity: 1, sourceKind: 'test', sourceId: null, reason: 'steal' })))).toBe('not_found')
    expect(await code(inB((tx) => receiveStock(tx, B.orgId, { productId: id, quantity: 1, unitCostCents: 1, sourceKind: 'test', sourceId: null })))).toBe('not_found')
    expect(await inB((tx) => onHand(tx, B.orgId, id))).toEqual({ quantity: 0, looseUnits: 0, costCents: 0 })
    expect((await inA((tx) => onHand(tx, A.orgId, id))).quantity).toBe(2)
  })
})
