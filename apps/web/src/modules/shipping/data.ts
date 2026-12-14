import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  ShipBagRow,
  ShipBreakStepState,
  ShipBreakSummary,
  ShipGate,
  ShipFloorShow,
  ShipOrderRow,
  ShipSalesSummary,
  ShipStepView,
  ShipSupplyPlan,
  ShipSupplyPlanCosted
} from '@cfo/domain'
import { api, orgApi } from '../../lib/api'
import { useWorkspace } from '../../lib/session'

/**
 * Talking to the shipping API. Every query key starts with the workspace and
 * 'shipping', so one invalidation after a write refreshes every shipping
 * screen at once, the way the floor expects: what one bench does, the others
 * see on their next look.
 */

export function useShipKey(): readonly string[] {
  return ['ws', useWorkspace().org.slug, 'shipping']
}

export function useShipUrl(): (path: string) => string {
  const slug = useWorkspace().org.slug
  return (path: string) => orgApi(slug, `/shipping${path}`)
}

/** GET a shipping path; refetches on an interval when asked (the bench and Today do). */
export function useShip<T>(path: string | null, opts: { refetchMs?: number } = {}) {
  const key = useShipKey()
  const url = useShipUrl()
  return useQuery({
    queryKey: [...key, path],
    queryFn: () => api.get<T>(url(path!)),
    enabled: path !== null,
    refetchInterval: opts.refetchMs ?? false
  })
}

/** A write; on success every shipping query is refreshed. */
export function useShipWrite<V, R = unknown>(fn: (v: V, url: (path: string) => string) => Promise<R>, onDone?: (r: R) => void) {
  const qc = useQueryClient()
  const key = useShipKey()
  const url = useShipUrl()
  return useMutation({
    mutationFn: (v: V) => fn(v, url),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: key })
      onDone?.(r)
    }
  })
}

/* ----------------------------------------------------------- responses */

export interface ShowSummary extends ShipFloorShow {
  label: string
  breaks: number
  breaksDone: number
  packages: number
  packagesPacked: number
  packagesOut: number
  hasSlip: boolean
  slipPages: number
}

export interface FloorResponse {
  hasDataset: boolean
  shows: ShowSummary[]
  activeShowId: string | null
  pickedShowId: string | null
  queueSentence: string | null
  totals: {
    packages: number
    cards: number
    valueCents: number
    cardsToBag: number
    looseCards: number
    looseBagged: number
    onHold: number
    specialRequests: number
    openWarnings: number
    unassignedBreaks: number
    withTracking: number
  }
  stageCounts: Record<string, number>
  breaks: ShipBreakSummary[]
  collisions: Array<{ breakId: string; breakLabel: string; teamName: string; handles: string[] }>
  allPacked: boolean
  photosRequired: boolean
  can: { manage: boolean; pack: boolean }
}

export interface LooseBuyer {
  customerId: string
  handle: string
  realName: string
  cards: Array<{ id: string; teamName: string; isGiveaway: boolean; bagged: boolean; looseKind: string | null; priceCents: number }>
}

export interface BreaksResponse {
  showId: string | null
  breaks: ShipBreakSummary[]
  loose: LooseBuyer[]
}

export interface BreakSlot {
  id: string
  teamName: string
  customerId: string
  shipmentId: string | null
  handle: string
  realName: string
  isNew: boolean
  orderRef: string | null
  priceCents: number
  isGiveaway: boolean
  bagged: boolean
  baggedAt: string | null
  baggedByName: string | null
  topSleeved: boolean
  picked: boolean
  onHold: boolean
  stage: string
  spotWith: string[]
}

export interface BreakDetail {
  break: ShipBreakSummary
  bench: {
    state: ShipBreakStepState
    rows: ShipBagRow[]
    bagBlockedReason: string | null
    shipGate: ShipGate
    steps: ShipStepView[]
  }
  slots: BreakSlot[]
}

export interface OrdersResponse {
  showId: string | null
  orders: ShipOrderRow[]
}

export interface OrderDetail {
  order: ShipOrderRow
  slip: { pageCount: number } | null
}

