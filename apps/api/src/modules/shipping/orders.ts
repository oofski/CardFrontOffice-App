import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { shipDocuments, shipShipments, shipTeamSlots } from '@cfo/db'
import {
  SHIP_STATUS_CODES,
  shipBatchUrls,
  shipFileMayUpdate,
  shipOrderRow,
  shipOrderRows,
  shipOunceTextToTenths,
  shipPackBlockedReason,
  shipParseTrackingFile,
  shipStagePatch,
  isShipStage,
  type ShipFloor,
  type ShipStatusCode
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, forbidden, notFound } from '../../platform/errors'
import { parse } from '../../platform/validate'
import { breakIdsOf } from './breaks'
import { activeShowOf, loadFloor, logWork, recomputeBreakStatus, requireShipment } from './store'
import type { Storage } from '../../storage'

/**
 * Packages: one per buyer per show. Their stage follows the carrier status
 * and whether they are packed; tracking, carrier and weight are entered by
 * hand or read from a tracking file (no carrier API is called).
 */

const patchBody = z.object({
  trackingNumber: z.string().trim().max(60).nullable().optional(),
  carrier: z.string().trim().max(40).nullable().optional(),
  serviceType: z.string().trim().max(80).nullable().optional(),
  weightOz: z.string().trim().max(10).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  specialRequest: z.string().trim().max(500).nullable().optional(),
  onHold: z.boolean().optional(),
  heldReason: z.string().trim().max(300).nullable().optional(),
  statusCode: z.enum(SHIP_STATUS_CODES as [ShipStatusCode, ...ShipStatusCode[]]).optional()
})

const stageBody = z.object({ stage: z.string() })
const pickAllBody = z.object({ picked: z.boolean() })
const trackingBody = z.object({ text: z.string().max(500_000) })

export async function orderDetail(ctx: OrgCtx, floor: ShipFloor, shipmentId: string) {
  const sh = floor.shipments.find((s) => s.id === shipmentId)
  if (!sh) throw notFound('That package')
  const docs = await ctx.tx.select({ id: shipDocuments.id, pageCount: shipDocuments.pageCount }).from(shipDocuments).where(eq(shipDocuments.showId, sh.showId))
  return { order: shipOrderRow(floor, sh), slip: docs[0] ? { pageCount: docs[0].pageCount } : null }
}

/** Gate for any move that says a package is gathered or packed. */
export async function assertPackable(ctx: OrgCtx, floor: ShipFloor, customerId: string): Promise<void> {
  const blocked = shipPackBlockedReason(floor, await breakIdsOf(ctx, customerId))
  if (blocked) throw badRequest(blocked, 'bench_not_done')
}

