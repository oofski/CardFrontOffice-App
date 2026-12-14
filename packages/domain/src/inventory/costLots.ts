/**
 * THE COST-LAYER QUESTION (RM's costLots.ts): "Which cost layer did this come
 * out of?" Asked only when the layers on that shelf differ in price; the
 * answer is a list of picks, and it has to place every unit exactly once.
 */

export interface InvCostLot {
  id: string
  qtyRemaining: number
  costRemainingCents: number
  receivedAt: string
  sourceLabel: string | null
  vendor: string | null
}

export interface InvLotPick {
  lotId: string
  quantity: number
}

/** The per-unit cost of a layer, to the cent, for comparing and showing. */
export function invLotUnitCost(l: Pick<InvCostLot, 'qtyRemaining' | 'costRemainingCents'>): number {
  return l.qtyRemaining > 0 ? Math.round(l.costRemainingCents / l.qtyRemaining) : 0
}

/** Is there a choice to make? Only when two open layers differ by at least a cent a unit. */
export function invNeedsLotChoice(lots: readonly InvCostLot[]): boolean {
  const open = lots.filter((l) => l.qtyRemaining > 0)
  if (open.length < 2) return false
  const first = invLotUnitCost(open[0]!)
  return open.some((l) => Math.abs(invLotUnitCost(l) - first) >= 1)
}

export function invPickedQty(picks: readonly InvLotPick[]): number {
  return picks.reduce((n, p) => n + (p.quantity > 0 ? p.quantity : 0), 0)
}

/** The answer FIFO would give, for a starting point. */
export function invFifoPicks(lots: readonly InvCostLot[], quantity: number): InvLotPick[] {
  let need = quantity
  const out: InvLotPick[] = []
  for (const l of lots) {
    if (need <= 0) break
    const t = Math.min(l.qtyRemaining, need)
    if (t > 0) out.push({ lotId: l.id, quantity: t })
    need -= t
  }
  return out
}

/** Can these picks be booked? Returns the reason they cannot, in words, or null. */
export function invValidatePicks(lots: readonly InvCostLot[], picks: readonly InvLotPick[], quantity: number): string | null {
  const byId = new Map(lots.map((l) => [l.id, l]))
  const seen = new Set<string>()
  for (const p of picks) {
    if (!Number.isInteger(p.quantity) || p.quantity < 0) return 'Each layer takes a whole number.'
    if (p.quantity === 0) continue
    const lot = byId.get(p.lotId)
    if (!lot) return 'One of those cost layers has gone since the list was opened. Open it again.'
    if (seen.has(p.lotId)) return 'A layer was listed twice.'
    seen.add(p.lotId)
    if (p.quantity > lot.qtyRemaining) return `That layer only has ${lot.qtyRemaining} left.`
  }
  const placed = invPickedQty(picks)
  if (placed < quantity) return `${quantity - placed} still to place.`
  if (placed > quantity) return `${placed - quantity} more placed than are leaving.`
  return null
}

/** How a layer is named in the picker: its source, else its vendor, else when it came in. */
export function invLotLabel(l: Pick<InvCostLot, 'sourceLabel' | 'vendor' | 'receivedAt'>): string {
  return (l.sourceLabel ?? '').trim() || (l.vendor ?? '').trim() || 'Received ' + String(l.receivedAt ?? '').slice(0, 10)
}
