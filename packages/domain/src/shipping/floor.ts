/**
 * The floor: every show, break, buyer, card and package loaded right now, and
 * the views the screens read from them. Pure functions over plain rows, so the
 * API loads the rows once per request and every count on a screen comes from
 * the same arithmetic the tests check.
 *
 * Instants are ISO strings here; money is cents; weight is tenths of an ounce.
 */
import { isAnyLeagueTeam } from './teams'
import type { ShipBreakAudit, ShipBreakStatus, ShipLooseKind, ShipSport, ShipStatusCode } from './types'
import { SHIP_STATUS_CODES, SHIP_STATUS_RANK } from './types'
import {
  type BreakBagRow,
  type BreakStepState,
  type FloorPackages,
  blockedReason,
  canStartStep,
  isBreakReady,
  notReadyMessage,
  shipGate,
  sortBagRows,
  type ShipGate
} from './steps'
import {
  type ShipStationRole,
  type ShipWorkClaim,
  shipClaimState,
  shipHandedOverAt,
  shipHolderOf,
  shipNeedsRepick,
  shipPackUnderway,
  shipSendBackReason,
  shipSupersededIds
} from './stations'

export interface ShipFloorShow {
  id: string
  importId: string
  name: string | null
  eventName: string
  /** YYYY-MM-DD, or null when the upload gave no date. */
  eventDate: string | null
  stream: number
  streamsOnDate: number
  filename: string
  sport: ShipSport | null
  streamSessionId: string | null
  finishedAt: string | null
  finishedBy: string | null
  createdAt: string
}

export interface ShipFloorBreak {
  id: string
  showId: string
  breakLabel: string
  breakNumber: number
  sport: ShipSport | null
  status: ShipBreakStatus
  sleevedAt: string | null
  sleevedBy: string | null
  sortedAt: string | null
  sortedBy: string | null
  audit: ShipBreakAudit | null
}

export interface ShipFloorCustomer {
  id: string
  showId: string
  handle: string
  realName: string
  address: string
  isNew: boolean
  pages: number[]
}

export interface ShipFloorSlot {
  id: string
  showId: string
  breakId: string | null
  customerId: string
  breakLabel: string | null
  breakNumber: number | null
  looseKind: ShipLooseKind | null
  teamName: string
  orderRef: string | null
  priceCents: number
  isGiveaway: boolean
  topSleevedAt: string | null
  topSleevedBy: string | null
  baggedAt: string | null
  baggedBy: string | null
  pickedAt: string | null
  pickedBy: string | null
  slipPage: number | null
  slipPosition: number | null
}

export interface ShipFloorShipment {
  id: string
  showId: string
  customerId: string
  trackingNumber: string | null
  carrier: string | null
  serviceType: string | null
  weightTenthsOz: number | null
  statusCode: ShipStatusCode
  statusSetAt: string | null
  statusSetBy: string | null
  notes: string | null
  packedAt: string | null
  packedBy: string | null
  onHold: boolean
  heldReason: string | null
  queueOrder: number
  specialRequest: string | null
  specialRequestAt: string | null
  specialRequestBy: string | null
  photoOverride: string | null
}

export interface ShipFloorBag {
  breakId: string
  teamName: string
  baggedAt: string | null
  baggedBy: string | null
}

export interface ShipFloorAssignment {
  id: string
  breakId: string
  userId: string
  note: string | null
  assignedAt: string
}

export interface ShipFloor {
  shows: ShipFloorShow[]
  breaks: ShipFloorBreak[]
  customers: ShipFloorCustomer[]
  slots: ShipFloorSlot[]
  shipments: ShipFloorShipment[]
  bags: ShipFloorBag[]
  claims: ShipWorkClaim[]
  assignments: ShipFloorAssignment[]
  /** Pack photos per package. */
  photoCounts: Record<string, { products: number; box: number }>
  /** user id to display name, for every "by" on screen. */
  names: Record<string, string>
}

export function shipEmptyFloor(): ShipFloor {
  return { shows: [], breaks: [], customers: [], slots: [], shipments: [], bags: [], claims: [], assignments: [], photoCounts: {}, names: {} }
}

/* ---------------------------------------------------------------- shows */

