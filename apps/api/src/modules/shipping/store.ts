import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import {
  members,
  shipBreakAssignments,
  shipBreakTeamBags,
  shipBreaks,
  shipCustomers,
  shipDocuments,
  shipPackPhotos,
  shipSettings,
  shipShipments,
  shipShows,
  shipTeamSlots,
  shipWorkClaims,
  shipWorkLog,
  users
} from '@cfo/db'
import {
  type ShipBreakAudit,
  type ShipBreakStatus,
  type ShipFloor,
  type ShipFloorShow,
  type ShipLooseKind,
  type ShipSport,
  type ShipStationRole,
  type ShipStatusCode,
  type ShipWorkClaim,
  isShipSport,
  isShipStatusCode,
  shipActiveShow,
  shipRecomputeBreakStatus
} from '@cfo/domain'
import type { OrgCtx } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { uuidOrNil } from '../../platform/validate'

/**
 * Reading and writing the floor for one request. Every query runs on ctx.tx,
 * which withOrg has already scoped to this workspace: none of them names the
 * workspace, and none needs to. The one exception is the member list, a
 * platform table outside row-level security, which is filtered by org
 * explicitly.
 */

type Tx = OrgCtx['tx']

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null)

export function toShowRow(s: typeof shipShows.$inferSelect): ShipFloorShow {
  return {
    id: s.id,
    importId: s.importId,
    name: s.name,
    eventName: s.eventName,
    eventDate: s.eventDate,
    stream: s.stream,
    streamsOnDate: s.streamsOnDate,
    filename: s.filename,
    sport: isShipSport(s.sport) ? s.sport : null,
    streamSessionId: s.streamSessionId,
    finishedAt: iso(s.finishedAt),
    finishedBy: s.finishedBy,
    createdAt: s.createdAt.toISOString()
  }
}

export function toClaim(c: typeof shipWorkClaims.$inferSelect): ShipWorkClaim {
  return {
    id: c.id,
    shipmentId: c.shipmentId,
    role: c.role === 'pack' ? 'pack' : 'pick',
    stationId: c.stationId,
    operatorId: c.operatorId,
    claimedAt: c.claimedAt.toISOString(),
    heartbeatAt: c.heartbeatAt.toISOString(),
    finishedAt: iso(c.finishedAt),
    releasedAt: iso(c.releasedAt),
    supersedes: c.supersedes,
    note: c.note
  }
}

/** Display names for the workspace's members, by user id. */
export async function memberNames(ctx: OrgCtx): Promise<Record<string, string>> {
  const rows = await ctx.tx
    .select({ id: users.id, name: users.name, email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.organizationId, ctx.org.id))
  const out: Record<string, string> = {}
  for (const r of rows) out[r.id] = r.name?.trim() || r.email
  return out
}

/** Every member with their role, for the bench roster and the crew handout. */
export async function memberList(ctx: OrgCtx): Promise<Array<{ userId: string; name: string; role: string }>> {
  const rows = await ctx.tx
    .select({ id: users.id, name: users.name, email: users.email, role: members.role })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.organizationId, ctx.org.id))
  return rows.map((r) => ({ userId: r.id, name: r.name?.trim() || r.email, role: r.role })).sort((a, b) => a.name.localeCompare(b.name))
}

