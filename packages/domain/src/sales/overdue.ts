/**
 * SALES: is payment late, and the reminder to send when it is.
 *
 * Three clocks: up front (due on the invoice date), on delivery (two business
 * days after it first ships), or the order's own due date from its terms.
 */
import { formatCents } from '../money'
import { salesValue, type SalesMoneyFacts } from './money'
import { SALES_DELIVERY_DUE_BUSINESS_DAYS, salesAddBusinessDays, salesBusinessDayOnOrAfter, salesDayText, salesDaysBetween } from './terms'
import { isBusinessDate } from '../time'

export interface SalesOverdueFacts extends SalesMoneyFacts {
  status: string
  invoiceDate: string
  dueDate: string
  paymentTiming?: string | null
  /** The business day (workspace zone) anything first left, if it has. */
  firstShippedDay?: string | null
}

/** What a reminder would ask for: the charge total less what has been recorded. */
export function salesReminderOwed(f: SalesOverdueFacts): number {
  const value = salesValue(f)
  if (value <= 0 || f.paidAt) return 0
  const owed = Math.max(0, value - Math.max(0, Number(f.paidCents) || 0))
  return owed <= 1 ? 0 : Math.min(value, owed)
}

export type SalesDueClock = 'front' | 'delivery' | 'terms'

export type SalesOverdueState =
  | { kind: 'not-chased'; why: 'draft' | 'void' | 'paid' }
  | { kind: 'awaiting-shipment'; owedCents: number }
  | { kind: 'not-due'; owedCents: number; dueDay: string; clock: SalesDueClock; shippedDay: string | null }
  | { kind: 'overdue'; owedCents: number; dueDay: string; daysLate: number; clock: SalesDueClock; shippedDay: string | null }

export function salesOverdueState(f: SalesOverdueFacts, today: string): SalesOverdueState {
  if (f.status === 'void') return { kind: 'not-chased', why: 'void' }
  if (f.status === 'draft') return { kind: 'not-chased', why: 'draft' }
  const owedCents = salesReminderOwed(f)
  if (owedCents <= 0) return { kind: 'not-chased', why: 'paid' }
  const stored = isBusinessDate(f.dueDate) ? f.dueDate : ''
  let dueDay: string
  let clock: SalesDueClock
  let shippedDay: string | null = null
  if (f.paymentTiming === 'delivery') {
    shippedDay = f.firstShippedDay && isBusinessDate(f.firstShippedDay) ? f.firstShippedDay : null
    if (!shippedDay) return { kind: 'awaiting-shipment', owedCents }
    dueDay = salesAddBusinessDays(shippedDay, SALES_DELIVERY_DUE_BUSINESS_DAYS)
    if (stored && stored > dueDay) dueDay = stored
    clock = 'delivery'
  } else {
    clock = f.paymentTiming === 'front' ? 'front' : 'terms'
    dueDay = stored || (isBusinessDate(f.invoiceDate) ? (f.paymentTiming === 'front' ? salesBusinessDayOnOrAfter(f.invoiceDate) : f.invoiceDate) : '')
    if (!dueDay) return { kind: 'not-due', owedCents, dueDay: '', clock, shippedDay }
  }
  if (!isBusinessDate(today) || today <= dueDay) return { kind: 'not-due', owedCents, dueDay, clock, shippedDay }
  return { kind: 'overdue', owedCents, dueDay, daysLate: Math.max(1, salesDaysBetween(dueDay, today)), clock, shippedDay }
}

export function salesOverdueChip(state: SalesOverdueState): string | null {
  if (state.kind !== 'overdue') return null
  return `Overdue · ${state.daysLate} day${state.daysLate === 1 ? '' : 's'}`
}