export function shipShowLabel(show: Pick<ShipFloorShow, 'name' | 'eventName' | 'eventDate' | 'filename' | 'stream' | 'streamsOnDate'>): string {
  const parts: string[] = []
  const named = (show.name ?? '').trim() || show.eventName.trim()
  if (named) parts.push(named)
  else if (show.eventDate) parts.push(show.eventDate)
  else if (show.filename) parts.push(show.filename)
  else parts.push('Show')
  if (show.streamsOnDate > 1) parts.push(`stream ${show.stream}`)
  return parts.join(' · ')
}

/** Newest date first, undated last, then stream order. */
export function shipCompareShows(a: ShipFloorShow, b: ShipFloorShow): number {
  const ad = a.eventDate ?? ''
  const bd = b.eventDate ?? ''
  if (ad && bd && ad !== bd) return bd.localeCompare(ad)
  if (!ad !== !bd) return ad ? -1 : 1
  if (a.stream !== b.stream) return a.stream - b.stream
  return shipShowLabel(a).localeCompare(shipShowLabel(b)) || a.createdAt.localeCompare(b.createdAt)
}

/** The show the floor is on: the one picked, unless it is finished, else the first open one. */
export function shipActiveShow(shows: ShipFloorShow[], picked: string | null): ShipFloorShow | null {
  const open = [...shows].sort(shipCompareShows).filter((s) => !s.finishedAt)
  if (open.length === 0) return null
  return (picked ? open.find((s) => s.id === picked) : undefined) ?? open[0] ?? null
}

export function shipNextShowUp(shows: ShipFloorShow[], afterId: string): ShipFloorShow | null {
  return [...shows].sort(shipCompareShows).find((s) => !s.finishedAt && s.id !== afterId) ?? null
}

export function shipShowQueueSentence(shows: Array<{ finishedAt: string | null }>): string | null {
  if (shows.length <= 1 && !shows.some((s) => s.finishedAt)) return null
  const done = shows.filter((s) => s.finishedAt).length
  const left = shows.length - done
  if (left === 0) return `All ${shows.length} shows finished.`
  if (done === 0) return `${shows.length} shows loaded.`
  return `${left} of ${shows.length} shows left — ${done} finished.`
}

/** Number the streams on each date: the first upload of a day is stream 1. */
export function shipStreamNumbers(
  shows: Array<{ id: string; eventDate: string | null; createdAt: string }>
): Map<string, { stream: number; streamsOnDate: number }> {
  const byDate = new Map<string, typeof shows>()
  for (const s of shows) {
    const d = s.eventDate ?? ''
    const list = byDate.get(d)
    if (list) list.push(s)
    else byDate.set(d, [s])
  }
  const out = new Map<string, { stream: number; streamsOnDate: number }>()
  for (const list of byDate.values()) {
    const sorted = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    sorted.forEach((s, i) => out.set(s.id, { stream: i + 1, streamsOnDate: sorted.length }))
  }
  return out
}

/* --------------------------------------------------------------- stages */

export type ShipFulfillmentStage = 'to_pick' | 'put_together' | 'sent' | 'all_good' | 'exception' | 'returned'
export const SHIP_STAGES: ShipFulfillmentStage[] = ['to_pick', 'put_together', 'sent', 'all_good', 'exception', 'returned']
export const SHIP_STAGE_LABELS: Record<ShipFulfillmentStage, string> = {
  to_pick: 'To pick',
  put_together: 'Put together',
  sent: 'Sent',
  all_good: 'All good',
  exception: 'Exception',
  returned: 'Returned'
}
export function isShipStage(v: unknown): v is ShipFulfillmentStage {
  return typeof v === 'string' && (SHIP_STAGES as string[]).includes(v)
}

/** A package's stage follows its carrier status, and before that whether it is packed. */
export function shipDeriveStage(sh: { statusCode: ShipStatusCode; packedAt: string | null }): ShipFulfillmentStage {
  switch (sh.statusCode) {
    case 'returned':
      return 'returned'
    case 'exception':
      return 'exception'
    case 'delivered':
      return 'all_good'
    case 'in_transit':
    case 'out_for_delivery':
      return 'sent'
    case 'label_created':
      return 'put_together'
    default:
      return sh.packedAt ? 'put_together' : 'to_pick'
  }
}

