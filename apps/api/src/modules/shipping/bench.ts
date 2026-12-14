import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { can, effectivePermissions } from '@cfo/entitlements'
import { shipShipments, shipStationSessions, shipTeamSlots, shipWorkClaims, shipWorkLog } from '@cfo/db'
import {
  SHIP_SEND_BACK_PREFIX,
  SHIP_STATUS_LABELS,
  SHIP_STATUS_RANK,
  isShipStationRole,
  shipCleanSendBackReason,
  shipClaimState,
  shipClaimsByShipment,
  shipHandedOverAt,
  shipHolderOf,
  shipMyClaim,
  shipOrderRows,
  shipPackPhotoRefusal,
  shipPackQueue,
  shipPackingRemaining,
  shipPickableOrders,
  shipPickingRemaining,
  shipSessionExpired,
  shipStagePatch,
  shipStationOrder,
  shipSupersededIds,
  SHIP_PHOTO_OVERRIDE_MAX,
  type ShipFloor,
  type ShipStationRole,
  type ShipStatusCode
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, forbidden } from '../../platform/errors'
import { parse } from '../../platform/validate'
import { assertPackable } from './orders'
import { PHOTOS_REQUIRED_KEY, getSetting, loadFloor, logWork, memberList, recomputeBreakStatus, releaseStationClaims, requireShipment, stationOf, toClaim } from './store'

/**
 * The bench: pickers gather a buyer's team bags and hand the package to the
 * pack queue; packers take the oldest hand-off, pack it and move on. Each
 * browser is a station with its own random id. A station holds a package by
 * writing a claim (see stations.ts in the domain), so two benches never work
 * the same box.
 *
 * The person at a station is the signed-in member. With shared bench
 * accounts (a Team feature) one sign-in can be used by several people, and
 * the station says who is standing there; the bench's own presses are then
 * stamped with that person.
 */

const SHARED = 'shipping.sharedBenchAccounts' as const

interface BenchSession {
  stationId: string
  operatorId: string
  operatorName: string
  role: ShipStationRole
  startedAt: string
}

/** Members who can work the bench: anyone whose role packs orders. */
async function benchRoster(ctx: OrgCtx): Promise<Array<{ userId: string; name: string }>> {
  const all = await memberList(ctx)
  return all
    .filter((m) => effectivePermissions({ role: m.role, entitlements: ctx.entitlements }).includes('shipping.pack'))
    .map((m) => ({ userId: m.userId, name: m.name }))
}

async function readSession(ctx: OrgCtx, station: string): Promise<BenchSession | null> {
  const [row] = await ctx.tx.select().from(shipStationSessions).where(eq(shipStationSessions.stationId, station))
  if (!row || row.endedAt) return null
  if (shipSessionExpired(row.startedAt.toISOString(), Date.now())) return null
  if (row.operatorId !== ctx.user.id && !can(ctx.entitlements, SHARED)) return null
  const op = (await benchRoster(ctx)).find((m) => m.userId === row.operatorId)
  if (!op) return null
  return { stationId: station, operatorId: row.operatorId, operatorName: op.name, role: isShipStationRole(row.role) ? row.role : 'pick', startedAt: row.startedAt.toISOString() }
}

async function requireSession(ctx: OrgCtx, station: string, role?: ShipStationRole): Promise<BenchSession> {
  const s = await readSession(ctx, station)
  if (!s) throw badRequest('Say who is at this bench first.', 'no_bench_session')
  if (role && s.role !== role) throw badRequest(role === 'pick' ? 'This bench is packing, not picking.' : 'This bench is picking, not packing.', 'wrong_job')
  return s
}

/** Take a package for this station, unless another live station holds it. */
async function claim(ctx: OrgCtx, floor: ShipFloor, shipmentId: string, role: ShipStationRole, station: string, operatorId: string): Promise<boolean> {
  const now = Date.now()
  const claims = floor.claims.filter((c) => c.shipmentId === shipmentId)
  const held = shipHolderOf(claims, role, now)
  if (held && held.stationId === station) {
    await ctx.tx.update(shipWorkClaims).set({ heartbeatAt: new Date() }).where(eq(shipWorkClaims.id, held.id))
    return true
  }
  if (held) return false
  const dead = shipSupersededIds(claims)
  const expired = claims.filter((c) => c.role === role && shipClaimState(c, dead, now) === 'expired').sort((a, b) => b.claimedAt.localeCompare(a.claimedAt))[0]
  const [row] = await ctx.tx
    .insert(shipWorkClaims)
    .values({ orgId: ctx.org.id, shipmentId, role, stationId: station, operatorId, loginUserId: ctx.user.id, supersedes: expired?.id ?? null })
    .returning()
  floor.claims.push(toClaim(row!))
  return true
}

