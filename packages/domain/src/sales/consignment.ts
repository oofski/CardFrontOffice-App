/**
 * SALES: consignment. Goods still ours, out with a shop that sells them for
 * us. Each item is one product off one shelf; it settles as sold (with what it
 * sold for) or returned, in part or whole.
 */
import { formatCents } from '../money'

export const SALES_CONSIGNMENT_STATUSES = [
  { id: 'out', label: 'Out on consignment', hint: 'They have it. It is still ours.' },
  { id: 'returned', label: 'Came back', hint: 'Returned unsold and back on the shelf' },
  { id: 'sold', label: 'They sold it', hint: 'Gone for good: record what they owe us' }
] as const

export type SalesConsignmentStatus = 'out' | 'returned' | 'sold'

export function salesConsignmentStatusLabel(status: string): string {
  return SALES_CONSIGNMENT_STATUSES.find((s) => s.id === status)?.label ?? 'Out on consignment'
}

export interface SalesConsignmentItemFacts {
  status: string
  quantity: number
  costCents: number
  proceedsCents: number | null
  paidAt: string | Date | null
}

export type SalesConsignmentOrderStatus = 'out' | 'part' | 'settled'

export const SALES_CONS_STATUS_LABEL: Record<SalesConsignmentOrderStatus, string> = { out: 'Out', part: 'Part settled', settled: 'Settled' }

export function salesConsignmentOrderStatus(items: ReadonlyArray<{ status: string }>): SalesConsignmentOrderStatus {
  const out = items.filter((i) => i.status === 'out').length
  if (out === 0) return 'settled'
  return out === items.length ? 'out' : 'part'
}

export interface SalesConsignmentSummary {
  status: SalesConsignmentOrderStatus
  unitsOut: number
  unitsSold: number
  unitsBack: number
  costOutCents: number
  proceedsCents: number
  owedCents: number
  soldUnpriced: number
}

export function salesSummariseConsignment(items: readonly SalesConsignmentItemFacts[]): SalesConsignmentSummary {
  const s: SalesConsignmentSummary = { status: salesConsignmentOrderStatus(items), unitsOut: 0, unitsSold: 0, unitsBack: 0, costOutCents: 0, proceedsCents: 0, owedCents: 0, soldUnpriced: 0 }
  for (const i of items) {
    if (i.status === 'out') {
      s.unitsOut += i.quantity
      s.costOutCents += i.costCents
    } else if (i.status === 'returned') {
      s.unitsBack += i.quantity
    } else {
      s.unitsSold += i.quantity
      if (i.proceedsCents === null) s.soldUnpriced += i.quantity
      else {
        s.proceedsCents += i.proceedsCents
        if (!i.paidAt) s.owedCents += i.proceedsCents
      }
    }
  }
  return s
}

export function salesConsignmentIsOpen(s: Pick<SalesConsignmentSummary, 'status' | 'owedCents' | 'soldUnpriced'>): boolean {
  return s.status !== 'settled' || s.owedCents > 0 || s.soldUnpriced > 0
}

export function salesConsignmentBadge(s: Pick<SalesConsignmentSummary, 'status' | 'owedCents' | 'soldUnpriced'>): { label: string; tone: string } {
  if (s.status === 'settled' && s.soldUnpriced > 0) return { label: 'Price to come', tone: 'ask' }
  if (s.status === 'settled' && s.owedCents > 0) return { label: 'Owed', tone: 'owed' }
  return { label: SALES_CONS_STATUS_LABEL[s.status], tone: s.status }
}

export interface SalesConsignmentOutcome {
  sold: number
  returned: number
  unitPriceCents: number | null
  paid?: boolean
}

/** Why this settlement does not add up, or null. */
export function salesConsignmentOutcomeProblem(outQty: number, o: SalesConsignmentOutcome): string | null {
  if (!Number.isInteger(o.sold) || !Number.isInteger(o.returned) || o.sold < 0 || o.returned < 0) return 'Say how many sold and how many came back in whole units.'
  if (o.sold + o.returned === 0) return 'Say how many sold or how many came back.'
  if (o.sold + o.returned > outQty) return `Only ${outQty} ${outQty === 1 ? 'is' : 'are'} out; ${o.sold + o.returned} is more than that.`
  if (o.unitPriceCents !== null && o.unitPriceCents !== undefined) {
    if (!Number.isInteger(o.unitPriceCents) || o.unitPriceCents < 0) return 'The price has to be an amount, $0 or more.'
    if (o.sold === 0) return 'A price goes with units that sold; none are marked sold.'
  }
  return null
}

export function salesConsignmentProceeds(o: SalesConsignmentOutcome): number | null {
  if (o.unitPriceCents === null || o.unitPriceCents === undefined) return null
  return o.sold * o.unitPriceCents
}

export function salesConsignmentOrderProblem(o: { consignee?: string | null; items?: ReadonlyArray<{ productId?: string | null; locationId?: string | null; quantity: number }> }): string | null {
  if (!String(o.consignee ?? '').trim()) return 'Say who has it.'
  const items = (o.items ?? []).filter((i) => i && i.productId)
  if (items.length === 0) return 'Add at least one item.'
  for (const i of items) {
    if (!Number.isInteger(i.quantity) || i.quantity <= 0) return 'Every item needs a whole number of units, 1 or more.'
    if (!i.locationId) return 'Every item needs the shelf it comes off.'
  }
  return null
}

/** Shipping that is ours to pay. */
export function salesConsignmentShippingOurs(o: { shippingCostCents: number | null; shippingByThem: boolean }): number {
  if (o.shippingByThem) return 0
  return Math.max(0, Math.trunc(Number(o.shippingCostCents) || 0))
}

export function salesConsignmentShippingLine(o: { shippingCostCents: number | null; shippingByThem: boolean }): string {
  if (o.shippingCostCents === null || o.shippingCostCents === undefined) return o.shippingByThem ? 'They pay the shipping' : 'Shipping not recorded'
  return o.shippingByThem ? `${formatCents(o.shippingCostCents)} shipping · they pay it` : `${formatCents(o.shippingCostCents)} shipping · we pay it`
}