/**
 * What a stage change writes. Moving back to "to pick" un-packs; moving forward
 * stamps the pack time once (the first packer keeps the credit); exception and
 * returned change only the status.
 */
export function shipStagePatch(
  sh: { statusCode: ShipStatusCode; packedAt: string | null; packedBy: string | null; statusSetAt: string | null; statusSetBy: string | null },
  stage: ShipFulfillmentStage,
  now: string,
  userId: string | null
): { packedAt: string | null; packedBy: string | null; statusCode: ShipStatusCode; statusSetAt: string | null; statusSetBy: string | null } {
  const status = (code: ShipStatusCode) => ({ statusCode: code, statusSetAt: now, statusSetBy: userId })
  const packed = { packedAt: sh.packedAt ?? now, packedBy: sh.packedAt ? sh.packedBy : userId }
  switch (stage) {
    case 'to_pick':
      return { packedAt: null, packedBy: null, ...status('not_shipped') }
    case 'put_together':
      return sh.statusCode === 'label_created'
        ? { ...packed, statusCode: sh.statusCode, statusSetAt: sh.statusSetAt, statusSetBy: sh.statusSetBy }
        : { ...packed, ...status('not_shipped') }
    case 'sent':
      return { ...packed, ...status('in_transit') }
    case 'all_good':
      return { ...packed, ...status('delivered') }
    case 'exception':
      return { packedAt: sh.packedAt, packedBy: sh.packedBy, ...status('exception') }
    case 'returned':
      return { packedAt: sh.packedAt, packedBy: sh.packedBy, ...status('returned') }
  }
}

/** Packed counts a label printed; shipped counts anything the carrier has. */
export function shipFloorPackages(shipments: ShipFloorShipment[]): FloorPackages {
  let packed = 0
  let shipped = 0
  for (const sh of shipments) {
    const rank = SHIP_STATUS_RANK[sh.statusCode] ?? 0
    if (sh.packedAt || rank >= 1) packed++
    if (rank >= 2) shipped++
  }
  return { total: shipments.length, packed, shipped }
}

/* ---------------------------------------------------------- the bench */

function bagRowTotal(audit: ShipBreakAudit | null, soldCount: number): number {
  const unsold = audit?.missingTeams?.length ?? 0
  const slate = audit && audit.maxTeams > 0 ? audit.maxTeams : 0
  return Math.max(soldCount + unsold, slate)
}

function groupBy<T>(rows: T[], key: (r: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const r of rows) {
    const k = key(r)
    if (k == null) continue
    const list = out.get(k)
    if (list) list.push(r)
    else out.set(k, [r])
  }
  return out
}

export function shipBreakStepState(br: ShipFloorBreak, slots: ShipFloorSlot[], bags: ShipFloorBag[]): BreakStepState {
  const missing = new Set(br.audit?.missingTeams ?? [])
  const unsoldBagged = bags.filter((b) => b.baggedAt && missing.has(b.teamName)).length
  return {
    breakId: br.id,
    breakLabel: br.breakLabel,
    sleeve: { at: br.sleevedAt, by: br.sleevedBy },
    sort: { at: br.sortedAt, by: br.sortedBy },
    baggedTeams: slots.filter((s) => s.baggedAt).length + unsoldBagged,
    totalTeams: bagRowTotal(br.audit, slots.length)
  }
}

export function shipStepStates(floor: ShipFloor, showId?: string | null): BreakStepState[] {
  const slotsByBreak = groupBy(floor.slots, (s) => s.breakId)
  const bagsByBreak = groupBy(floor.bags, (b) => b.breakId)
  return floor.breaks
    .filter((b) => !showId || b.showId === showId)
    .map((b) => shipBreakStepState(b, slotsByBreak.get(b.id) ?? [], bagsByBreak.get(b.id) ?? []))
}

/** Picking or packing a buyer is refused while any of their breaks is still on the bench. */
export function shipPackBlockedReason(floor: ShipFloor, breakIds: Array<string | null>): string | null {
  const wanted = new Set(breakIds.filter((b): b is string => !!b))
  if (!wanted.size) return null
  return notReadyMessage(shipStepStates(floor).filter((s) => wanted.has(s.breakId)))
}

