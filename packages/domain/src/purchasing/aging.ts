import { businessDateOf } from '../time'
import { poIsOwed, poOwedCents, type PoStatus } from './stages'

/**
 * THE PAYABLES AGE BAR (RM's poAging.ts).
 *
 * Unpaid orders by how many BUSINESS days (Monday to Friday) they have
 * waited since they were marked received: 0–1 green, 2–3 yellow, 4+ red. An
 * order received on a Friday is 1 day old on Monday; holidays count as
 * weekdays. Orders not received yet have no age and are named beside the bar.
 * Sized by the number of orders, not by money.
 */

export type PoAgeTone = 'fresh' | 'due' | 'late' | 'incoming'

export interface PoAgeBand {
  tone: PoAgeTone
  label: string
  count: number
  owedCents: number
  poNumbers: string[]
}

export interface PoAging {
  bands: PoAgeBand[]
  count: number
}

export const PO_FRESH_MAX_DAYS = 1
export const PO_DUE_MAX_DAYS = 3

const noon = (day: string): number => Date.parse(`${day}T12:00:00Z`)

/** Weekdays from one business date to another (the first day not counted). */
export function poBusinessDaysBetween(from: string, to: string): number {
  const a = noon(from)
  const b = noon(to)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0
  const days = Math.round((b - a) / 86_400_000)
  const startDow = new Date(a).getUTCDay()
  let count = Math.floor(days / 7) * 5
  for (let i = 1; i <= days % 7; i++) {
    const dow = (startDow + i) % 7
    if (dow !== 0 && dow !== 6) count += 1
  }
  return count
}

export function poAgeTone(days: number): Exclude<PoAgeTone, 'incoming'> {
  if (days <= PO_FRESH_MAX_DAYS) return 'fresh'
  if (days <= PO_DUE_MAX_DAYS) return 'due'
  return 'late'
}

export interface PoAgingFacts {
  poNumber: string
  status: PoStatus | string
  totalCents: number
  amountPaidCents?: number | null
  paidAt?: string | null
  orderedAt?: string | null
  receivedAt?: string | null
}

/** The business day the clock starts: the day it was marked received (falling back to the order date). Null when not received. */
export function poAgeStart(po: PoAgingFacts, zone: string): string | null {
  if (po.status !== 'received') return null
  const at = po.receivedAt || po.orderedAt
  if (!at) return null
  return businessDateOf(at, zone)
}

export function poAgeDays(po: PoAgingFacts, today: string, zone: string): number | null {
  const start = poAgeStart(po, zone)
  return start === null ? null : poBusinessDaysBetween(start, today)
}

const BAND_LABEL: Record<PoAgeTone, string> = {
  fresh: `0–${PO_FRESH_MAX_DAYS} days`,
  due: `${PO_FRESH_MAX_DAYS + 1}–${PO_DUE_MAX_DAYS} days`,
  late: `${PO_DUE_MAX_DAYS + 1}+ days`,
  incoming: 'Not received yet'
}

/** The same orders as "Open": not cancelled, not marked paid. Oldest first in each band. */
export function poUnpaidAging(pos: readonly PoAgingFacts[], today: string, zone: string): PoAging {
  const order: PoAgeTone[] = ['fresh', 'due', 'late', 'incoming']
  const rows = new Map<PoAgeTone, Array<{ po: PoAgingFacts; days: number }>>(order.map((t) => [t, []]))
  for (const po of pos) {
    if (!poIsOwed(po)) continue
    const days = poAgeDays(po, today, zone)
    const tone: PoAgeTone = days !== null ? poAgeTone(days) : 'incoming'
    rows.get(tone)!.push({ po, days: days ?? -1 })
  }
  const bands = order.map((tone): PoAgeBand => {
    const list = (rows.get(tone) ?? []).slice().sort((a, b) => b.days - a.days)
    return {
      tone,
      label: BAND_LABEL[tone],
      count: list.length,
      owedCents: list.reduce((n, r) => n + poOwedCents({ ...r.po, totalCents: r.po.totalCents }), 0),
      poNumbers: list.map((r) => r.po.poNumber)
    }
  })
  return { bands, count: bands.reduce((n, b) => n + b.count, 0) }
}

/** The drawn parts (received orders) and the "+N not received yet" aside. */
export function poAgeBarParts(aging: PoAging): { parts: PoAgeBand[]; notReceived: PoAgeBand | null; drawn: number } {
  const parts = aging.bands.filter((b) => b.tone !== 'incoming' && b.count > 0)
  const nr = aging.bands.find((b) => b.tone === 'incoming')
  return { parts, notReceived: nr && nr.count > 0 ? nr : null, drawn: parts.reduce((n, b) => n + b.count, 0) }
}