/** The package this station should be working now: the one it holds, or the next free one. */
async function takeNext(ctx: OrgCtx, floor: ShipFloor, session: BenchSession): Promise<string | null> {
  const now = Date.now()
  const mine = shipMyClaim(floor, session.stationId, session.role, now)
  if (mine) return mine.shipmentId
  const orders = shipOrderRows(floor)
  const candidates = session.role === 'pick' ? shipPickableOrders(floor, orders, session.stationId, now) : shipPackQueue(floor, orders, session.stationId, now)
  for (const c of candidates) if (await claim(ctx, floor, c.shipmentId, session.role, session.stationId, session.operatorId)) return c.shipmentId
  return null
}

function packedBehind(floor: ShipFloor, station: string): number {
  const packed = new Set(floor.shipments.filter((s) => s.packedAt).map((s) => s.id))
  return new Set(floor.claims.filter((c) => c.stationId === station && c.role === 'pack' && c.finishedAt && !c.releasedAt && packed.has(c.shipmentId)).map((c) => c.shipmentId)).size
}

async function boardOf(ctx: OrgCtx, floor: ShipFloor, station: string, session: BenchSession | null) {
  const now = Date.now()
  const orders = shipOrderRows(floor)
  const byShipment = shipClaimsByShipment(floor.claims)
  const toPick = shipPickingRemaining(floor, orders)
  const queue = shipPackQueue(floor, orders, station, now)
  const mine = session ? shipMyClaim(floor, station, session.role, now) : null
  const row = mine ? orders.find((o) => o.id === mine.shipmentId) : undefined
  const current = row ? { ...shipStationOrder(floor, row, byShipment.get(row.id) ?? [], station, now), order: row } : null
  const dead = shipSupersededIds(floor.claims)
  const others = floor.claims
    .filter((c) => c.stationId !== station && !c.releasedAt && !c.finishedAt && shipClaimState(c, dead, now) !== 'expired' && shipClaimState(c, dead, now) !== 'dead')
    .map((c) => ({ operatorName: (c.operatorId && floor.names[c.operatorId]) || 'Someone', role: c.role, handle: orders.find((o) => o.id === c.shipmentId)?.customer.handle ?? null }))
  const live = orders.filter((o) => !o.onHold)
  const packingRemaining = shipPackingRemaining(floor, orders)
  const shared = can(ctx.entitlements, SHARED)
  return {
    session,
    shared,
    roster: shared ? await benchRoster(ctx) : (await benchRoster(ctx)).filter((m) => m.userId === ctx.user.id),
    toPick,
    packQueue: queue.length,
    progress: {
      total: live.length,
      picked: live.filter((o) => !!o.packedAt || shipHandedOverAt(byShipment.get(o.id) ?? []) !== null).length,
      packed: live.filter((o) => !!o.packedAt).length
    },
    upNext: queue
      .filter((q) => q.shipmentId !== current?.shipmentId)
      .slice(0, 12)
      .map((q) => ({ shipmentId: q.shipmentId, handle: q.handle, realName: q.realName, cards: q.cardsTotal })),
    packingRemaining,
    packedBehind: session?.role === 'pack' ? packedBehind(floor, station) : 0,
    current,
    others,
    allDone: orders.length > 0 && toPick === 0 && packingRemaining === 0,
    hasOrders: orders.length > 0,
    photosRequired: (await getSetting<boolean>(ctx.tx, PHOTOS_REQUIRED_KEY)) === true
  }
}

async function board(ctx: OrgCtx, station: string) {
  return boardOf(ctx, await loadFloor(ctx), station, await readSession(ctx, station))
}

const stationBody = z.object({ station: z.string() })
const startBody = z.object({ station: z.string(), role: z.enum(['pick', 'pack']), operatorId: z.string().optional() })
const packedBody = z.object({ station: z.string(), photoOverride: z.string().trim().max(SHIP_PHOTO_OVERRIDE_MAX).optional() })
const sendBackBody = z.object({ station: z.string(), reason: z.string().trim().min(1, 'Say what is wrong with it.').max(500) })