/** Bagging a card is refused until its break is sleeved and sorted. */
export function shipBagBlockedReason(floor: ShipFloor, breakId: string | null): string | null {
  if (!breakId) return null
  const state = shipStepStates(floor).find((s) => s.breakId === breakId)
  if (!state || canStartStep('bag', state)) return null
  return blockedReason('bag', state) ?? 'That break is not ready to be bagged.'
}

/** Which other teams share a multi-team spot with this card. */
export function shipSpotPartners(slots: ReadonlyArray<{ id: string; breakId: string | null; orderRef: string | null; teamName: string }>): Map<string, string[]> {
  const byOrder = new Map<string, Array<{ id: string; teamName: string }>>()
  for (const s of slots) {
    if (!s.orderRef) continue
    const key = `${s.breakId ?? ''}|${s.orderRef}`
    byOrder.set(key, [...(byOrder.get(key) ?? []), { id: s.id, teamName: s.teamName }])
  }
  const out = new Map<string, string[]>()
  for (const group of byOrder.values()) {
    const teams = [...new Set(group.map((g) => g.teamName))]
    if (teams.length < 2) continue
    for (const g of group) out.set(g.id, teams.filter((t) => t !== g.teamName))
  }
  return out
}

export interface ShipBenchDetail {
  state: BreakStepState
  rows: BreakBagRow[]
  bagBlockedReason: string | null
  shipGate: ShipGate
}

/** Step 3's list: every sold card, plus every team nobody bought, in sticker order. */
export function shipBenchDetail(floor: ShipFloor, breakId: string): ShipBenchDetail | null {
  const br = floor.breaks.find((b) => b.id === breakId)
  if (!br) return null
  const slots = floor.slots.filter((s) => s.breakId === breakId)
  const bags = floor.bags.filter((b) => b.breakId === breakId)
  const bagged = new Map(bags.map((b) => [b.teamName, b]))
  const customers = new Map(floor.customers.map((c) => [c.id, c]))
  const partners = shipSpotPartners(slots)
  const rows: BreakBagRow[] = slots.map((s) => {
    const c = customers.get(s.customerId)
    return {
      teamName: s.teamName,
      spotWith: partners.get(s.id) ?? [],
      handle: c?.handle ?? null,
      realName: c?.realName ?? '',
      slotId: s.id,
      bagged: !!s.baggedAt,
      baggedAt: s.baggedAt,
      orderId: s.orderRef,
      buyOrder: null,
      slipPage: s.slipPage,
      slipPosition: s.slipPosition,
      isGiveaway: s.isGiveaway,
      readable: isAnyLeagueTeam(s.teamName)
    }
  })
  for (const teamName of br.audit?.missingTeams ?? []) {
    const bag = bagged.get(teamName)
    rows.push({
      teamName,
      spotWith: [],
      handle: null,
      realName: '',
      slotId: null,
      bagged: !!bag?.baggedAt,
      baggedAt: bag?.baggedAt ?? null,
      orderId: null,
      buyOrder: null,
      slipPage: null,
      slipPosition: null,
      isGiveaway: false,
      readable: true
    })
  }
  const state = shipBreakStepState(br, slots, bags)
  const showShipments = floor.shipments.filter((s) => s.showId === br.showId)
  return {
    state,
    rows: sortBagRows(rows),
    bagBlockedReason: blockedReason('bag', state),
    shipGate: shipGate(breakId, shipStepStates(floor, br.showId), shipFloorPackages(showShipments))
  }
}

/** Packed and shipped stick; otherwise any bagged card means the break is being picked. */
export function shipRecomputeBreakStatus(current: ShipBreakStatus, baggedCards: number): ShipBreakStatus {
  if (current === 'packed' || current === 'shipped') return current
  return baggedCards === 0 ? 'pending' : 'picking'
}

/* --------------------------------------------------------------- orders */

export interface ShipOrderTeam {
  slotId: string
  teamName: string
  priceCents: number
  bagged: boolean
  baggedAt: string | null
  picked: boolean
  pickedAt: string | null
  pickedBy: string | null
  topSleeved: boolean
  isGiveaway: boolean
  orderRef: string | null
  spotWith: string[]
}

export interface ShipOrderBreak {
  breakId: string | null
  breakLabel: string | null
  breakNumber: number | null
  looseKind: ShipLooseKind | null
  teams: ShipOrderTeam[]
  valueCents: number
  picked: number
  total: number
}

