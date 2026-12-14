import { isBusinessDate } from '../time'
import { PO_UNMARKED_PREFIX } from './money'

/**
 * "WHAT DID WE PAY BETWEEN THESE DAYS?" (RM's poPaidBetween). Read off each
 * order's history: every mark, payment, move to Paid, and every undoing of
 * one, so an order paid and then taken back still shows both.
 */

export type PoPaidEntryKind = 'marked' | 'payment' | 'moved' | 'unmarked' | 'removed' | 'moved-off' | 'other'

export interface PoPaidEntry {
  id: string
  poId: string
  poNumber: string
  supplier: string | null
  at: string
  day: string
  kind: PoPaidEntryKind
  what: string
  amountCents: number | null
  actorName: string | null
  totalCents: number
  paidSoFarCents: number
  paidNow: boolean
  status: string
}

export const PO_PAYING_KINDS: readonly PoPaidEntryKind[] = ['marked', 'payment', 'moved']
export const PO_UNPAYING_KINDS: readonly PoPaidEntryKind[] = ['unmarked', 'removed', 'moved-off']
export const PO_PAID_BETWEEN_MAX_DAYS = 366

/** The event kinds the report reads; anything else is never asked for. */
export const PO_PAID_EVENT_KINDS = ['paid', 'unpaid', 'payment', 'payment_removed', 'stage'] as const

export function poDaysSpanned(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00Z`).getTime()
  const b = new Date(`${to}T12:00:00Z`).getTime()
  return Math.round((b - a) / 86_400_000) + 1
}

/** Two real days, in order, at most a year and a day apart; null otherwise. */
export function poPaidBetweenRange(from: unknown, to: unknown): { from: string; to: string } | null {
  if (typeof from !== 'string' || typeof to !== 'string' || !isBusinessDate(from) || !isBusinessDate(to)) return null
  const [a, b] = from <= to ? [from, to] : [to, from]
  if (poDaysSpanned(a, b) > PO_PAID_BETWEEN_MAX_DAYS) return null
  return { from: a, to: b }
}

/** One history line, as the report reads it, or null when it is not about paying. */
export function poClassifyPaidEvent(e: { kind: string; fromStage?: string | null; toStage?: string | null; detail?: string | null; amountCents?: number | null }): {
  kind: PoPaidEntryKind
  what: string
  amountCents: number | null
} | null {
  const detail = String(e.detail ?? '').trim()
  const from = String(e.fromStage ?? '')
  const to = String(e.toStage ?? '')
  switch (e.kind) {
    case 'stage':
      if (to === 'paid' && from !== 'paid') return { kind: 'moved', what: 'Moved to Paid', amountCents: null }
      if (from === 'paid' && to === 'ordered') return { kind: 'moved-off', what: 'Back to Ordered, its payments cleared', amountCents: null }
      return null
    case 'paid':
      return { kind: 'marked', what: detail || 'Marked paid', amountCents: null }
    case 'unpaid':
      return { kind: 'unmarked', what: detail || 'Payment un-marked', amountCents: null }
    case 'payment':
      return { kind: 'payment', what: detail || 'Payment', amountCents: e.amountCents ?? null }
    case 'payment_removed':
      return { kind: 'removed', what: detail || 'Payment removed', amountCents: e.amountCents ?? null }
    default:
      return null
  }
}

function ordersOn(entries: readonly PoPaidEntry[]): string[] {
  const seen = new Set<string>()
  for (const e of entries) seen.add(e.poId)
  return [...seen]
}

export function poPaidBetweenSummary(entries: readonly PoPaidEntry[]): { orders: number; paidOn: number; stillPaid: number; takenBack: number; moneyCents: number } {
  const paying = entries.filter((e) => PO_PAYING_KINDS.includes(e.kind))
  const paidIds = ordersOn(paying)
  const stillPaid = paidIds.filter((id) => entries.find((e) => e.poId === id)?.paidNow).length
  const takenBack = ordersOn(entries.filter((e) => PO_UNPAYING_KINDS.includes(e.kind))).length
  const moneyCents = paying.reduce((n, e) => n + (e.amountCents ?? 0), 0)
  return { orders: ordersOn(entries).length, paidOn: paidIds.length, stillPaid, takenBack, moneyCents }
}

/** Who did it: a person, or the app itself when a total change took the mark away or put it back. */
export function poPaidEntryBy(e: Pick<PoPaidEntry, 'actorName' | 'what'>): string | null {
  if (e.actorName) return e.actorName
  if (e.what.startsWith(PO_UNMARKED_PREFIX) || /^marked paid again/i.test(e.what)) return 'the app'
  return null
}

export function poPaidNowText(e: Pick<PoPaidEntry, 'paidNow' | 'paidSoFarCents' | 'totalCents' | 'status'>, money: (cents: number) => string): string {
  if (e.status === 'cancelled') return 'Cancelled'
  if (e.paidNow) return 'Paid'
  if (e.paidSoFarCents > 0) return `Part paid · ${money(e.paidSoFarCents)} of ${money(e.totalCents)}`
  return 'Not paid'
}
