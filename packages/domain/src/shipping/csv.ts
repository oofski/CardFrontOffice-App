/**
 * The Reports tab's CSV exports. Money goes out as plain decimals ("12.50"),
 * yes/no as words, and every cell is quoted when it needs to be.
 */
import { centsToDecimalString } from '../money'
import type { ShipFloor, ShipOrderRow, ShipSalesSummary } from './floor'
import { SHIP_STAGE_LABELS, shipBreakSummaries, shipOrderRows, shipSales } from './floor'
import { SHIP_STATUS_LABELS, SHIP_STATUS_RANK } from './types'

export type ShipExportKind = 'orders' | 'shipments' | 'ledger' | 'sales' | 'customers' | 'checker' | 'warnings' | 'imports' | 'tracking'
export const SHIP_EXPORT_KINDS: ShipExportKind[] = ['orders', 'shipments', 'ledger', 'sales', 'customers', 'checker', 'warnings', 'imports', 'tracking']
export const SHIP_EXPORT_LABELS: Record<ShipExportKind, string> = {
  orders: 'Orders',
  shipments: 'Shipments',
  ledger: 'Card ledger',
  sales: 'Sales by break',
  customers: 'Sales by customer',
  checker: 'Pick lists',
  warnings: 'Parse warnings',
  imports: 'Import history',
  tracking: 'Tracking numbers'
}
export function isShipExportKind(v: unknown): v is ShipExportKind {
  return typeof v === 'string' && (SHIP_EXPORT_KINDS as string[]).includes(v)
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const s = typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function shipToCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(cell).join(',')]
  for (const row of rows) lines.push(row.map(cell).join(','))
  return `${lines.join('\r\n')}\r\n`
}

const money = (cents: number) => centsToDecimalString(cents)
const ounces = (tenths: number | null) => (tenths == null ? '' : `${Math.trunc(tenths / 10)}.${tenths % 10}`)

const ORDER_HEADERS = [
  'Queue', 'Handle', 'Name', 'Address', 'Stage', 'Status', 'Tracking', 'Service', 'Cards', 'Picked', 'Value',
  'Breaks', 'Order IDs', 'Giveaways', 'Top sleeved', 'On hold', 'Held reason', 'Special request', 'Notes', 'Packed at'
]

export function shipOrdersCsv(orders: ShipOrderRow[]): string {
  return shipToCsv(
    ORDER_HEADERS,
    orders.map((o, i) => [
      i + 1, o.customer.handle, o.customer.realName, o.customer.address, SHIP_STAGE_LABELS[o.stage], SHIP_STATUS_LABELS[o.statusCode],
      o.trackingNumber, o.serviceType, o.cardCount, o.pick.picked, money(o.valueCents), o.breakCount, o.orderRefs.join(' '),
      o.giveawayCount, o.topSleevedCount, o.onHold, o.heldReason, o.specialRequest ?? '', o.notes, o.packedAt
    ])
  )
}

export function shipSalesCsv(sales: ShipSalesSummary): string {
  const rows: unknown[][] = sales.byBreak.map((b) => [b.breakLabel ?? 'Loose cards', b.cards, b.paidCards, b.giveaways, b.customers, money(b.revenueCents), money(b.avgCardCents)])
  rows.push(['TOTAL', sales.cardCount, sales.paidCardCount, sales.giveawayCount, sales.customerCount, money(sales.revenueCents), money(sales.avgCardCents)])
  return shipToCsv(['Break', 'Cards', 'Paid cards', 'Giveaways', 'Customers', 'Revenue', 'Avg card'], rows)
}

export interface ShipCsvExtras {
  warnings: Array<{ page: number | null; message: string; rawText: string | null; status: string; note: string | null }>
  imports: Array<{ name: string; filename: string; createdAt: string; counts: { customers?: number; breaks?: number; teamSlots?: number; warnings?: number; cardValueCents?: number } }>
}

