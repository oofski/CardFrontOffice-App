/**
 * THE STOCK LEDGER: every movement is a row, and these are their kinds.
 * RM's Admin → Stock movements read "Sale, Purchase, Restock, Adjustment,
 * Break, Giveaway, Case opened"; CFO keeps those words and names the kinds a
 * module can ask for.
 */

export const INV_TXN_TYPES = [
  'receive',
  'consume',
  'sale',
  'adjust',
  'transfer_out',
  'transfer_in',
  'open_case',
  'count',
  'reversal'
] as const
export type InvTxnType = (typeof INV_TXN_TYPES)[number]

export const INV_TXN_LABELS: Record<InvTxnType, string> = {
  receive: 'Received',
  consume: 'Used',
  sale: 'Sale',
  adjust: 'Adjustment',
  transfer_out: 'Moved out',
  transfer_in: 'Moved in',
  open_case: 'Case opened',
  count: 'Stock count',
  reversal: 'Reversed'
}

/** Where a layer came from, for the picker and the provenance list. */
export const INV_LOT_SOURCES = ['receipt', 'opening', 'adjustment', 'transfer', 'count'] as const
export type InvLotSource = (typeof INV_LOT_SOURCES)[number]

export const INV_LOT_SOURCE_LABELS: Record<InvLotSource, string> = {
  receipt: 'Received',
  opening: 'Opening stock',
  adjustment: 'Found stock',
  transfer: 'Moved in',
  count: 'Stock count'
}

/**
 * Who a consumption is for, as other modules name it. Free text is allowed
 * (a module may add its own), these are the ones the screens put words to.
 */
export const INV_SOURCE_KIND_LABELS: Record<string, string> = {
  manual: 'By hand',
  counter_sale: 'Counter sale',
  scan: 'Scan',
  incoming: 'Logged shipment',
  purchase_order: 'Purchase order',
  sales_order: 'Sales order',
  break: 'Break',
  giveaway: 'Giveaway',
  consignment: 'Consignment',
  count: 'Stock count',
  website_order: 'Website order',
  hold: 'Selling desk'
}

export function invSourceKindLabel(kind: string | null | undefined): string {
  if (!kind) return ''
  return INV_SOURCE_KIND_LABELS[kind] ?? kind.replace(/_/g, ' ')
}

/** Incoming shipments logged by hand (RM's inventory_incoming). */
export const INV_INCOMING_STATUSES = ['expected', 'received', 'cancelled'] as const
export type InvIncomingStatus = (typeof INV_INCOMING_STATUSES)[number]