/** Load everything on the floor. Optionally one show only. */
export async function loadFloor(ctx: OrgCtx, opts: { showId?: string | null } = {}): Promise<ShipFloor> {
  const tx = ctx.tx
  const showFilter = opts.showId ? eq(shipShows.id, opts.showId) : undefined
  const shows = (await tx.select().from(shipShows).where(showFilter)).map(toShowRow)
  const showIds = shows.map((s) => s.id)
  if (!showIds.length) return { shows, breaks: [], customers: [], slots: [], shipments: [], bags: [], claims: [], assignments: [], photoCounts: {}, names: await memberNames(ctx) }
  const sid = opts.showId ?? null
  // One transaction is one connection: queries run one after another.
  const breaks = await tx.select().from(shipBreaks).where(sid ? eq(shipBreaks.showId, sid) : undefined)
  const customers = await tx.select().from(shipCustomers).where(sid ? eq(shipCustomers.showId, sid) : undefined)
  const slots = await tx.select().from(shipTeamSlots).where(sid ? eq(shipTeamSlots.showId, sid) : undefined)
  const shipments = await tx.select().from(shipShipments).where(sid ? eq(shipShipments.showId, sid) : undefined)
  const names = await memberNames(ctx)
  const breakIds = breaks.map((b) => b.id)
  const shipmentIds = shipments.map((s) => s.id)
  // Everything hangs off a show and goes when it goes, so the whole floor needs no filter; one show filters by its rows.
  const byBreak = (col: AnyPgColumn) => (sid ? inArray(col, breakIds) : undefined)
  const byShipment = (col: AnyPgColumn) => (sid ? inArray(col, shipmentIds) : undefined)
  const bags = breakIds.length ? await tx.select().from(shipBreakTeamBags).where(byBreak(shipBreakTeamBags.breakId)) : []
  const assignments = breakIds.length ? await tx.select().from(shipBreakAssignments).where(byBreak(shipBreakAssignments.breakId)) : []
  const claims = shipmentIds.length ? await tx.select().from(shipWorkClaims).where(byShipment(shipWorkClaims.shipmentId)) : []
  const photos = shipmentIds.length
    ? await tx.select({ shipmentId: shipPackPhotos.shipmentId, kind: shipPackPhotos.kind }).from(shipPackPhotos).where(byShipment(shipPackPhotos.shipmentId))
    : []
  const photoCounts: ShipFloor['photoCounts'] = {}
  for (const p of photos) {
    const c = (photoCounts[p.shipmentId] ??= { products: 0, box: 0 })
    if (p.kind === 'products') c.products++
    else c.box++
  }
  return {
    shows,
    breaks: breaks.map((b) => ({
      id: b.id,
      showId: b.showId,
      breakLabel: b.breakLabel,
      breakNumber: b.breakNumber,
      sport: isShipSport(b.sport) ? b.sport : null,
      status: (['pending', 'picking', 'packed', 'shipped'].includes(b.status) ? b.status : 'pending') as ShipBreakStatus,
      sleevedAt: iso(b.sleevedAt),
      sleevedBy: b.sleevedBy,
      sortedAt: iso(b.sortedAt),
      sortedBy: b.sortedBy,
      audit: (b.audit as ShipBreakAudit | null) ?? null
    })),
    customers: customers.map((c) => ({ id: c.id, showId: c.showId, handle: c.handle, realName: c.realName, address: c.address, isNew: c.isNew, pages: c.pages ?? [] })),
    slots: slots.map((s) => ({
      id: s.id,
      showId: s.showId,
      breakId: s.breakId,
      customerId: s.customerId,
      breakLabel: s.breakLabel,
      breakNumber: s.breakNumber,
      looseKind: (s.looseKind === 'giveaway' || s.looseKind === 'nobreak' ? s.looseKind : null) as ShipLooseKind | null,
      teamName: s.teamName,
      orderRef: s.orderRef,
      priceCents: s.priceCents,
      isGiveaway: s.isGiveaway,
      topSleevedAt: iso(s.topSleevedAt),
      topSleevedBy: s.topSleevedBy,
      baggedAt: iso(s.baggedAt),
      baggedBy: s.baggedBy,
      pickedAt: iso(s.pickedAt),
      pickedBy: s.pickedBy,
      slipPage: s.slipPage,
      slipPosition: s.slipPosition
    })),
    shipments: shipments.map((s) => ({
      id: s.id,
      showId: s.showId,
      customerId: s.customerId,
      trackingNumber: s.trackingNumber,
      carrier: s.carrier,
      serviceType: s.serviceType,
      weightTenthsOz: s.weightTenthsOz,
      statusCode: (isShipStatusCode(s.statusCode) ? s.statusCode : 'not_shipped') as ShipStatusCode,
      statusSetAt: iso(s.statusSetAt),
      statusSetBy: s.statusSetBy,
      notes: s.notes,
      packedAt: iso(s.packedAt),
      packedBy: s.packedBy,
      onHold: s.onHold,
      heldReason: s.heldReason,
      queueOrder: s.queueOrder,
      specialRequest: s.specialRequest,
      specialRequestAt: iso(s.specialRequestAt),
      specialRequestBy: s.specialRequestBy,
      photoOverride: s.photoOverride
    })),
    bags: bags.map((b) => ({ breakId: b.breakId, teamName: b.teamName, baggedAt: iso(b.baggedAt), baggedBy: b.baggedBy })),
    claims: claims.map(toClaim),
    assignments: assignments.map((a) => ({ id: a.id, breakId: a.breakId, userId: a.userId, note: a.note, assignedAt: a.assignedAt.toISOString() })),
    photoCounts,
    names
  }
}

/* ------------------------------------------------------------- settings */

export async function getSetting<T>(tx: Tx, key: string): Promise<T | null> {
  const [row] = await tx.select().from(shipSettings).where(eq(shipSettings.key, key))
  return (row?.value as T | undefined) ?? null
}