export function registerOrderRoutes(r: OrgRouter, _storage: Storage): void {
  r.route({
    method: 'GET',
    url: '/shipping/orders',
    feature: 'shipping.pickLists',
    permission: 'shipping.view',
    handler: async (ctx, req) => {
      const q = req.query as { showId?: string; all?: string }
      const floor = await loadFloor(ctx)
      const { active } = await activeShowOf(ctx, floor.shows)
      const showId = q.all === '1' ? null : (floor.shows.find((s) => s.id === q.showId)?.id ?? active?.id ?? null)
      return { showId, orders: shipOrderRows(floor, showId) }
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/orders/:shipmentId',
    feature: 'shipping.pickLists',
    permission: 'shipping.view',
    handler: async (ctx, req) => {
      const { shipmentId } = req.params as { shipmentId: string }
      const sh = await requireShipment(ctx.tx, shipmentId)
      return orderDetail(ctx, await loadFloor(ctx, { showId: sh.showId }), sh.id)
    }
  })

  r.route({
    method: 'PATCH',
    url: '/shipping/orders/:shipmentId',
    feature: 'shipping.pickLists',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipmentId } = req.params as { shipmentId: string }
      const sh = await requireShipment(ctx.tx, shipmentId)
      const body = parse(patchBody, req.body)
      const carrierFields = ['trackingNumber', 'carrier', 'serviceType', 'weightOz', 'statusCode'] as const
      if (carrierFields.some((k) => body[k] !== undefined) && !ctx.can('shipping.manage')) throw forbidden('Changing tracking, carrier or status needs the manage-shipping permission.')
      const set: Partial<typeof shipShipments.$inferInsert> = {}
      if (body.trackingNumber !== undefined) set.trackingNumber = body.trackingNumber ? body.trackingNumber.replace(/\s+/g, '') : null
      if (body.carrier !== undefined) set.carrier = body.carrier || null
      if (body.serviceType !== undefined) set.serviceType = body.serviceType || null
      if (body.weightOz !== undefined) {
        if (!body.weightOz) set.weightTenthsOz = null
        else {
          const tenths = shipOunceTextToTenths(body.weightOz)
          if (tenths == null) throw badRequest('Weight is ounces, like 4 or 4.5.', 'bad_weight')
          set.weightTenthsOz = tenths
        }
      }
      if (body.notes !== undefined) set.notes = body.notes || null
      if (body.specialRequest !== undefined) {
        set.specialRequest = body.specialRequest || null
        set.specialRequestAt = body.specialRequest ? new Date() : null
        set.specialRequestBy = body.specialRequest ? ctx.user.id : null
      }
      if (body.onHold !== undefined) {
        set.onHold = body.onHold
        set.heldReason = body.onHold ? body.heldReason || null : null
      }
      if (body.statusCode !== undefined) {
        set.statusCode = body.statusCode
        set.statusSetAt = new Date()
        set.statusSetBy = ctx.user.id
        set.statusSource = 'manual'
      }
      if (!Object.keys(set).length) throw badRequest('Nothing to change.', 'empty_patch')
      await ctx.tx.update(shipShipments).set(set).where(eq(shipShipments.id, sh.id))
      const before = Object.fromEntries(Object.keys(set).map((k) => [k, (sh as Record<string, unknown>)[k]]))
      await ctx.audit({ action: 'shipping.package.update', entity: 'ship_shipment', entityId: sh.id, before, after: set })
      return orderDetail(ctx, await loadFloor(ctx, { showId: sh.showId }), sh.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/orders/:shipmentId/stage',
    feature: 'shipping.pickLists',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipmentId } = req.params as { shipmentId: string }
      const sh = await requireShipment(ctx.tx, shipmentId)
      const { stage } = parse(stageBody, req.body)
      if (!isShipStage(stage)) throw badRequest('Pick a stage.', 'bad_stage')
      if (['sent', 'all_good', 'exception', 'returned'].includes(stage) && !ctx.can('shipping.manage')) throw forbidden('Marking a package sent or delivered needs the manage-shipping permission.')
      const floor = await loadFloor(ctx, { showId: sh.showId })
      if (stage === 'put_together' || stage === 'sent' || stage === 'all_good') await assertPackable(ctx, floor, sh.customerId)
      const patch = shipStagePatch(
        { statusCode: sh.statusCode as ShipStatusCode, packedAt: sh.packedAt?.toISOString() ?? null, packedBy: sh.packedBy, statusSetAt: sh.statusSetAt?.toISOString() ?? null, statusSetBy: sh.statusSetBy },
        stage,
        new Date().toISOString(),
        ctx.user.id
      )
      await ctx.tx
        .update(shipShipments)
        .set({
          packedAt: patch.packedAt ? new Date(patch.packedAt) : null,
          packedBy: patch.packedBy,
          statusCode: patch.statusCode,
          statusSetAt: patch.statusSetAt ? new Date(patch.statusSetAt) : null,
          statusSetBy: patch.statusSetBy,
          statusSource: 'manual'
        })
        .where(eq(shipShipments.id, sh.id))
      if (!sh.packedAt && patch.packedAt) await logWork(ctx, { kind: 'pack', subjectId: sh.id, showId: sh.showId, userId: ctx.user.id })
      if (stage === 'sent') await logWork(ctx, { kind: 'ship', subjectId: sh.id, showId: sh.showId, userId: ctx.user.id })
      await ctx.audit({ action: 'shipping.package.stage', entity: 'ship_shipment', entityId: sh.id, before: { statusCode: sh.statusCode, packedAt: sh.packedAt }, after: { stage, ...patch } })
      return orderDetail(ctx, await loadFloor(ctx, { showId: sh.showId }), sh.id)
    }
  })

  /** "Picked · next order": tick every card of the package (or untick them). */
  r.route({
    method: 'POST',
    url: '/shipping/orders/:shipmentId/pick-all',
    feature: 'shipping.pickLists',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipmentId } = req.params as { shipmentId: string }
      const sh = await requireShipment(ctx.tx, shipmentId)
      if (sh.onHold) throw badRequest('This package is on hold.', 'on_hold')
      const body = parse(pickAllBody, req.body)
      if (body.picked) await assertPackable(ctx, await loadFloor(ctx, { showId: sh.showId }), sh.customerId)
      const changed = await ctx.tx
        .update(shipTeamSlots)
        .set({ pickedAt: body.picked ? new Date() : null, pickedBy: body.picked ? ctx.user.id : null })
        .where(and(eq(shipTeamSlots.customerId, sh.customerId), body.picked ? isNull(shipTeamSlots.pickedAt) : isNotNull(shipTeamSlots.pickedAt)))
        .returning({ id: shipTeamSlots.id, breakId: shipTeamSlots.breakId })
      for (const b of new Set(changed.map((c) => c.breakId))) await recomputeBreakStatus(ctx.tx, b)
      if (body.picked && changed.length) await logWork(ctx, { kind: 'pick', subjectId: sh.id, showId: sh.showId, userId: ctx.user.id, units: changed.length })
      await ctx.audit({ action: body.picked ? 'shipping.package.pick_all' : 'shipping.package.unpick_all', entity: 'ship_shipment', entityId: sh.id, after: { cards: changed.length } })
      return { cards: changed.length }
    }
  })

  /** Read a tracking file (tracking number and status per line) onto the packages it names. */
  r.route({
    method: 'POST',
    url: '/shipping/tracking-file',
    feature: 'shipping.pickLists',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { text } = parse(trackingBody, req.body)
      const entries = shipParseTrackingFile(text)
      if (!entries.length) throw badRequest('No lines with a tracking number and a status were found.', 'empty_file')
      const rows = await ctx.tx.select().from(shipShipments).where(isNotNull(shipShipments.trackingNumber))
      const byTracking = new Map(rows.map((r) => [r.trackingNumber!, r]))
      let updated = 0
      let skipped = 0
      const unmatched: string[] = []
      const now = new Date()
      for (const e of entries) {
        const sh = byTracking.get(e.trackingNumber)
        if (!sh) {
          unmatched.push(e.trackingNumber)
          continue
        }
        if (!shipFileMayUpdate({ statusCode: sh.statusCode as ShipStatusCode, statusSource: sh.statusSource }, e.code)) {
          skipped++
          continue
        }
        await ctx.tx.update(shipShipments).set({ statusCode: e.code, statusSetAt: now, statusSetBy: ctx.user.id, statusSource: 'file' }).where(eq(shipShipments.id, sh.id))
        updated++
      }
      await ctx.audit({ action: 'shipping.tracking.import', entity: 'ship_shipment', entityId: null, after: { lines: entries.length, updated, skipped, unmatched: unmatched.length } })
      return { updated, skipped, unmatched }
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/batch-urls',
    feature: 'shipping.pickLists',
    permission: 'shipping.view',
    handler: async (ctx) => {
      const rows = await ctx.tx.select({ t: shipShipments.trackingNumber }).from(shipShipments).where(isNotNull(shipShipments.trackingNumber))
      return shipBatchUrls(rows.map((r) => r.t!))
    }
  })
}
