import { invBoxesPerCase, invDescribeQty, invSealedAndLoose, invUnitsPerStockUnit, type InvProductUnits } from '../inventory/units'

/**
 * HOW MUCH OF AN ORDER HAS LANDED, AND WHAT A RECEIVE BUTTON SAYS
 * (RM's receiving.ts, receiveWords.ts and poBoxes.ts).
 *
 * Progress is measured against units COMING HERE: a drop-shipped unit is paid
 * for and never received, so it is not in the count. A part delivery is
 * pinned inside 1..99%: "100%" with a unit still due closes a shipment
 * somebody is waiting on, and "0%" on a started delivery sends somebody
 * looking for a truck that is already unloaded.
 */

export type PoReceiveState = 'none' | 'partial' | 'complete' | 'over'

export interface PoReceiveProgress {
  ordered: number
  received: number
  outstanding: number
  excess: number
  fraction: number
  percent: number
  state: PoReceiveState
}

/** Up to two places, never float dust: 4, 1.5, 0.08. */
export function poFormatCount(x: number): string {
  const r = Math.round(x * 100) / 100
  return Number.isInteger(r) ? r.toLocaleString('en-US') : String(r)
}

export function poReceiveProgress(orderedRaw: number, receivedRaw: number): PoReceiveProgress {
  const ordered = Math.max(0, Number.isFinite(orderedRaw) ? orderedRaw : 0)
  const received = Math.max(0, Number.isFinite(receivedRaw) ? receivedRaw : 0)
  const outstanding = Math.max(0, ordered - received)
  const excess = Math.max(0, received - ordered)
  const same = Math.abs(received - ordered) < 1e-9
  const state: PoReceiveState =
    ordered === 0 ? (received > 0 ? 'over' : 'none') : received === 0 ? 'none' : same ? 'complete' : received > ordered ? 'over' : 'partial'
  const fraction = ordered === 0 ? (received > 0 ? 1 : 0) : Math.min(1, received / ordered)
  const percent = state === 'partial' ? Math.min(99, Math.max(1, Math.round(fraction * 100))) : Math.round(fraction * 100)
  return { ordered, received, outstanding, excess, fraction, percent, state }
}

/**
 * Lines added up in STOCK units (cases for a case product), so a 4-case order
 * reads "4 units" and not 48 boxes. A loose box counts as its share of a case.
 */
export function poReceivableProgressOf(lines: ReadonlyArray<{ receivable: number; received: number; product: InvProductUnits }>): PoReceiveProgress {
  let ordered = 0
  let received = 0
  for (const l of lines) {
    const per = invUnitsPerStockUnit(l.product)
    ordered += Math.max(0, l.receivable) / per
    received += Math.max(0, l.received) / per
  }
  return poReceiveProgress(ordered, received)
}

/** "23 of 38 units · 61%". */
export function poReceiveSummary(p: PoReceiveProgress): string {
  const unit = p.ordered === 1 ? 'unit' : 'units'
  switch (p.state) {
    case 'none':
      return p.ordered === 0 ? 'Nothing to receive here' : `None of ${poFormatCount(p.ordered)} ${unit} received`
    case 'complete':
      return `All ${poFormatCount(p.ordered)} ${unit} received`
    case 'over':
      return `${poFormatCount(p.received)} of ${poFormatCount(p.ordered)} ${unit} received — ${poFormatCount(p.excess)} more than ordered`
    default:
      return `${poFormatCount(p.received)} of ${poFormatCount(p.ordered)} ${unit} · ${p.percent}%`
  }
}

/** Green only at complete: a part-received order in green reads as finished. */
export function poReceiveTone(p: PoReceiveProgress): 'idle' | 'partial' | 'done' | 'over' {
  return p.state === 'complete' ? 'done' : p.state === 'partial' ? 'partial' : p.state === 'over' ? 'over' : 'idle'
}

// ---------------------------------------------------------------------------
// Cases and loose boxes on a line
// ---------------------------------------------------------------------------

/** Units as whole stock units and loose boxes: { cases: 2, boxes: 3 } for 27 boxes of a 12-box case. */
export function poSplitUnits(p: InvProductUnits, units: number, loose?: number | null): { cases: number; boxes: number } {
  const per = invBoxesPerCase(p)
  if (per > 1) {
    const { sealedCases, looseBoxes } = invSealedAndLoose(units, loose ?? units % per, per)
    return { cases: sealedCases, boxes: looseBoxes }
  }
  return { cases: Math.max(0, units), boxes: 0 }
}

/** Cases and boxes typed on a form, as units. */
export function poUnitsOf(p: InvProductUnits, cases: number, boxes: number): number {
  const per = invBoxesPerCase(p)
  const c = Math.max(0, Math.trunc(cases) || 0)
  const b = Math.max(0, Math.trunc(boxes) || 0)
  return per > 1 ? c * per + b : c
}

/** The loose boxes on a line, made to fit: none, or up to the whole line, leaving whole cases sealed. */
export function poLineLooseUnits(p: InvProductUnits, quantity: number, typedLoose: number | null | undefined): number | null {
  const per = invBoxesPerCase(p)
  const b = Math.max(0, Math.trunc(Number(typedLoose)) || 0)
  if (per < 2 || b === 0) return null
  const loose = Math.min(b, quantity)
  const odd = (quantity - loose) % per
  return Math.min(quantity, loose + odd)
}

