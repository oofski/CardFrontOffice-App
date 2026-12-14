import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { invCleanScan, invNormalizeUpc, invParseSerial } from '@cfo/domain'
import { inventoryProducts, inventoryScans, inventorySerials, inventoryTransactions } from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { consumeStock, receiveStock, reverseTransaction, StockError, stampActor } from './stock'
import { forViewer, loadProducts, type ProductRow } from './view'

/**
 * THE SCAN STATION (RM's scan screen).
 *
 * A barcode, SKU or box number finds its product; a batch of scanned lines is
 * then committed in one go, in or out. Scanning in moves stock and cost
 * exactly as Add stock does (a new layer, numbers for each case); scanning
 * out takes oldest first, like a correction down. A scan-in can be undone
 * while none of what it added has left the shelf; a scan-out cannot.
 */

const FEATURE = 'inventory.scanning' as const

export interface ScanMatch {
  how: 'upc' | 'sku' | 'serial'
  product: ProductRow
  serial: { serial: string; kind: string; status: string } | null
}

/** Every product a scanned code names: barcode first, then SKU, then a case or box number. */
export async function lookupCode(ctx: OrgCtx, raw: string): Promise<ScanMatch[]> {
  const code = invCleanScan(raw)
  if (!code) return []
  const norm = invNormalizeUpc(code)
  const ids: Array<{ id: string; how: ScanMatch['how']; serial: ScanMatch['serial'] }> = []
  if (norm) {
    const hits = await ctx.tx.select({ id: inventoryProducts.id }).from(inventoryProducts).where(eq(inventoryProducts.upcNorm, norm))
    for (const h of hits) ids.push({ id: h.id, how: 'upc', serial: null })
  }
  if (!ids.length) {
    const hits = await ctx.tx.select({ id: inventoryProducts.id }).from(inventoryProducts).where(sql`upper(regexp_replace(${inventoryProducts.sku}, '[[:space:]_-]', '', 'g')) = ${code}`)
    for (const h of hits) ids.push({ id: h.id, how: 'sku', serial: null })
  }
  if (!ids.length) {
    const parsed = invParseSerial(raw.trim())
    if (parsed) {
      const [s] = await ctx.tx
        .select({ productId: inventorySerials.productId, serial: inventorySerials.serial, kind: inventorySerials.kind, status: inventorySerials.status })
        .from(inventorySerials)
        .where(eq(inventorySerials.serial, parsed.serial))
      if (s) ids.push({ id: s.productId, how: 'serial', serial: { serial: s.serial, kind: s.kind, status: s.status } })
    }
    const typed = await ctx.tx.select({ id: inventoryProducts.id }).from(inventoryProducts).where(sql`lower(${inventoryProducts.serial}) = ${raw.trim().toLowerCase()}`)
    for (const h of typed) if (!ids.some((i) => i.id === h.id)) ids.push({ id: h.id, how: 'serial', serial: null })
  }
  if (!ids.length) return []
  const rows = await loadProducts(ctx.tx, { ids: ids.map((i) => i.id) })
  return ids.flatMap((i) => {
    const product = rows.find((p) => p.id === i.id)
    return product ? [{ how: i.how, product, serial: i.serial }] : []
  })
}

const line = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1, 'Scan at least one.').max(100_000),
  locationId: z.string().nullable().optional(),
  unitCostCents: z.number().int().min(0).max(1_000_000_000_00).nullable().optional(),
  rawCode: z.string().max(80).optional().default('')
})

const commitBody = z.object({
  direction: z.enum(['in', 'out']),
  lines: z.array(line).min(1, 'Scan something first.').max(200),
  /** The station's id for this batch, so a retried press never moves stock twice. */
  clientToken: z.string().min(8).max(80),
  /** Set when somebody pressed "Add it anyway" / "Take it out anyway" for stock on no order. */
  noOrder: z.boolean().optional()
})