export function registerBenchRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/shipping/bench',
    feature: 'shipping.packingBench',
    permission: 'shipping.view',
    handler: async (ctx, req) => board(ctx, stationOf((req.query as { station?: string }).station))
  })

  /** "Who is at this bench?" and picking or packing. Anything the station held goes back. */
  r.route({
    method: 'POST',
    url: '/shipping/bench/start',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const body = parse(startBody, req.body)
      const station = stationOf(body.station)
      const operatorId = body.operatorId || ctx.user.id
      if (operatorId !== ctx.user.id && !can(ctx.entitlements, SHARED)) throw forbidden('Working the bench as someone else needs shared bench accounts, which are part of the Team plan.', 'not_in_plan')
      const op = (await benchRoster(ctx)).find((m) => m.userId === operatorId)
      if (!op) throw badRequest('That person cannot work the bench in this workspace.', 'not_on_roster')
      const released = await releaseStationClaims(ctx.tx, station, 'switched job')
      const [before] = await ctx.tx.select().from(shipStationSessions).where(eq(shipStationSessions.stationId, station))
      const now = new Date()
      await ctx.tx
        .insert(shipStationSessions)
        .values({ orgId: ctx.org.id, stationId: station, operatorId, role: body.role, loginUserId: ctx.user.id, startedAt: now, seenAt: now })
        .onConflictDoUpdate({
          target: [shipStationSessions.orgId, shipStationSessions.stationId],
          set: { operatorId, role: body.role, loginUserId: ctx.user.id, startedAt: now, seenAt: now, endedAt: null }
        })
      await ctx.audit({
        action: 'shipping.bench.start',
        entity: 'ship_station_session',
        entityId: before?.id ?? null,
        before: before && !before.endedAt ? { operatorId: before.operatorId, role: before.role } : null,
        after: { station, operatorId, role: body.role, released }
      })
      return board(ctx, station)
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/bench/end',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const station = stationOf(parse(stationBody, req.body).station)
      const released = await releaseStationClaims(ctx.tx, station, 'left the bench')
      const [row] = await ctx.tx.update(shipStationSessions).set({ endedAt: new Date() }).where(eq(shipStationSessions.stationId, station)).returning({ id: shipStationSessions.id })
      await ctx.audit({ action: 'shipping.bench.end', entity: 'ship_station_session', entityId: row?.id ?? null, after: { station, released } })
      return board(ctx, station)
    }
  })

  /** Keep this station's claims alive, and drop any it lost in a race with another bench. */
  r.route({
    method: 'POST',
    url: '/shipping/bench/beat',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    noAuditBecause: 'A heartbeat only renews the lease on packages this bench already holds; it changes no record anyone reads as work.',
    handler: async (ctx, req) => {
      const station = stationOf(parse(stationBody, req.body).station)
      const now = new Date()
      const kept = await ctx.tx
        .update(shipWorkClaims)
        .set({ heartbeatAt: now })
        .where(and(eq(shipWorkClaims.stationId, station), isNull(shipWorkClaims.releasedAt), isNull(shipWorkClaims.finishedAt)))
        .returning()
      await ctx.tx.update(shipStationSessions).set({ seenAt: now }).where(eq(shipStationSessions.stationId, station))
      let lost = 0
      if (kept.length) {
        const all = (await ctx.tx.select().from(shipWorkClaims).where(inArray(shipWorkClaims.shipmentId, kept.map((c) => c.shipmentId)))).map(toClaim)
        const byShipment = shipClaimsByShipment(all)
        for (const c of kept) {
          const holder = shipHolderOf(byShipment.get(c.shipmentId) ?? [], c.role === 'pack' ? 'pack' : 'pick', now.getTime())
          if (holder && holder.id !== c.id) {
            await ctx.tx.update(shipWorkClaims).set({ releasedAt: now, note: 'lost the race' }).where(eq(shipWorkClaims.id, c.id))
            lost++
          }
        }
      }
      return { renewed: kept.length - lost, lost }
    }
  })

  /** The next package for this bench: the one it holds, else the next in line. */
  r.route({
    method: 'POST',
    url: '/shipping/bench/next',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const station = stationOf(parse(stationBody, req.body).station)
      const session = await requireSession(ctx, station)
      const floor = await loadFloor(ctx)
      const taken = await takeNext(ctx, floor, session)
      await ctx.audit({ action: 'shipping.bench.next', entity: 'ship_shipment', entityId: taken, after: { station, role: session.role, operatorId: session.operatorId } })
      return boardOf(ctx, floor, station, session)
    }
  })

  /**
   * "Picked · next order" at the bench: tick the cards not yet ticked, hand
   * the package to the pack queue and take the next one. Like the slip, it
   * does not wait for the break steps; the packer is stopped there instead.
   */
  r.route({
    method: 'POST',
    url: '/shipping/orders/:shipmentId/bench-picked',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipmentId } = req.params as { shipmentId: string }
      const sh = await requireShipment(ctx.tx, shipmentId)
      const station = stationOf(parse(stationBody, req.body).station)
      const session = await requireSession(ctx, station, 'pick')
      const now = new Date()
      const changed = await ctx.tx
        .update(shipTeamSlots)
        .set({ pickedAt: now, pickedBy: session.operatorId })
        .where(and(eq(shipTeamSlots.customerId, sh.customerId), isNull(shipTeamSlots.pickedAt)))
        .returning({ id: shipTeamSlots.id, breakId: shipTeamSlots.breakId })
      for (const b of new Set(changed.map((c) => c.breakId))) await recomputeBreakStatus(ctx.tx, b)
      let floor = await loadFloor(ctx)
      const mine = shipMyClaim(floor, station, 'pick', now.getTime())
      if (mine && mine.shipmentId === sh.id) {
        await ctx.tx.update(shipWorkClaims).set({ finishedAt: now }).where(eq(shipWorkClaims.id, mine.id))
      } else {
        await ctx.tx
          .insert(shipWorkClaims)
          .values({ orgId: ctx.org.id, shipmentId: sh.id, role: 'pick', stationId: station, operatorId: session.operatorId, loginUserId: ctx.user.id, claimedAt: now, heartbeatAt: now, finishedAt: now })
      }
      if (changed.length) await logWork(ctx, { kind: 'pick', subjectId: sh.id, showId: sh.showId, userId: session.operatorId, units: changed.length })
      floor = await loadFloor(ctx)
      const orders = shipOrderRows(floor)
      const pickingCompleted = orders.length > 0 && shipPickingRemaining(floor, orders) === 0
      const next = await takeNext(ctx, floor, session)
      await ctx.audit({ action: 'shipping.bench.picked', entity: 'ship_shipment', entityId: sh.id, after: { station, operatorId: session.operatorId, cardsTicked: changed.length, next } })
      return { cardsTicked: changed.length, pickingCompleted, board: await boardOf(ctx, floor, station, session) }
    }
  })

  /** "Packed · next": the package is packed (all its breaks off the bench, photos if asked for). */
  r.route({
    method: 'POST',
    url: '/shipping/orders/:shipmentId/bench-packed',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipmentId } = req.params as { shipmentId: string }
      const sh = await requireShipment(ctx.tx, shipmentId)
      const body = parse(packedBody, req.body)
      const station = stationOf(body.station)
      const session = await requireSession(ctx, station, 'pack')
      let floor = await loadFloor(ctx)
      await assertPackable(ctx, floor, sh.customerId)
      const required = (await getSetting<boolean>(ctx.tx, PHOTOS_REQUIRED_KEY)) === true
      const refusal = shipPackPhotoRefusal(required, floor.photoCounts[sh.id] ?? { products: 0, box: 0 }, body.photoOverride)
      if (refusal) throw badRequest(refusal, 'photos_needed')
      const nowIso = new Date().toISOString()
      const patch = shipStagePatch(
        { statusCode: sh.statusCode as ShipStatusCode, packedAt: sh.packedAt?.toISOString() ?? null, packedBy: sh.packedBy, statusSetAt: sh.statusSetAt?.toISOString() ?? null, statusSetBy: sh.statusSetBy },
        'put_together',
        nowIso,
        session.operatorId
      )
      const override = required && body.photoOverride ? body.photoOverride : null
      await ctx.tx
        .update(shipShipments)
        .set({
          packedAt: patch.packedAt ? new Date(patch.packedAt) : null,
          packedBy: patch.packedBy,
          statusCode: patch.statusCode,
          statusSetAt: patch.statusSetAt ? new Date(patch.statusSetAt) : null,
          statusSetBy: patch.statusSetBy,
          ...(override ? { photoOverride: override } : {})
        })
        .where(eq(shipShipments.id, sh.id))
      const mine = shipMyClaim(floor, station, 'pack', Date.now())
      if (mine && mine.shipmentId === sh.id) await ctx.tx.update(shipWorkClaims).set({ finishedAt: new Date(nowIso) }).where(eq(shipWorkClaims.id, mine.id))
      if (!sh.packedAt) await logWork(ctx, { kind: 'pack', subjectId: sh.id, showId: sh.showId, userId: session.operatorId })
      floor = await loadFloor(ctx)
      const next = await takeNext(ctx, floor, session)
      await ctx.audit({
        action: 'shipping.bench.packed',
        entity: 'ship_shipment',
        entityId: sh.id,
        before: { packedAt: sh.packedAt, statusCode: sh.statusCode },
        after: { station, operatorId: session.operatorId, packedAt: patch.packedAt, statusCode: patch.statusCode, photoOverride: override, next }
      })
      return boardOf(ctx, floor, station, session)
    }
  })

  /** "Send back": the packer found it wrong; it goes back to the picking run with the reason. */
  r.route({
    method: 'POST',
    url: '/shipping/orders/:shipmentId/send-back',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipmentId } = req.params as { shipmentId: string }
      const sh = await requireShipment(ctx.tx, shipmentId)
      const body = parse(sendBackBody, req.body)
      const station = stationOf(body.station)
      const session = await requireSession(ctx, station, 'pack')
      let floor = await loadFloor(ctx)
      const mine = shipMyClaim(floor, station, 'pack', Date.now())
      if (!mine || mine.shipmentId !== sh.id) throw badRequest('Only the bench holding this package can send it back.', 'not_yours')
      const reason = shipCleanSendBackReason(body.reason)
      const now = new Date()
      await ctx.tx.update(shipWorkClaims).set({ releasedAt: now, note: `${SHIP_SEND_BACK_PREFIX} ${reason}` }).where(eq(shipWorkClaims.id, mine.id))
      await ctx.tx
        .update(shipWorkClaims)
        .set({ releasedAt: now, note: 'sent back' })
        .where(and(eq(shipWorkClaims.shipmentId, sh.id), eq(shipWorkClaims.role, 'pick'), eq(shipWorkClaims.stationId, station), isNotNull(shipWorkClaims.finishedAt), isNull(shipWorkClaims.releasedAt)))
      floor = await loadFloor(ctx)
      const next = await takeNext(ctx, floor, session)
      await ctx.audit({ action: 'shipping.bench.send_back', entity: 'ship_shipment', entityId: sh.id, after: { station, operatorId: session.operatorId, reason, next } })
      return boardOf(ctx, floor, station, session)
    }
  })

  /** "Back": re-open the last box this bench packed. Refused once the carrier has it. */
  r.route({
    method: 'POST',
    url: '/shipping/bench/back',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const station = stationOf(parse(stationBody, req.body).station)
      const session = await requireSession(ctx, station, 'pack')
      const behind = await ctx.tx
        .select()
        .from(shipWorkClaims)
        .where(and(eq(shipWorkClaims.stationId, station), eq(shipWorkClaims.role, 'pack'), isNotNull(shipWorkClaims.finishedAt), isNull(shipWorkClaims.releasedAt)))
        .orderBy(desc(shipWorkClaims.finishedAt))
      for (const c of behind) {
        const [sh] = await ctx.tx.select().from(shipShipments).where(eq(shipShipments.id, c.shipmentId))
        if (!sh || !sh.packedAt) continue
        const code = sh.statusCode as ShipStatusCode
        if ((SHIP_STATUS_RANK[code] ?? 0) >= SHIP_STATUS_RANK.in_transit) {
          throw badRequest(
            `That parcel is already marked ${SHIP_STATUS_LABELS[code]}. Opening it again here would erase what the carrier said; change the stage on the order itself if you really mean to.`,
            'already_shipped'
          )
        }
        const now = new Date()
        await ctx.tx
          .update(shipWorkClaims)
          .set({ releasedAt: now, note: 'stepped back to the previous box' })
          .where(and(eq(shipWorkClaims.stationId, station), eq(shipWorkClaims.role, 'pack'), isNull(shipWorkClaims.finishedAt), isNull(shipWorkClaims.releasedAt)))
        const patch = shipStagePatch(
          { statusCode: code, packedAt: sh.packedAt.toISOString(), packedBy: sh.packedBy, statusSetAt: sh.statusSetAt?.toISOString() ?? null, statusSetBy: sh.statusSetBy },
          'to_pick',
          now.toISOString(),
          session.operatorId
        )
        await ctx.tx
          .update(shipShipments)
          .set({ packedAt: null, packedBy: null, statusCode: patch.statusCode, statusSetAt: patch.statusSetAt ? new Date(patch.statusSetAt) : null, statusSetBy: patch.statusSetBy })
          .where(eq(shipShipments.id, sh.id))
        await ctx.tx.update(shipWorkClaims).set({ finishedAt: null, heartbeatAt: now }).where(eq(shipWorkClaims.id, c.id))
        await ctx.tx.delete(shipWorkLog).where(and(eq(shipWorkLog.subjectId, sh.id), inArray(shipWorkLog.kind, ['pack', 'ship'])))
        await ctx.audit({ action: 'shipping.bench.back', entity: 'ship_shipment', entityId: sh.id, before: { packedAt: sh.packedAt, statusCode: sh.statusCode }, after: { packedAt: null, statusCode: patch.statusCode, station } })
        return board(ctx, station)
      }
      throw badRequest('There is nothing behind you: this is the first box.', 'nothing_behind')
    }
  })
}