export interface ShipOrderRow {
  id: string
  showId: string
  customerId: string
  customer: { handle: string; realName: string; address: string; isNew: boolean; pages: number[] }
  trackingNumber: string | null
  carrier: string | null
  serviceType: string | null
  weightTenthsOz: number | null
  statusCode: ShipStatusCode
  statusSetAt: string | null
  stage: ShipFulfillmentStage
  notes: string | null
  specialRequest: string | null
  onHold: boolean
  heldReason: string | null
  queueOrder: number
  packedAt: string | null
  packedByName: string | null
  breaks: ShipOrderBreak[]
  breakCount: number
  valueCents: number
  orderRefs: string[]
  cardCount: number
  topSleevedCount: number
  giveawayCount: number
  pick: { picked: number; total: number }
  photos: { products: number; box: number }
  photoOverride: string | null
}

function compareBreakGroups(a: ShipOrderBreak, b: ShipOrderBreak): number {
  if (a.breakNumber === null && b.breakNumber === null) return (a.breakLabel ?? '').localeCompare(b.breakLabel ?? '')
  if (a.breakNumber === null) return 1
  if (b.breakNumber === null) return -1
  return a.breakNumber - b.breakNumber || (a.breakLabel ?? '').localeCompare(b.breakLabel ?? '')
}

function orderBreaksFor(slots: ShipFloorSlot[]): ShipOrderBreak[] {
  const partners = shipSpotPartners(slots)
  const groups = new Map<string, ShipOrderBreak>()
  for (const s of slots) {
    const key = s.breakId ?? `loose:${s.looseKind ?? ''}`
    let g = groups.get(key)
    if (!g) {
      g = { breakId: s.breakId, breakLabel: s.breakLabel, breakNumber: s.breakNumber, looseKind: s.breakId ? null : s.looseKind, teams: [], valueCents: 0, picked: 0, total: 0 }
      groups.set(key, g)
    }
    g.teams.push({
      slotId: s.id,
      teamName: s.teamName,
      priceCents: s.priceCents,
      bagged: !!s.baggedAt,
      baggedAt: s.baggedAt,
      picked: !!s.pickedAt,
      pickedAt: s.pickedAt,
      pickedBy: s.pickedBy,
      topSleeved: !!s.topSleevedAt,
      isGiveaway: s.isGiveaway,
      orderRef: s.orderRef,
      spotWith: partners.get(s.id) ?? []
    })
    g.valueCents += s.priceCents
    g.total += 1
    if (s.pickedAt) g.picked += 1
  }
  return [...groups.values()].sort(compareBreakGroups)
}

export function shipOrderRow(floor: ShipFloor, sh: ShipFloorShipment, slotsByCustomer?: Map<string, ShipFloorSlot[]>): ShipOrderRow {
  const c = floor.customers.find((x) => x.id === sh.customerId)
  const slots = slotsByCustomer?.get(sh.customerId) ?? floor.slots.filter((s) => s.customerId === sh.customerId)
  const breaks = orderBreaksFor(slots)
  const refs = [...new Set(slots.map((s) => s.orderRef).filter((r): r is string => !!r))]
  return {
    id: sh.id,
    showId: sh.showId,
    customerId: sh.customerId,
    customer: { handle: c?.handle ?? '', realName: c?.realName ?? '', address: c?.address ?? '', isNew: c?.isNew ?? false, pages: c?.pages ?? [] },
    trackingNumber: sh.trackingNumber,
    carrier: sh.carrier,
    serviceType: sh.serviceType,
    weightTenthsOz: sh.weightTenthsOz,
    statusCode: sh.statusCode,
    statusSetAt: sh.statusSetAt,
    stage: shipDeriveStage(sh),
    notes: sh.notes,
    specialRequest: sh.specialRequest,
    onHold: sh.onHold,
    heldReason: sh.heldReason,
    queueOrder: sh.queueOrder,
    packedAt: sh.packedAt,
    packedByName: sh.packedBy ? (floor.names[sh.packedBy] ?? null) : null,
    breaks,
    breakCount: breaks.filter((b) => b.breakId).length,
    valueCents: slots.reduce((n, s) => n + s.priceCents, 0),
    orderRefs: refs,
    cardCount: slots.length,
    topSleevedCount: slots.filter((s) => s.topSleevedAt).length,
    giveawayCount: slots.filter((s) => s.isGiveaway).length,
    pick: { picked: slots.filter((s) => s.pickedAt).length, total: slots.length },
    photos: floor.photoCounts[sh.id] ?? { products: 0, box: 0 },
    photoOverride: sh.photoOverride
  }
}

