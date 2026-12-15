/**
 * SALES: returns and refunds. The sale itself is corrected (five cases
 * becomes four), so the stock, the total and the cost of the sale all follow.
 */
import { formatCents } from '../money'

export interface SalesReturnLine {
  quantity: number
  amountCents: number
  productId: string | null
}

export interface SalesReturnInput {
  quantity: number
  refundCents: number
  restock: boolean
}

/** The refund a return starts at: the line's own amount, pro rata. */
export function salesDefaultRefund(line: { quantity: number; amountCents: number }, qty: number): number {
  const q = Math.trunc(Number(line.quantity) || 0)
  if (!(q > 0)) return 0
  return Math.round((Math.trunc(Number(line.amountCents)) || 0) * (Math.min(Math.trunc(Number(qty) || 0), q) / q))
}

/** Why this return cannot be recorded, or null. */
export function salesReturnRefusal(line: SalesReturnLine | null, input: SalesReturnInput, otherLines: number): string | null {
  if (!line) return 'That line is not on this order any more.'
  if (!line.productId) return 'A typed line has no product to send back. Adjust its price instead.'
  const qty = input.quantity
  if (!Number.isInteger(qty) || qty <= 0) return 'Say how many came back.'
  if (qty > line.quantity) return `This line only sold ${line.quantity}.`
  if (!Number.isInteger(input.refundCents)) return 'Say how much is refunded: $0.00 if nothing is.'
  if (input.refundCents < 0) return 'The refund cannot be negative.'
  if (!input.restock && !(input.refundCents > 0)) return 'Nothing is coming back and nothing is refunded, so there is nothing to record.'
  if (input.refundCents > line.amountCents) return `The refund cannot be more than the line came to (${formatCents(line.amountCents)}).`
  if (input.restock && qty === line.quantity) {
    if (otherLines <= 0) return 'Every unit on this order is coming back. Void the order instead; that puts the stock back and takes the sale off.'
    if (input.refundCents !== line.amountCents) {
      return `All ${qty} came back, so the line comes off the order and the refund is the whole line (${formatCents(line.amountCents)}). A restocking fee goes on as a line of its own.`
    }
  }
  return null
}

/** What the line becomes: fewer units when restocked, a smaller amount either way, or gone. */
export function salesReturnLineChange(line: { quantity: number; amountCents: number }, input: SalesReturnInput): { remove: true } | { quantity: number; amountCents: number } {
  const amountCents = line.amountCents - input.refundCents
  if (!input.restock) return { quantity: line.quantity, amountCents }
  const quantity = line.quantity - input.quantity
  if (quantity <= 0) return { remove: true }
  return { quantity, amountCents }
}

/**
 * Take the returned units off a split line: shelf slices first, last one first,
 * so what comes back is what went out of our building.
 */
export function salesSlicesAfterReturn<S extends { quantity: number; source: string }>(slices: readonly S[], qty: number): S[] {
  let left = Math.trunc(Number(qty) || 0)
  const out = slices.map((s) => ({ ...s, quantity: Math.trunc(Number(s.quantity) || 0) }))
  const order = [...out.filter((s) => s.source === 'stock').reverse(), ...out.filter((s) => s.source !== 'stock').reverse()]
  for (const s of order) {
    if (left <= 0) break
    const take = Math.min(left, s.quantity)
    s.quantity -= take
    left -= take
  }
  return out.filter((s) => s.quantity > 0)
}

export function salesDescribeReturn(r: { quantity: number; item: string; refundCents: number; restocked: boolean; locationName?: string | null; costCents?: number | null }): string {
  const what = `${r.quantity} × ${r.item}`
  if (!r.restocked) return `${what}: refunded ${formatCents(r.refundCents)}, not coming back (refund only)`
  const cost = r.costCents !== null && r.costCents !== undefined ? ` (cost ${formatCents(r.costCents)})` : ''
  return `${what}: refunded ${formatCents(r.refundCents)}, back on the shelf${r.locationName ? ` at ${r.locationName}` : ''}${cost}`
}
