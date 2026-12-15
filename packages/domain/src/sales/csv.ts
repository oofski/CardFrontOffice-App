/**
 * SALES: the orders as a spreadsheet, in the column layout accounting imports
 * expect. Order fields go on an order's first row only.
 */
import { centsToDecimalString } from '../money'
import { salesUsDate } from './terms'

export const SALES_CSV_HEADERS = [
  'Invoice Number',
  'Customer',
  'Email',
  'Terms',
  'Invoice Date',
  'Due Date',
  'Location',
  'Memo',
  'Message on Invoice',
  'Send Later',
  'Product/Service',
  'Description',
  'Quantity',
  'Rate',
  'Amount',
  'Tax Rate',
  'Class'
] as const

/** One cell; a value a spreadsheet would run as a formula is prefixed so it stays text. */
export function salesCsvCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value)
  if (s === '') return ''
  if (typeof value === 'string' && /^[=+@\t\r]/.test(s)) s = `'${s}`
  if (typeof value === 'string' && /^-[^0-9]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export interface SalesCsvOrder {
  invoiceNumber: string
  customerName: string
  email: string | null
  terms: string
  invoiceDate: string
  dueDate: string
  locationName: string | null
  memo: string | null
  message: string | null
  className: string | null
  lines: ReadonlyArray<{ item: string; description: string | null; quantity: number; rateCents: number; amountCents: number; taxRate: string | null; className: string | null }>
}

export function salesOrdersToCsv(orders: readonly SalesCsvOrder[]): string {
  const rows: string[] = [SALES_CSV_HEADERS.map(salesCsvCell).join(',')]
  for (const o of orders) {
    for (const [i, l] of o.lines.entries()) {
      const head = i === 0
      rows.push(
        [
          salesCsvCell(o.invoiceNumber),
          salesCsvCell(head ? o.customerName : ''),
          salesCsvCell(head ? (o.email ?? '') : ''),
          salesCsvCell(head ? o.terms : ''),
          salesCsvCell(head ? salesUsDate(o.invoiceDate) : ''),
          salesCsvCell(head ? salesUsDate(o.dueDate) : ''),
          salesCsvCell(head ? (o.locationName ?? '') : ''),
          salesCsvCell(head ? (o.memo ?? '') : ''),
          salesCsvCell(head ? (o.message ?? '') : ''),
          '',
          salesCsvCell(l.item),
          salesCsvCell(l.description ?? ''),
          salesCsvCell(l.quantity),
          salesCsvCell(centsToDecimalString(l.rateCents)),
          salesCsvCell(centsToDecimalString(l.amountCents)),
          salesCsvCell(l.taxRate ?? ''),
          salesCsvCell(l.className ?? o.className ?? '')
        ].join(',')
      )
    }
  }
  return rows.join('\n') + '\n'
}