/** Packages in slip order: oldest show first, then the page the buyer's slip starts on. */
export function shipOrderRows(floor: ShipFloor, showId?: string | null): ShipOrderRow[] {
  const showRank = new Map(
    [...floor.shows]
      .sort((a, b) => (a.eventDate ?? '9999').localeCompare(b.eventDate ?? '9999') || a.createdAt.localeCompare(b.createdAt))
      .map((s, i) => [s.id, i])
  )
  const slotsByCustomer = groupBy(floor.slots, (s) => s.customerId)
  const rows = floor.shipments.filter((s) => !showId || s.showId === showId).map((sh) => shipOrderRow(floor, sh, slotsByCustomer))
  const firstPage = (o: ShipOrderRow) => o.customer.pages.reduce((m, p) => (p > 0 && p < m ? p : m), Number.POSITIVE_INFINITY)
  return rows.sort(
    (a, b) =>
      (showRank.get(a.showId) ?? 0) - (showRank.get(b.showId) ?? 0) ||
      firstPage(a) - firstPage(b) ||
      a.customer.handle.toLowerCase().localeCompare(b.customer.handle.toLowerCase())
  )
}

/* --------------------------------------------------------------- breaks */

export interface ShipBreakSummary {
  id: string
  showId: string
  breakLabel: string
  breakNumber: number
  sport: ShipSport | null
  status: ShipBreakStatus
  totalTeams: number
  baggedTeams: number
  cards: number
  baggedCards: number
  topSleevedCards: number
  giveawayCount: number
  customerCount: number
  valueCents: number
  audit: ShipBreakAudit | null
  assignees: Array<{ userId: string; name: string }>
  sleevedAt: string | null
  sortedAt: string | null
  ready: boolean
}

export function shipBreakSummaries(floor: ShipFloor, showId?: string | null): ShipBreakSummary[] {
  const slotsByBreak = groupBy(floor.slots, (s) => s.breakId)
  const bagsByBreak = groupBy(floor.bags, (b) => b.breakId)
  const assignByBreak = groupBy(floor.assignments, (a) => a.breakId)
  return floor.breaks
    .filter((b) => !showId || b.showId === showId)
    .map((br) => {
      const slots = slotsByBreak.get(br.id) ?? []
      const state = shipBreakStepState(br, slots, bagsByBreak.get(br.id) ?? [])
      return {
        id: br.id,
        showId: br.showId,
        breakLabel: br.breakLabel,
        breakNumber: br.breakNumber,
        sport: br.sport,
        status: br.status,
        totalTeams: state.totalTeams,
        baggedTeams: state.baggedTeams,
        cards: slots.length,
        baggedCards: slots.filter((s) => s.baggedAt).length,
        topSleevedCards: slots.filter((s) => s.topSleevedAt).length,
        giveawayCount: slots.filter((s) => s.isGiveaway).length,
        customerCount: new Set(slots.map((s) => s.customerId)).size,
        valueCents: slots.reduce((n, s) => n + s.priceCents, 0),
        audit: br.audit,
        assignees: (assignByBreak.get(br.id) ?? []).map((a) => ({ userId: a.userId, name: floor.names[a.userId] ?? 'Former member' })),
        sleevedAt: br.sleevedAt,
        sortedAt: br.sortedAt,
        ready: isBreakReady(state)
      }
    })
    .sort((a, b) => a.breakNumber - b.breakNumber || a.breakLabel.localeCompare(b.breakLabel))
}

/* ------------------------------------------------------------- stations */

export interface ShipStationOrder {
  shipmentId: string
  handle: string
  realName: string
  cardsTotal: number
  cardsPicked: number
  onHold: boolean
  heldByName: string | null
  heldStale: boolean
  mine: boolean
  readyAt: string | null
  sentBackReason: string | null
}

