/**
 * Shipping: the shapes shared by the slip parser, the API and the screens.
 *
 * Money is integer cents and a parcel's weight is integer tenths of an ounce,
 * so nothing here is ever a float (tenancy rule 6). Ids inside a parsed
 * dataset are the parser's own keys (a break's label, a buyer's handle); the
 * API swaps them for UUIDs when it stores the rows.
 */

export type ShipSport = 'nfl' | 'mlb' | 'nba' | 'nhl'
export type ShipSportOption = ShipSport | 'auto'
export const SHIP_SPORTS: ShipSport[] = ['nfl', 'mlb', 'nba', 'nhl']
export const SHIP_SPORT_LABELS: Record<ShipSport, string> = {
  nfl: 'NFL',
  mlb: 'MLB',
  nba: 'NBA',
  nhl: 'NHL'
}
export function isShipSport(v: unknown): v is ShipSport {
  return v === 'nfl' || v === 'mlb' || v === 'nba' || v === 'nhl'
}

export type ShipBreakStatus = 'pending' | 'picking' | 'packed' | 'shipped'
export const SHIP_BREAK_STATUSES: ShipBreakStatus[] = ['pending', 'picking', 'packed', 'shipped']
export const SHIP_BREAK_STATUS_LABELS: Record<ShipBreakStatus, string> = {
  pending: 'Pending',
  picking: 'Picking',
  packed: 'Packed',
  shipped: 'Shipped'
}

/** Where a package is with the carrier. Set by hand or from a tracking file. */
export type ShipStatusCode =
  | 'not_shipped'
  | 'label_created'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'exception'
  | 'returned'
export const SHIP_STATUS_CODES: ShipStatusCode[] = [
  'not_shipped',
  'label_created',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'exception',
  'returned'
]
export const SHIP_STATUS_LABELS: Record<ShipStatusCode, string> = {
  not_shipped: 'Not shipped',
  label_created: 'Label created',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  exception: 'Exception',
  returned: 'Returned'
}
/** How far along a status is. Exception and returned are as final as delivered. */
export const SHIP_STATUS_RANK: Record<ShipStatusCode, number> = {
  not_shipped: 0,
  label_created: 1,
  in_transit: 2,
  out_for_delivery: 3,
  delivered: 4,
  exception: 4,
  returned: 4
}
export function isShipStatusCode(v: unknown): v is ShipStatusCode {
  return typeof v === 'string' && (SHIP_STATUS_CODES as string[]).includes(v)
}

export interface ShipBreakCollision {
  teamName: string
  handles: string[]
}

/** Which teams a break's slips cover, and which team went to two buyers. */
export interface ShipBreakAudit {
  breakLabel: string
  breakNumber: number
  teamCount: number
  distinctTeamCount: number
  maxTeams: number
  missingCount: number
  missingTeams: string[]
  hasAll: boolean
  collisions: ShipBreakCollision[]
}

export interface ShipWarningInput {
  page: number | null
  message: string
  rawText: string | null
}

export interface ShipParsedBreak {
  breakLabel: string
  breakNumber: number
  /** Set only when this break's teams named a different league than the upload's. */
  sport: ShipSport | null
}

export interface ShipParsedCustomer {
  handle: string
  realName: string
  address: string
  isNew: boolean
  pages: number[]
}

/** Why a card has no break: a free giveaway, or an order the slip printed outside any break. */
export type ShipLooseKind = 'giveaway' | 'nobreak'

export interface ShipParsedSlot {
  /** Null for a loose card. */
  breakLabel: string | null
  breakNumber: number | null
  loose: ShipLooseKind | null
  teamName: string
  handle: string
  /** The marketplace's order number, as printed. */
  orderRef: string | null
  priceCents: number
  isGiveaway: boolean
  slipPage: number | null
  slipPosition: number | null
}

export interface ShipParsedShipment {
  handle: string
  trackingNumber: string | null
  carrier: string | null
  serviceType: string | null
  weightTenthsOz: number | null
}

export interface ShipParsedDataset {
  event: { name: string; date: string }
  sport: ShipSport | null
  breaks: ShipParsedBreak[]
  customers: ShipParsedCustomer[]
  slots: ShipParsedSlot[]
  shipments: ShipParsedShipment[]
  breakAudit: ShipBreakAudit[]
  warnings: ShipWarningInput[]
}

export interface ShipImportCounts {
  customers: number
  breaks: number
  teamSlots: number
  shipments: number
  warnings: number
  giveaways: number
  cardValueCents: number
}

export interface ShipBatchUrl {
  batchNumber: number
  count: number
  url: string
}