export interface StationOrder {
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

export interface BenchBoard {
  session: { stationId: string; operatorId: string; operatorName: string; role: 'pick' | 'pack'; startedAt: string } | null
  shared: boolean
  roster: Array<{ userId: string; name: string }>
  toPick: number
  packQueue: number
  progress: { total: number; picked: number; packed: number }
  upNext: Array<{ shipmentId: string; handle: string; realName: string; cards: number }>
  packingRemaining: number
  packedBehind: number
  current: (StationOrder & { order: ShipOrderRow }) | null
  others: Array<{ operatorName: string; role: 'pick' | 'pack'; handle: string | null }>
  allDone: boolean
  hasOrders: boolean
  photosRequired: boolean
}

export interface Photo {
  id: string
  kind: 'products' | 'box'
  fileName: string
  byteSize: number
  createdAt: string
  url: string
}

export interface Warning {
  id: string
  showId: string
  showLabel: string
  page: number | null
  message: string
  rawText: string | null
  status: 'open' | 'handled'
  note: string | null
  handledAt: string | null
  handledBy: string | null
}

export interface ImportRecord {
  id: string
  name: string
  filename: string
  kind: string
  counts: { customers?: number; breaks?: number; teamSlots?: number; shipments?: number; warnings?: number; giveaways?: number; cardValueCents?: number }
  carriedFrom: string | null
  createdAt: string
  onFloor: boolean
}

export interface DeletePlan {
  importId: string
  name: string
  filename: string
  createdAt: string
  showIds: string[]
  shows: string[]
  packages: number
  packagesPacked: number
  cards: number
  cardsWorked: number
  valueCents: number
  liveClaims: number
  needsAcknowledgement: boolean
}

export interface SnapshotSummary {
  id: string
  name: string
  eventDate: string | null
  createdAt: string
}

export interface SnapshotDetail extends SnapshotSummary {
  payload: { label?: string; createdAt?: string; orders?: ShipOrderRow[]; sales?: ShipSalesSummary | null; breaks?: ShipBreakSummary[] }
}

export interface CrewSheet {
  showId: string | null
  breaks: Array<{ id: string; breakLabel: string; breakNumber: number; status: string; cards: number; ready: boolean; valueCents: number | null }>
  assignments: Array<{ id: string; breakId: string; userId: string; note: string | null; assignedAt: string; name: string }>
  members: Array<{ userId: string; name: string }>
  totalAssignments: number
  unassignedBreaks: number
  canManage: boolean
}

export interface CalendarMonth {
  month: string
  previous: string
  next: string
  days: Array<{ date: string; items: Array<{ kind: 'live' | 'report'; showId?: string; snapshotId?: string; label: string; packages: number; packed?: number; cards: number; valueCents: number }> }>
}

export interface Supply {
  id: string
  name: string
  unit: string
  quantity: number
  unitCostCents: number | null
  itemsPerUnit: number
  reorderPoint: number
  recurring: boolean
  reorderUrl: string | null
  notes: string | null
  shipRole: string | null
  low: boolean
  stockValueCents: number | null
}

export interface SuppliesResponse {
  supplies: Supply[]
  stats: { itemCount: number; unitsOnHand: number; stockValueCents: number | null; lowStockCount: number; recurringCount: number; spendThisMonthCents: number | null }
  transactions: Array<{ id: string; supplyId: string; supplyName: string; type: string; quantityChange: number; totalCents: number | null; note: string | null; actorName: string | null; createdAt: string }>
  orders: Array<{
    id: string
    supplyId: string
    supplyName: string
    units: number
    itemsPerUnit: number
    totalCents: number | null
    status: 'ordered' | 'in_transit' | 'delivered' | 'cancelled'
    note: string | null
    orderedAt: string | null
    inTransitAt: string | null
    deliveredAt: string | null
    cancelledAt: string | null
  }>
}

export interface SupplyPlanResponse {
  plan: ShipSupplyPlan
  costed: ShipSupplyPlanCosted | null
}

export interface SalesResponse {
  showId: string | null
  label: string
  sales: ShipSalesSummary
}

/* ------------------------------------------------------------- the bench */

const STATION_KEY = 'cfo.shipping.station'

/** This browser's bench id: random, kept on this device, never tied to a person. */
export function stationId(): string {
  try {
    const have = window.localStorage.getItem(STATION_KEY)
    if (have && /^[A-Za-z0-9_-]{6,64}$/.test(have)) return have
    const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
    const id = `st-${rand}`.slice(0, 64)
    window.localStorage.setItem(STATION_KEY, id)
    return id
  } catch {
    return 'st-this-browser'
  }
}