export function shipClaimsByShipment(claims: ShipWorkClaim[]): Map<string, ShipWorkClaim[]> {
  return groupBy(claims, (c) => c.shipmentId)
}

export function shipStationOrder(floor: ShipFloor, o: ShipOrderRow, claims: ShipWorkClaim[], station: string, now: number): ShipStationOrder {
  const held = shipHolderOf(claims, 'pack', now) ?? shipHolderOf(claims, 'pick', now)
  const dead = shipSupersededIds(claims)
  const other = held && held.stationId !== station
  return {
    shipmentId: o.id,
    handle: o.customer.handle,
    realName: o.customer.realName,
    cardsTotal: o.cardCount,
    cardsPicked: o.pick.picked,
    onHold: o.onHold,
    heldByName: other ? (held.operatorId ? (floor.names[held.operatorId] ?? 'Someone') : 'Someone') : null,
    heldStale: held ? shipClaimState(held, dead, now) === 'stale' : false,
    mine: held?.stationId === station,
    readyAt: shipHandedOverAt(claims),
    sentBackReason: shipSendBackReason(claims)
  }
}

/** Packages a picker may take: not packed, not on hold, not handed over, not held by another bench. */
export function shipPickableOrders(floor: ShipFloor, orders: ShipOrderRow[], station: string, now: number): ShipStationOrder[] {
  const byShipment = shipClaimsByShipment(floor.claims)
  return orders
    .filter((o) => !o.onHold && !o.packedAt)
    .map((o) => shipStationOrder(floor, o, byShipment.get(o.id) ?? [], station, now))
    .filter((o) => o.readyAt === null)
    .filter((o) => o.mine || !o.heldByName)
}

/** The pack queue: handed over and not yet packed, oldest hand-off first. */
export function shipPackQueue(floor: ShipFloor, orders: ShipOrderRow[], station: string, now: number): ShipStationOrder[] {
  const byShipment = shipClaimsByShipment(floor.claims)
  return orders
    .filter((o) => !o.onHold && !o.packedAt)
    .map((o) => shipStationOrder(floor, o, byShipment.get(o.id) ?? [], station, now))
    .filter((o) => o.readyAt !== null)
    .filter((o) => o.mine || !o.heldByName)
    .sort((a, b) => (a.readyAt ?? '').localeCompare(b.readyAt ?? '') || a.shipmentId.localeCompare(b.shipmentId))
}

export function shipPickingRemaining(floor: ShipFloor, orders: ShipOrderRow[]): number {
  const byShipment = shipClaimsByShipment(floor.claims)
  return orders.filter((o) => !o.onHold && !o.packedAt && shipHandedOverAt(byShipment.get(o.id) ?? []) === null).length
}

export function shipPackingRemaining(floor: ShipFloor, orders: ShipOrderRow[]): number {
  const byShipment = shipClaimsByShipment(floor.claims)
  return orders.filter((o) => {
    if (o.onHold || o.packedAt) return false
    const claims = byShipment.get(o.id) ?? []
    return shipHandedOverAt(claims) !== null || shipPackUnderway(claims) || shipNeedsRepick(claims)
  }).length
}

/** The claim this station holds for this job, if it still holds it. */
export function shipMyClaim(floor: ShipFloor, station: string, role: ShipStationRole, now: number): ShipWorkClaim | null {
  const byShipment = shipClaimsByShipment(floor.claims)
  for (const c of floor.claims) {
    if (c.stationId !== station || c.role !== role || c.releasedAt || c.finishedAt) continue
    if (shipHolderOf(byShipment.get(c.shipmentId) ?? [], role, now)?.id === c.id) return c
  }
  return null
}

/* ---------------------------------------------------------------- sales */

export function shipVipThreshold(valuesCents: number[]): number {
  const vals = valuesCents.filter((v) => Number.isFinite(v)).sort((a, b) => b - a)
  if (vals.length === 0) return 0
  const idx = Math.ceil(vals.length * 0.2) - 1
  return vals[Math.max(0, Math.min(idx, vals.length - 1))] ?? 0
}

/** An average in whole cents, rounded half up. */
function avgCents(total: number, n: number): number {
  return n > 0 ? Math.round(total / n) : 0
}

export interface ShipSalesBreakRow {
  breakId: string | null
  breakLabel: string | null
  breakNumber: number | null
  cards: number
  paidCards: number
  giveaways: number
  customers: number
  revenueCents: number
  avgCardCents: number
}