export function salesOverdueWhy(state: SalesOverdueState): string {
  if (state.kind === 'not-chased') {
    return state.why === 'paid' ? 'Nothing is owed on it.' : state.why === 'draft' ? 'It is a draft; nobody has been sent it yet.' : 'It is void.'
  }
  if (state.kind === 'awaiting-shipment') {
    return `Upon delivery: due ${SALES_DELIVERY_DUE_BUSINESS_DAYS} business days after it ships, and nothing has shipped yet.`
  }
  const due = salesDayText(state.dueDay)
  const owed = formatCents(state.owedCents)
  const rule =
    state.clock === 'delivery'
      ? `upon delivery: ${SALES_DELIVERY_DUE_BUSINESS_DAYS} business days after it shipped on ${salesDayText(state.shippedDay)}`
      : state.clock === 'front'
        ? 'paid up front: due on the invoice date'
        : 'the due date on the order'
  if (state.kind === 'not-due') return due ? `${owed} owed, due ${due} (${rule}).` : `${owed} owed.`
  return `${owed} still owed. It was due ${due} (${rule}), ${state.daysLate} day${state.daysLate === 1 ? '' : 's'} ago.`
}

/** Why a reminder makes no sense yet, or null when it is overdue. */
export function salesReminderRefusal(state: SalesOverdueState): string | null {
  switch (state.kind) {
    case 'overdue':
      return null
    case 'not-chased':
      return state.why === 'paid'
        ? 'Nothing is owed on it any more, so there is nothing to remind them about.'
        : state.why === 'draft'
          ? 'It is still a draft; the buyer has not been sent it, so it cannot be late.'
          : 'It is void.'
    case 'awaiting-shipment':
      return `It is not due yet. ${salesOverdueWhy(state)}`
    case 'not-due':
      return `It is not overdue yet. ${salesOverdueWhy(state)}`
  }
}

/** The first name to greet, from a buyer name like "Sam Doe (Demo Breaks)". */
export function salesGreetingName(name: string): string {
  const person = String(name ?? '').split('(')[0]!.trim()
  return person.split(/\s+/)[0] || 'there'
}

export interface SalesReminderFacts {
  buyerName: string
  invoiceNumber: string
  invoiceDate: string
  dueDay: string
  owedCents: number
  paymentInstructions: string
  companyName: string
}

function invoiceWords(f: SalesReminderFacts): string {
  const number = f.invoiceNumber.trim()
  const dated = f.invoiceDate === f.dueDay ? '' : salesDayText(f.invoiceDate)
  if (number && dated) return `invoice ${number}, dated ${dated},`
  if (number) return `invoice ${number}`
  if (dated) return `our invoice dated ${dated},`
  return 'our invoice'
}

export function salesReminderEmail(f: SalesReminderFacts): { subject: string; body: string } {
  const number = f.invoiceNumber.trim()
  const company = f.companyName.trim()
  const subject = number ? `Payment reminder: invoice ${number}${company ? ` from ${company}` : ''}` : `Payment reminder${company ? ` from ${company}` : ''}`
  const lines = [
    `Hi ${salesGreetingName(f.buyerName)},`,
    '',
    `Just a friendly reminder that ${invoiceWords(f)} was due on ${salesDayText(f.dueDay)}, and ${formatCents(f.owedCents)} is still showing as unpaid.`
  ]
  const how = f.paymentInstructions.trim()
  if (how) lines.push('', 'How to pay:', how)
  lines.push('', "If you've already sent it, thank you, and please ignore this. Just let us know so we can match it up.", '', 'Thanks,')
  if (company) lines.push(company)
  return { subject, body: lines.join('\n') }
}

export function salesReminderText(f: SalesReminderFacts): string {
  const company = f.companyName.trim()
  const me = company ? `, it's ${company}` : ''
  const number = f.invoiceNumber.trim()
  const what = number ? `invoice ${number}` : 'our invoice'
  return `Hi ${salesGreetingName(f.buyerName)}${me}. Friendly reminder that ${what} for ${formatCents(f.owedCents)} was due ${salesDayText(f.dueDay)}. If you've already paid, thank you and please ignore this!`
}

/** A mailto: link with the reminder filled in, for the person's own mail program. */
export function salesMailtoUrl(to: string | null | undefined, subject: string, body: string): string {
  const addr = String(to ?? '').trim()
  return `mailto:${encodeURIComponent(addr).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