/**
 * Of `receiving` units arriving on a line, how many are loose boxes: the
 * line's sealed cases arrive sealed first, and its loose boxes loose. Null
 * when the line says nothing about loose boxes (the stock service then treats
 * whole cases as sealed and the odd boxes as loose).
 */
export function poReceiptLooseUnits(args: { product: InvProductUnits; lineQuantity: number; lineLoose: number | null | undefined; receivedBefore: number; receiving: number }): number | null {
  const per = invBoxesPerCase(args.product)
  if (per < 2 || args.lineLoose === null || args.lineLoose === undefined) return null
  const total = Math.max(0, args.lineQuantity)
  const loose = Math.min(Math.max(0, args.lineLoose), total)
  const sealed = total - loose
  const before = Math.max(0, args.receivedBefore)
  const now = Math.max(0, args.receiving)
  const sealedNow = Math.max(0, Math.min(before + now, sealed) - Math.min(before, sealed))
  return now - sealedNow + (sealedNow % per)
}

/** "2 cases + 6 boxes" for a line, with its loose boxes as bought. */
export function poDescribeLine(p: InvProductUnits, units: number, loose?: number | null): string {
  return invDescribeQty(p, units, loose ?? null)
}

// ---------------------------------------------------------------------------
// Words on the receive buttons
// ---------------------------------------------------------------------------

const unitsWord = (x: number): string => `${poFormatCount(x)} unit${x === 1 ? '' : 's'}`
const boxesWord = (x: number): string => `${poFormatCount(x)} loose box${x === 1 ? '' : 'es'}`

/**
 * The count form's own button: names what it will record, and says so plainly
 * when what was counted is everything still due (the press that closes it).
 * `units` are whole stock units, `boxes` loose boxes; never added together.
 */
export function poRecordButtonLabel(args: { units: number; boxes: number; whole: boolean }): string {
  const u = Math.max(0, args.units || 0)
  const b = Math.max(0, args.boxes || 0)
  if (u === 0 && b === 0) return 'Record delivery'
  if (args.whole) return 'Record all of it'
  return `Record ${[u > 0 ? unitsWord(u) : '', b > 0 ? boxesWord(b) : ''].filter(Boolean).join(' + ')}`
}

/** "Receive all 15 units of PO-1001 into Main?" — how much, which order, where. */
export function poReceiveAllQuestion(args: { poNumber: string; units: number; boxes?: number; destination: string | null }): string {
  const u = Math.max(0, args.units || 0)
  const b = Math.max(0, args.boxes || 0)
  const what = u > 0 && b > 0 ? `all ${unitsWord(u)} + ${boxesWord(b)}` : b > 0 ? `all ${boxesWord(b)}` : u > 0 ? `all ${unitsWord(u)}` : 'everything left'
  const where = args.destination ? ` into ${args.destination}` : ' onto their shelves'
  return `Receive ${what} of ${args.poNumber}${where}?`
}

export const PO_RECEIVE_ALL_HINT = 'Only part of it arrived? Cancel, then use "Part of it arrived" on the order to type what you counted — the rest stays on the order.'

/** Outstanding units on lines, as whole units and loose boxes, for the question above. */
export function poOutstandingToCount(lines: ReadonlyArray<{ product: InvProductUnits; outstanding: number; loose?: number | null }>): { units: number; boxes: number } {
  let units = 0
  let boxes = 0
  for (const l of lines) {
    if (l.outstanding <= 0) continue
    const s = poSplitUnits(l.product, l.outstanding, l.loose ?? null)
    units += s.cases
    boxes += s.boxes
  }
  return { units, boxes }
}

// ---------------------------------------------------------------------------
// Pending in: what is on its way, as Inventory shows it beside a count
// ---------------------------------------------------------------------------

export interface PoPendingOrder {
  poId: string
  poNumber: string
  supplier: string | null
  units: number
}

/** "+3 + 6 boxes" beside a shelf count, or null when nothing is coming. */
export function poPendingInText(p: InvProductUnits, units: number): string | null {
  if (!(units > 0)) return null
  const s = poSplitUnits(p, units, null)
  if (s.boxes === 0) return `+${s.cases.toLocaleString('en-US')}`
  if (s.cases === 0) return `+${s.boxes.toLocaleString('en-US')} box${s.boxes === 1 ? '' : 'es'}`
  return `+${s.cases.toLocaleString('en-US')} + ${s.boxes.toLocaleString('en-US')} box${s.boxes === 1 ? '' : 'es'}`
}

/** "On its way, not yet in the count: 2 cases on PO-1001 (Sample Wholesale)." */
export function poPendingInTitle(p: InvProductUnits, orders: readonly PoPendingOrder[]): string | null {
  const parts = orders.filter((o) => o.units > 0).map((o) => `${invDescribeQty(p, o.units)} on ${o.poNumber}${o.supplier ? ` (${o.supplier})` : ''}`)
  return parts.length ? `On its way, not yet in the count: ${parts.join(' · ')}.` : null
}
