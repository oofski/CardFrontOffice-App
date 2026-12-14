import { centsToDecimalString, formatCents, parseMoneyToCents } from '@cfo/domain'
import { orgApi } from '../../lib/api'

/** Sales orders as the API sends them. Cost and profit are absent for people without "See purchase costs". */

export interface SalesChip {
  slot: 'money' | 'ship' | 'terms'
  label: string
  tone: 'good' | 'bad' | 'warn' | 'info' | 'idle'
  title: string
}

export interface SalesPlace {
  key: string
  label: string
  kind: 'here' | 'dropship'
  units: number
}

export interface OrderCard {
  id: string
  number: number
  label: string
  invoiceNumber: string | null
  customerId: string | null
  customerName: string
  email: string | null
  status: 'draft' | 'invoiced' | 'completed' | 'void'
  column: 'draft' | 'invoiced' | 'ready' | 'completed' | null
  invoiceDate: string
  dueDate: string
  terms: string
  paymentTiming: 'front' | 'delivery' | null
  paidUpFront: boolean
  paidAt: string | null
  memo: string | null
  createdByName: string | null
  kind: 'stock' | 'dropship' | 'mixed' | 'service'
  lineCount: number
  itemsText: string
  totalCents: number
  cardFeeCents: number
  chargeTotalCents: number
  paidCents: number
  owedCents: number
  costCents?: number
  profitCents?: number
  chips: SalesChip[]
  overdue: { kind: string; chip: string | null; why: string }
  stage: 'awaiting_items' | 'ready' | null
  nextStep: string | null
  nextStepDetail: string | null
  booksShortNote: string | null
  readyBlocked: string | null
  stockUnits: number
  drawnUnits: number
  dropshipUnits: number
  itemsInHandAt: string | null
  forceReadyAt: string | null
  shippingDoneAt: string | null
  buyerLabelAt: string | null
  packReadyAt: string | null
  onPackList: boolean
  packReadyRefusal: string | null
  packReadyMoves: boolean
  coverage: { sources: number; placesOut: number; waiting: number; covered: boolean; summary: string | null; closeOutWarning: string | null; closeOutTitle: string }
  places: SalesPlace[]
  parcelCount: number
  tracking: { carrier: string | null; number: string | null; url: string | null } | null
  paidAction: { id: 'record' | 'withdraw' | 'none'; label: string; title: string; detail: string }
  settled: boolean
  lastRemindedAt: string | null
  sourcePoId: string | null
  /** The board filters this order passes (SALES_FILTERS ids). */
  filters: string[]
  updatedAt: string
}

export interface Address {
  line1: string | null
  line2: string | null
  city: string | null
  region: string | null
  postalCode: string | null
  country: string | null
}

export interface OrderLine {
  id: string
  productId: string | null
  item: string
  sku: string | null
  description: string | null
  sellUnit: string
  unitsPer: number
  quantity: number
  rateCents: number
  amountCents: number
  taxRate: string | null
  className: string | null
  source: 'stock' | 'dropship' | 'service'
  locationId: string | null
  locationName: string | null
  supplierName: string | null
  supplierId: string | null
  splits: Array<{ id: string; quantity: number; source: 'stock' | 'dropship'; locationId: string | null; locationName: string | null; supplierName: string | null; supplierId: string | null }>
  takenUnits: number
  neededUnits: number
  costCents?: number
}

export interface OrderDetail extends OrderCard {
  bill: Address
  ship: Address
  shipName: string | null
  locationId: string | null
  locationName: string | null
  message: string | null
  className: string | null
  allowCard: boolean
  cardFeeBp: number | null
  issuedAt: string | null
  weightOz: number | null
  lengthIn: number | null
  widthIn: number | null
  heightIn: number | null
  shippingCostCents: number | null
  labelCostCents: number
  linesVsTotalCents: number | null
  canWrite: boolean
  canPay: boolean
  lines: OrderLine[]
  payments: Array<{ id: string; amountCents: number; method: string | null; reference: string | null; actorName: string | null; createdAt: string }>
  parcels: Array<{ id: string; carrier: string | null; service: string | null; trackingNumber: string | null; trackingUrl: string | null; labelCostCents: number | null; shipsFrom: string | null; shippedAt: string | null; createdAt: string; lines: Array<{ lineId: string; quantity: number }> }>
  returns: Array<{ id: string; lineId: string; item: string; sellUnit: string; quantity: number; refundCents: number; restocked: boolean; costCents?: number | null; reason: string | null; returnDay: string; actorName: string | null; createdAt: string }>
  events: Array<{ id: string; kind: string; fromStage: string | null; toStage: string | null; detail: string | null; actorName: string | null; createdAt: string }>
  paymentInstructions: string | null
}

export interface Board {
  cards: OrderCard[]
  totals: { owedCount: number; outstandingCents: number; collectedCents: number; onBoardCents: number }
  today: string
}

export interface ConsignmentItem {
  id: string
  productId: string | null
  productName: string
  sku: string
  locationId: string | null
  locationName: string
  quantity: number
  costCents?: number
  status: 'out' | 'returned' | 'sold'
  sentAt: string
  settledDay: string | null
  proceedsCents: number | null
  profitCents?: number | null
  paidAt: string | null
}

export interface Consignment {
  id: string
  number: number
  label: string
  consignee: string
  note: string | null
  shippingCostCents: number | null
  shippingByThem: boolean
  shippingLine: string
  createdAt: string
  createdByName: string | null
  status: 'out' | 'part' | 'settled'
  unitsOut: number
  unitsSold: number
  unitsBack: number
  costOutCents?: number
  proceedsCents: number
  owedCents: number
  soldUnpriced: number
  open: boolean
  badge: { label: string; tone: string }
  items: ConsignmentItem[]
  events?: Array<{ id: string; kind: string; detail: string | null; actorName: string | null; createdAt: string }>
}

export interface SalesSettings {
  paymentInstructions: string | null
  cardFeeBp: number
}

export const salesApi = (slug: string, path: string) => orgApi(slug, `/sales${path}`)

export const money = (cents: number | null | undefined): string => (cents === null || cents === undefined ? '—' : formatCents(cents))

/** Cents as the plain dollars a money box shows: 1234 -> "12.34". */
export const dollars = (cents: number | null | undefined): string => (cents === null || cents === undefined ? '' : centsToDecimalString(cents))

/** What a person typed in a money box, as cents; null when blank or not an amount. */
export function toCents(typed: string): number | null {
  const t = typed.trim()
  if (!t) return null
  return parseMoneyToCents(t)
}

export const COLUMN_LABEL: Record<string, string> = { draft: 'Draft', invoiced: 'Invoiced', ready: 'Ready to ship', completed: 'Completed' }

export const toneClass = (tone: string): string => `so-chip so-chip-${tone}`

/** The address of a page inside this module, for navigate(). */
export const salesTo = (orgSlug: string, splat: string) => ({ to: '/$orgSlug/$module/$' as const, params: { orgSlug, module: 'sales', _splat: splat } })

export interface Reminder {
  refusal: string | null
  why: string
  to: string | null
  subject: string
  body: string
  text: string
  mailtoUrl: string | null
  lastRemindedAt: string | null
}