/** Build one export over the floor (or one show of it). */
export function shipBuildCsv(kind: ShipExportKind, floor: ShipFloor, extras: ShipCsvExtras, showId?: string | null): string {
  const orders = shipOrderRows(floor, showId)
  switch (kind) {
    case 'orders':
      return shipOrdersCsv(orders)
    case 'shipments':
      return shipToCsv(
        ['Handle', 'Name', 'Tracking', 'Carrier', 'Service', 'Weight (oz)', 'Status', 'Status set at', 'Stage', 'Cards', 'Value', 'On hold', 'Notes'],
        orders.map((o) => [
          o.customer.handle, o.customer.realName, o.trackingNumber, o.carrier, o.serviceType, ounces(o.weightTenthsOz), SHIP_STATUS_LABELS[o.statusCode],
          o.statusSetAt, SHIP_STAGE_LABELS[o.stage], o.cardCount, money(o.valueCents), o.onHold, o.notes
        ])
      )
    case 'ledger': {
      const rows: unknown[][] = []
      for (const o of orders)
        for (const g of o.breaks)
          for (const t of g.teams)
            rows.push([g.breakLabel ?? '', t.teamName, o.customer.handle, o.customer.realName, t.orderRef, money(t.priceCents), t.isGiveaway, t.bagged, t.topSleeved, SHIP_STAGE_LABELS[o.stage], o.trackingNumber])
      return shipToCsv(['Break', 'Team', 'Handle', 'Name', 'Order ID', 'Price', 'Giveaway', 'Bagged', 'Top sleeved', 'Stage', 'Tracking'], rows)
    }
    case 'sales':
      return shipSalesCsv(shipSales(floor, showId))
    case 'customers':
      return shipToCsv(
        ['Handle', 'Name', 'Cards', 'Paid cards', 'Giveaways', 'Breaks', 'Revenue', 'Stage', 'On hold', 'New buyer'],
        shipSales(floor, showId).byCustomer.map((c) => [c.handle, c.realName, c.cards, c.paidCards, c.giveaways, c.breaks, money(c.revenueCents), SHIP_STAGE_LABELS[c.stage], c.onHold, c.isNew])
      )
    case 'checker': {
      const rows: unknown[][] = []
      const customers = new Map(floor.customers.map((c) => [c.id, c]))
      for (const br of shipBreakSummaries(floor, showId)) {
        for (const s of floor.slots.filter((x) => x.breakId === br.id)) {
          const c = customers.get(s.customerId)
          rows.push([br.breakLabel, br.status, s.teamName, c?.handle ?? '', c?.realName ?? '', c?.address ?? '', money(s.priceCents), s.isGiveaway, !!s.baggedAt, s.baggedAt, !!s.topSleevedAt])
        }
      }
      return shipToCsv(['Break', 'Break status', 'Team', 'Handle', 'Name', 'Address', 'Price', 'Giveaway', 'Bagged', 'Bagged at', 'Top sleeved'], rows)
    }
    case 'warnings':
      return shipToCsv(['Page', 'Message', 'Slip text', 'Status', 'Note'], extras.warnings.map((w) => [w.page, w.message, w.rawText, w.status, w.note]))
    case 'imports':
      return shipToCsv(
        ['Name', 'File', 'Uploaded', 'Buyers', 'Breaks', 'Cards', 'Warnings', 'Card value'],
        extras.imports.map((i) => [i.name, i.filename, i.createdAt, i.counts.customers ?? 0, i.counts.breaks ?? 0, i.counts.teamSlots ?? 0, i.counts.warnings ?? 0, money(i.counts.cardValueCents ?? 0)])
      )
    case 'tracking':
      return shipToCsv(['Handle', 'Tracking', 'Carrier', 'Service', 'Status'], orders.filter((o) => o.trackingNumber).map((o) => [o.customer.handle, o.trackingNumber, o.carrier, o.serviceType, SHIP_STATUS_LABELS[o.statusCode]]))
  }
}

/** Words a carrier's file might use, read into a status. */
export function shipStatusFromWords(raw: string): keyof typeof SHIP_STATUS_LABELS | null {
  const s = raw.trim().toLowerCase().replace(/[^a-z]+/g, ' ').trim()
  if (!s) return null
  if (/^(delivered|all good)/.test(s)) return 'delivered'
  if (/out for delivery/.test(s)) return 'out_for_delivery'
  if (/(in transit|accepted|shipped|sent|picked up|arrived|departed|processed)/.test(s)) return 'in_transit'
  if (/(label|pre shipment|shipping label created|created)/.test(s)) return 'label_created'
  if (/(return)/.test(s)) return 'returned'
  if (/(exception|alert|undeliverable|delay|notice left|held)/.test(s)) return 'exception'
  if (/(not shipped|pending)/.test(s)) return 'not_shipped'
  return null
}

/**
 * Read a pasted or uploaded tracking file: each line a tracking number and a
 * status, separated by a comma or a tab. A header line is skipped.
 */
export function shipParseTrackingFile(text: string): Array<{ trackingNumber: string; code: keyof typeof SHIP_STATUS_LABELS }> {
  const out: Array<{ trackingNumber: string; code: keyof typeof SHIP_STATUS_LABELS }> = []
  for (const raw of text.split(/\r?\n/)) {
    const parts = raw.split(/[,\t]/).map((p) => p.replace(/^"|"$/g, '').trim())
    const tracking = (parts[0] ?? '').replace(/\s+/g, '')
    if (!/^[A-Za-z0-9]{8,40}$/.test(tracking) || !/\d{6,}/.test(tracking)) continue
    const code = shipStatusFromWords(parts.slice(1).join(' '))
    if (code) out.push({ trackingNumber: tracking, code })
  }
  return out
}

const PRESHIP = new Set(['not_shipped', 'label_created'])

/**
 * A status a person set by hand is the truth: a tracking file may only move
 * it forward (a later scan), or move a package that had not left yet onto the
 * carrier's track. A status the file set may be replaced by the next file.
 */
export function shipFileMayUpdate(
  cur: { statusCode: keyof typeof SHIP_STATUS_LABELS; statusSource: string | null },
  code: keyof typeof SHIP_STATUS_LABELS
): boolean {
  if (cur.statusSource !== 'manual') return true
  if (PRESHIP.has(cur.statusCode) && code !== 'not_shipped') return true
  return SHIP_STATUS_RANK[code] > SHIP_STATUS_RANK[cur.statusCode]
}