export interface ShipSalesCustomerRow {
  shipmentId: string
  handle: string
  realName: string
  cards: number
  paidCards: number
  giveaways: number
  breaks: number
  revenueCents: number
  stage: ShipFulfillmentStage
  onHold: boolean
  isNew: boolean
}

export interface ShipSalesSummary {
  revenueCents: number
  cardCount: number
  paidCardCount: number
  giveawayCount: number
  customerCount: number
  breakCount: number
  avgOrderCents: number
  avgCardCents: number
  vipThresholdCents: number
  stageCounts: Record<ShipFulfillmentStage, number>
  statusCounts: Record<ShipStatusCode, number>
  byBreak: ShipSalesBreakRow[]
  byCustomer: ShipSalesCustomerRow[]
  topCustomers: ShipSalesCustomerRow[]
}

export function shipEmptyStageCounts(): Record<ShipFulfillmentStage, number> {
  return { to_pick: 0, put_together: 0, sent: 0, all_good: 0, exception: 0, returned: 0 }
}

export function shipSales(floor: ShipFloor, showId?: string | null): ShipSalesSummary {
  const orders = shipOrderRows(floor, showId)
  const stageCounts = shipEmptyStageCounts()
  const statusCounts = Object.fromEntries(SHIP_STATUS_CODES.map((c) => [c, 0])) as Record<ShipStatusCode, number>
  const byCustomer: ShipSalesCustomerRow[] = []
  const breakAgg = new Map<string, ShipSalesBreakRow & { set: Set<string> }>()
  let revenue = 0
  let cards = 0
  let paid = 0
  let giveaways = 0
  for (const o of orders) {
    stageCounts[o.stage] += 1
    statusCounts[o.statusCode] += 1
    let custPaid = 0
    let custGive = 0
    for (const g of o.breaks) {
      const key = g.breakId ?? `loose:${g.looseKind ?? ''}`
      let row = breakAgg.get(key)
      if (!row) {
        row = { breakId: g.breakId, breakLabel: g.breakLabel, breakNumber: g.breakNumber, cards: 0, paidCards: 0, giveaways: 0, customers: 0, revenueCents: 0, avgCardCents: 0, set: new Set() }
        breakAgg.set(key, row)
      }
      for (const t of g.teams) {
        row.cards += 1
        if (t.isGiveaway) {
          row.giveaways += 1
          custGive += 1
        } else {
          row.paidCards += 1
          custPaid += 1
        }
        row.revenueCents += t.priceCents
        row.set.add(o.customerId)
      }
    }
    revenue += o.valueCents
    cards += o.cardCount
    paid += custPaid
    giveaways += custGive
    byCustomer.push({
      shipmentId: o.id,
      handle: o.customer.handle,
      realName: o.customer.realName,
      cards: o.cardCount,
      paidCards: custPaid,
      giveaways: custGive,
      breaks: o.breakCount,
      revenueCents: o.valueCents,
      stage: o.stage,
      onHold: o.onHold,
      isNew: o.customer.isNew
    })
  }
  const byBreak = [...breakAgg.values()]
    .map(({ set, ...r }) => ({ ...r, customers: set.size, avgCardCents: avgCents(r.revenueCents, r.paidCards) }))
    .sort((a, b) => compareBreakGroups({ ...a, looseKind: null, teams: [], valueCents: 0, picked: 0, total: 0 }, { ...b, looseKind: null, teams: [], valueCents: 0, picked: 0, total: 0 }))
  const sorted = [...byCustomer].sort((a, b) => b.revenueCents - a.revenueCents)
  return {
    revenueCents: revenue,
    cardCount: cards,
    paidCardCount: paid,
    giveawayCount: giveaways,
    customerCount: orders.length,
    breakCount: floor.breaks.filter((b) => !showId || b.showId === showId).length,
    avgOrderCents: avgCents(revenue, orders.length),
    avgCardCents: avgCents(revenue, paid),
    vipThresholdCents: shipVipThreshold(orders.map((o) => o.valueCents)),
    stageCounts,
    statusCounts,
    byBreak,
    byCustomer: sorted,
    topCustomers: sorted.slice(0, 10)
  }
}