export function registerScanRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  r.route({
    method: 'GET',
    url: '/inventory/scan/lookup',
    feature: FEATURE,
    permission: 'inventory.view',
    handler: async (ctx, req) => {
      const { code } = parse(z.object({ code: z.string().max(120).default('') }), req.query)
      const matches = await lookupCode(ctx, code)
      return forViewer(ctx, { code: invCleanScan(code), matches })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/scans',
    feature: FEATURE,
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const body = parse(commitBody, req.body)
      const prior = await ctx.tx.select().from(inventoryScans).where(sql`${inventoryScans.clientToken} like ${body.clientToken.replace(/[%_\\]/g, '') + ':%'}`)
      if (prior.length) {
        // A retried press: nothing moves again, but the attempt is on the record.
        await ctx.audit({ action: 'inventory.scan.repeat', entity: 'inventory_scan', entityId: prior[0]!.id, after: { clientToken: body.clientToken, moved: false } })
        return { scans: prior.map((s) => s.id), repeated: true }
      }
      if (body.direction === 'in' && body.lines.some((l) => l.unitCostCents !== null && l.unitCostCents !== undefined) && !ctx.can('costs.view')) {
        throw badRequest('You cannot set costs.', 'costs_hidden')
      }
      await stampActor(ctx.tx, ctx.user.name)
      const products = await loadProducts(ctx.tx, { ids: [...new Set(body.lines.map((l) => uuidOrNil(l.productId)))] })
      const made: string[] = []
      const summary: Array<{ productId: string; name: string; quantity: number }> = []
      for (const [i, l] of body.lines.entries()) {
        const p = products.find((x) => x.id === uuidOrNil(l.productId))
        if (!p) throw notFound('That product')
        const common = {
          orgId: ctx.org.id,
          rawCode: l.rawCode || p.upc || p.sku || p.name,
          normalizedCode: invNormalizeUpc(l.rawCode) ?? null,
          direction: body.direction,
          productId: p.id,
          productName: p.name,
          sku: p.sku,
          quantity: l.quantity,
          sourceKind: 'scan',
          overrideKind: body.noOrder === false ? null : 'no_order',
          clientToken: `${body.clientToken}:${i}`,
          actorId: ctx.user.id,
          actorName: ctx.user.name
        }
        if (body.direction === 'in') {
          const res = await receiveStock(ctx.tx, ctx.org.id, {
            productId: p.id,
            locationId: l.locationId ? uuidOrNil(l.locationId) : null,
            quantity: l.quantity,
            unitCostCents: l.unitCostCents ?? null,
            sourceKind: 'scan',
            sourceId: null,
            sourceLabel: 'Scanned in',
            note: 'Scanned in'
          })
          const [s] = await ctx.tx
            .insert(inventoryScans)
            .values({ ...common, outcome: 'received', locationId: res.locationId, unitCostCents: Math.round(res.costCents / l.quantity), lotId: res.lotId, txnId: res.transactionId })
            .returning({ id: inventoryScans.id })
          await ctx.tx.update(inventoryTransactions).set({ sourceId: s!.id }).where(eq(inventoryTransactions.id, res.transactionId))
          made.push(s!.id)
        } else {
          const res = await consumeStock(ctx.tx, ctx.org.id, {
            productId: p.id,
            locationId: l.locationId ? uuidOrNil(l.locationId) : null,
            quantity: l.quantity,
            sourceKind: 'scan',
            sourceId: null,
            reason: 'Scanned out',
            serialKind: 'used'
          })
          const [s] = await ctx.tx
            .insert(inventoryScans)
            .values({ ...common, outcome: 'consumed', locationId: res.locationId, unitCostCents: Math.round(res.costCents / l.quantity), txnId: res.transactionId })
            .returning({ id: inventoryScans.id })
          if (res.transactionId) await ctx.tx.update(inventoryTransactions).set({ sourceId: s!.id }).where(eq(inventoryTransactions.id, res.transactionId))
          made.push(s!.id)
        }
        const seen = summary.find((x) => x.productId === p.id)
        if (seen) seen.quantity += l.quantity
        else summary.push({ productId: p.id, name: p.name, quantity: l.quantity })
      }
      await ctx.audit({ action: body.direction === 'in' ? 'inventory.scan.in' : 'inventory.scan.out', entity: 'inventory_scan', entityId: made[0] ?? null, after: { lines: summary, scans: made } })
      return { scans: made, repeated: false }
    }
  })

  r.route({
    method: 'GET',
    url: '/inventory/scans',
    feature: FEATURE,
    permission: 'inventory.view',
    handler: async (ctx, req) => {
      const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query)
      const rows = await ctx.tx.select().from(inventoryScans).orderBy(desc(inventoryScans.createdAt), desc(inventoryScans.id)).limit(limit)
      // An undo is only offered while every unit the scan added is still on its layer.
      const txnIds = rows.filter((s) => s.direction === 'in' && !s.undoneAt && s.txnId).map((s) => s.txnId!)
      const reversed = txnIds.length
        ? await ctx.tx.select({ id: inventoryTransactions.id, rev: inventoryTransactions.reversedById }).from(inventoryTransactions).where(inArray(inventoryTransactions.id, txnIds))
        : []
      return forViewer(ctx, {
        scans: rows.map((s) => ({
          id: s.id,
          rawCode: s.rawCode,
          direction: s.direction,
          outcome: s.outcome,
          productId: s.productId,
          productName: s.productName,
          sku: s.sku,
          locationId: s.locationId,
          quantity: s.quantity,
          unitCostCents: s.unitCostCents,
          overrideKind: s.overrideKind,
          actorName: s.actorName,
          createdAt: s.createdAt,
          undoneAt: s.undoneAt,
          canUndo: s.direction === 'in' && !s.undoneAt && !!s.txnId && !reversed.find((x) => x.id === s.txnId)?.rev
        }))
      })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/scans/:scanId/undo',
    feature: FEATURE,
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { scanId } = req.params as { scanId: string }
      const [s] = await ctx.tx.select().from(inventoryScans).where(eq(inventoryScans.id, uuidOrNil(scanId))).for('update')
      if (!s) throw notFound('That scan')
      if (s.direction !== 'in' || !s.txnId) throw new StockError('A scan-out cannot be undone. Correct the count with Add stock instead.', 'not_reversible')
      if (s.undoneAt) throw new StockError('That scan has already been undone.', 'already_reversed')
      await stampActor(ctx.tx, ctx.user.name)
      const res = await reverseTransaction(ctx.tx, ctx.org.id, { transactionId: s.txnId, reason: 'Scan undone' })
      await ctx.tx.update(inventoryScans).set({ undoneAt: new Date(), undoneBy: ctx.user.id }).where(and(eq(inventoryScans.id, s.id), isNull(inventoryScans.undoneAt)))
      await ctx.audit({ action: 'inventory.scan.undo', entity: 'inventory_scan', entityId: s.id, before: { quantity: s.quantity, productId: s.productId }, after: { undone: true, reversal: res.transactionIds } })
      return { ok: true, productName: s.productName, quantity: s.quantity }
    }
  })
}
