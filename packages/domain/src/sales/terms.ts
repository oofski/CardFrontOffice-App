/**
 * SALES: payment terms, payment timing and due dates.
 *
 * Business days are 'YYYY-MM-DD' in the workspace's zone and are handled at
 * UTC noon (see ../time.ts), so a daylight-saving change cannot move them.
 */
import { addDays, dateAtUtcNoon, isBusinessDate } from '../time'

export const SALES_TERMS = ['Due on receipt', 'Net 2', 'Net 15', 'Net 30', 'Net 60'] as const
export type SalesTerms = (typeof SALES_TERMS)[number]
export const SALES_DEFAULT_TERMS: SalesTerms = 'Due on receipt'

export const SALES_TERM_DAYS: Record<SalesTerms, number> = {
  'Due on receipt': 0,
  'Net 2': 2,
  'Net 15': 15,
  'Net 30': 30,
  'Net 60': 60
}

export function isSalesTerms(v: unknown): v is SalesTerms {
  return typeof v === 'string' && (SALES_TERMS as readonly string[]).includes(v)
}

/** Terms as stored, or the default when they are not one of ours. */
export function salesTermsOf(v: unknown): SalesTerms {
  const t = String(v ?? '').trim()
  return isSalesTerms(t) ? t : SALES_DEFAULT_TERMS
}

/** The due date the terms give: invoice date + the term's days. */
export function salesDueDateFor(invoiceDate: string, terms: string): string {
  return addDays(invoiceDate, SALES_TERM_DAYS[salesTermsOf(terms)])
}

/** Monday to Friday. */
export function salesIsBusinessDay(day: string): boolean {
  const d = dateAtUtcNoon(day)
  if (!d) return false
  const dow = d.getUTCDay()
  return dow !== 0 && dow !== 6
}

/** The day itself when it is a weekday, else the Monday after. */
export function salesBusinessDayOnOrAfter(day: string): string {
  let d = day
  for (let i = 0; i < 7 && !salesIsBusinessDay(d); i++) d = addDays(d, 1)
  return d
}

/** Count n weekdays forward (n = 0 is the day itself). */
export function salesAddBusinessDays(day: string, n: number): string {
  if (!isBusinessDate(day)) return day
  let d = day
  let left = Math.max(0, Math.floor(n))
  while (left > 0) {
    d = addDays(d, 1)
    if (salesIsBusinessDay(d)) left--
  }
  return d
}

/** Payment on delivery falls due this many business days after it ships. */
export const SALES_DELIVERY_DUE_BUSINESS_DAYS = 2

/** How the buyer pays: before it ships, or when it arrives. Null = nobody has said. */
export type SalesPaymentTiming = 'front' | 'delivery'

export const SALES_PAYMENT_TIMINGS: Array<{ id: SalesPaymentTiming; label: string; hint: string }> = [
  { id: 'front', label: 'Front', hint: 'Paid before it ships' },
  { id: 'delivery', label: 'Upon delivery', hint: 'Paid when it arrives' }
]

export function salesAsPaymentTiming(v: unknown): SalesPaymentTiming | null {
  return v === 'front' || v === 'delivery' ? v : null
}

export function salesPaymentLabel(timing: string | null | undefined): string {
  return SALES_PAYMENT_TIMINGS.find((p) => p.id === timing)?.label ?? ''
}

/** Clicking the ticked box again clears it. */
export function salesTogglePayment(current: SalesPaymentTiming | null, clicked: SalesPaymentTiming): SalesPaymentTiming | null {
  return current === clicked ? null : clicked
}

/**
 * The due date payment timing sets: up front is due on the invoice date (or
 * the next weekday); on delivery two business days after it. Null when no
 * timing is chosen, so the terms decide.
 */
export function salesPaymentDueDate(invoiceDate: string, timing: SalesPaymentTiming | null | undefined): string | null {
  if (timing !== 'front' && timing !== 'delivery') return null
  if (!isBusinessDate(invoiceDate)) return null
  return timing === 'front' ? salesBusinessDayOnOrAfter(invoiceDate) : salesAddBusinessDays(invoiceDate, SALES_DELIVERY_DUE_BUSINESS_DAYS)
}

/** The due date an order should carry: payment timing first, then the terms. */
export function salesOrderDueDate(invoiceDate: string, terms: string, timing: SalesPaymentTiming | null | undefined): string {
  return salesPaymentDueDate(invoiceDate, timing) ?? salesDueDateFor(invoiceDate, terms)
}

/**
 * Issuing the invoice needs to know how it is being paid, because that is what
 * sets the due date the buyer sees.
 */
export function salesIssueRefusal(order: { paymentTiming?: string | null; status?: string | null }): string | null {
  if (order.status === 'void') return 'That order was voided, so it cannot be invoiced.'
  if (order.paymentTiming !== 'front' && order.paymentTiming !== 'delivery') {
    return (
      'Pick how it is being paid before the invoice goes out: tick Front or Upon delivery under Payment on the order ' +
      '(that also sets the due date). Save keeps it as a draft without one.'
    )
  }
  return null
}

/** 'YYYY-MM-DD' as MM/DD/YYYY, the form spreadsheet imports expect. */
export function salesUsDate(day: string): string {
  if (!isBusinessDate(day)) return ''
  const [y, m, d] = day.split('-')
  return `${m}/${d}/${y}`
}

/** "Mar 4, 2026" for a business day. */
export function salesDayText(day: string | null | undefined): string {
  const d = dateAtUtcNoon(String(day ?? ''))
  if (!d) return ''
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

/** Whole days from one business day to another (negative when `to` is earlier). */
export function salesDaysBetween(from: string, to: string): number {
  const a = dateAtUtcNoon(from)
  const b = dateAtUtcNoon(to)
  if (!a || !b) return 0
  return Math.round((b.getTime() - a.getTime()) / 86_400_000)
}