export async function setSetting(ctx: OrgCtx, key: string, value: unknown): Promise<void> {
  await ctx.tx
    .insert(shipSettings)
    .values({ orgId: ctx.org.id, key, value: value as never, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [shipSettings.orgId, shipSettings.key], set: { value: value as never, updatedAt: new Date() } })
}

export const ACTIVE_SHOW_KEY = 'activeShow'
export const PHOTOS_REQUIRED_KEY = 'packPhotosRequired'

/** The show everybody on the floor is working, and the one a lead picked. */
export async function activeShowOf(ctx: OrgCtx, shows: ShipFloorShow[]): Promise<{ active: ShipFloorShow | null; pickedId: string | null }> {
  const picked = await getSetting<{ id: string }>(ctx.tx, ACTIVE_SHOW_KEY)
  return { active: shipActiveShow(shows, picked?.id ?? null), pickedId: picked?.id ?? null }
}

/* -------------------------------------------------------------- lookups */

export async function requireShow(tx: Tx, id: string) {
  const [s] = await tx.select().from(shipShows).where(eq(shipShows.id, uuidOrNil(id)))
  if (!s) throw notFound('That show')
  return s
}

export async function requireBreak(tx: Tx, id: string) {
  const [b] = await tx.select().from(shipBreaks).where(eq(shipBreaks.id, uuidOrNil(id)))
  if (!b) throw notFound('That break')
  return b
}

export async function requireSlot(tx: Tx, id: string) {
  const [s] = await tx.select().from(shipTeamSlots).where(eq(shipTeamSlots.id, uuidOrNil(id)))
  if (!s) throw notFound('That card')
  return s
}

export async function requireShipment(tx: Tx, id: string) {
  const [s] = await tx.select().from(shipShipments).where(eq(shipShipments.id, uuidOrNil(id)))
  if (!s) throw notFound('That package')
  return s
}

export async function showDocuments(tx: Tx, showId: string) {
  return tx.select().from(shipDocuments).where(eq(shipDocuments.showId, showId))
}

/* ------------------------------------------------------ break status */

/** Keep a break's status in step with its bag ticks (packed and shipped stick). */
export async function recomputeBreakStatus(tx: Tx, breakId: string | null): Promise<void> {
  if (!breakId) return
  const [br] = await tx.select({ status: shipBreaks.status }).from(shipBreaks).where(eq(shipBreaks.id, breakId))
  if (!br) return
  const bagged = await tx
    .select({ id: shipTeamSlots.id })
    .from(shipTeamSlots)
    .where(and(eq(shipTeamSlots.breakId, breakId), isNotNull(shipTeamSlots.baggedAt)))
  const next = shipRecomputeBreakStatus(br.status as ShipBreakStatus, bagged.length)
  if (next !== br.status) await tx.update(shipBreaks).set({ status: next }).where(eq(shipBreaks.id, breakId))
}

/* ------------------------------------------------------------ work log */

export async function logWork(
  ctx: OrgCtx,
  e: { kind: 'sleeve' | 'sort' | 'bag' | 'pick' | 'pack' | 'ship' | 'break_done'; subjectId: string; showId: string | null; breakLabel?: string | null; userId: string | null; units?: number }
): Promise<void> {
  await ctx.tx.insert(shipWorkLog).values({
    orgId: ctx.org.id,
    kind: e.kind,
    subjectId: e.subjectId,
    showId: e.showId,
    breakLabel: e.breakLabel ?? null,
    userId: e.userId,
    finishedAt: new Date(),
    units: e.units ?? 1
  })
}

/* ------------------------------------------------------------- stations */

const STATION_RE = /^[A-Za-z0-9_-]{6,64}$/

/** The bench a request comes from: a random id each browser keeps for itself. */
export function stationOf(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!STATION_RE.test(s)) throw badRequest('This screen has no bench id. Reload the page and try again.', 'no_station')
  return s
}

export async function liveClaims(tx: Tx, shipmentIds: string[]): Promise<ShipWorkClaim[]> {
  if (!shipmentIds.length) return []
  return (await tx.select().from(shipWorkClaims).where(inArray(shipWorkClaims.shipmentId, shipmentIds))).map(toClaim)
}

export async function releaseStationClaims(tx: Tx, station: string, note: string): Promise<number> {
  const rows = await tx
    .update(shipWorkClaims)
    .set({ releasedAt: new Date(), note })
    .where(and(eq(shipWorkClaims.stationId, station), isNull(shipWorkClaims.releasedAt), isNull(shipWorkClaims.finishedAt)))
    .returning({ id: shipWorkClaims.id })
  return rows.length
}

export type { ShipStationRole, ShipSport }
