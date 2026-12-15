/**
 * Human-readable document numbers (tenancy rule 8).
 *
 * Ported in spirit from RM's numbering.ts. Rows are identified by UUIDv7; what
 * a person reads, says on the phone and types into QuickBooks is a short number
 * like SO-1042. Those come from a per-workspace counter (the `counters` table),
 * so two workspaces can both have SO-1042 and neither ever sees the other's.
 *
 * "START AT" MEANS THE NEXT NUMBER, ALWAYS. A business moving in from another
 * system already has a series, and the app has to pick it up where they left
 * off. Every number crossing this contract is the next one that WILL be
 * issued.
 *
 * A START CAN ONLY MOVE FORWARD. The counter is a floor combined with the
 * highest number already issued, which is what stops a deleted document handing
 * its number out twice. A start below that is a value the generator would
 * silently ignore, which is worse than being told no; validateSeriesStart
 * refuses it and names the number it must clear.
 */

export interface SeriesDefinition {
  /** Stored key in the counters table. */
  key: string
  label: string
  /** Printed before the number, e.g. 'SO-'. Empty for bare numbers. */
  prefix: string
  /** Minimum digits; wider numbers widen rather than truncate. */
  pad: number
  /** The first number issued on an empty workspace. */
  first: number
  hint: string
}

export const SERIES = {
  note: { key: 'note', label: 'Notes', prefix: 'N-', pad: 4, first: 1001, hint: 'The example module that proves the pattern.' },
  sales_order: { key: 'sales_order', label: 'Sales orders', prefix: 'SO-', pad: 4, first: 1001, hint: 'Given to a sales order when it is written.' },
  purchase_order: { key: 'purchase_order', label: 'Purchase orders', prefix: 'PO-', pad: 4, first: 1001, hint: 'Given to a purchase order when it is raised.' },
  consignment: { key: 'consignment', label: 'Consignment orders', prefix: 'CONS-', pad: 4, first: 1, hint: 'Given to goods sent out on consignment.' },
  // Deliberately bare: an invoice number goes to QuickBooks as typed, and most
  // existing series are plain digits.
  invoice: { key: 'invoice', label: 'Invoice numbers', prefix: '', pad: 1, first: 1001, hint: 'The number QuickBooks receives.' },
  // Bare five digits, as written on a carton; each box is the case number plus its position (10042-07).
  case_serial: { key: 'case_serial', label: 'Case and box numbers', prefix: '', pad: 5, first: 10001, hint: 'Given to each case or box as it is received.' }
} as const satisfies Record<string, SeriesDefinition>

export type SeriesKey = keyof typeof SERIES

export function isSeriesKey(value: unknown): value is SeriesKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SERIES, value)
}

/** The number as printed: prefix plus zero-padded digits. */
export function formatSeriesNumber(series: SeriesKey, value: number): string {
  const def = SERIES[series]
  const n = Math.trunc(Number(value))
  if (!Number.isFinite(n) || n < 0) return '—'
  return def.prefix + String(n).padStart(def.pad, '0')
}

/** One series as a settings screen needs it. */
export interface SeriesState {
  series: SeriesKey
  /** The number the next document will get. */
  next: number
  /** The highest number actually issued, or 0 for none. */
  issued: number
}

/** The lowest start the series will accept right now. */
export function seriesMinimum(state: SeriesState): number {
  return Math.max(1, state.issued + 1)
}

/**
 * Is this a start the series can take? Returns the reason it cannot, written to
 * be shown as-is, or null when it can.
 */
export function validateSeriesStart(state: SeriesState, value: number): string | null {
  if (!Number.isFinite(value) || !Number.isInteger(value)) return 'That has to be a whole number.'
  if (value < 1) return 'A number has to be at least 1.'
  const minimum = seriesMinimum(state)
  if (value < minimum) {
    return state.issued > 0
      ? `${formatSeriesNumber(state.series, state.issued)} has already been issued, so the next ` +
          `one has to be ${formatSeriesNumber(state.series, minimum)} or higher.`
      : `That has to be ${formatSeriesNumber(state.series, minimum)} or higher.`
  }
  return null
}
