/**
 * WHAT ONE UNIT OF STOCK IS, AND HOW A COUNT READS.
 *
 * Ported from RM's units.ts, looseBoxes.ts and productUnits.ts, with the one
 * change CFO's rules force: quantities are whole numbers. RM held a case
 * product in fractional cases (a box out of a 12-box case was 0.0833); here
 * that product is COUNTED IN BOXES, so the same shelf is 13 boxes, read back to
 * a person as "1 case + 1 box". Nothing is lost and nothing is rounded.
 *
 *   - A case product with boxes per case set counts boxes ("units" below).
 *   - Every other product counts its own stock unit: a case with no divisor
 *     counts cases, a box product boxes, a pack product packs.
 *
 * Every quantity in the stock services, the API and the tables is in these
 * units. `unitsPerCase` turns a number of cases into units.
 */

export const INV_UNIT_TYPES = ['case', 'box', 'pack', 'single', 'other'] as const
export type InvUnitType = (typeof INV_UNIT_TYPES)[number]

export function isInvUnitType(v: unknown): v is InvUnitType {
  return typeof v === 'string' && (INV_UNIT_TYPES as readonly string[]).includes(v)
}

export interface InvProductUnits {
  unitType: string
  boxesPerCase?: number | null
  packsPerBox?: number | null
}

const positiveInt = (n: unknown): number => {
  const v = Math.trunc(Number(n))
  return Number.isFinite(v) && v > 0 ? v : 0
}

/** Boxes in one case when this product's count is in boxes of a case; 0 otherwise. */
export function invBoxesPerCase(p: InvProductUnits): number {
  return p.unitType === 'case' ? positiveInt(p.boxesPerCase) : 0
}

/** Does this product's shelf tell sealed cases from loose boxes? */
export function invTracksLoose(p: InvProductUnits): boolean {
  return invBoxesPerCase(p) > 1
}

/** The thing one counted unit is: 'box' for a case product with a divisor, else its stock unit. */
export function invCountUnit(p: InvProductUnits): InvUnitType {
  if (invBoxesPerCase(p) > 0) return 'box'
  return isInvUnitType(p.unitType) ? p.unitType : 'other'
}

/** Units in one stock unit: boxes per case for a counted-in-boxes case, else 1. */
export function invUnitsPerStockUnit(p: InvProductUnits): number {
  return invBoxesPerCase(p) || 1
}

/** A count of cases and boxes, as units. Throws on anything not whole. */
export function invUnitsOf(p: InvProductUnits, parts: { cases?: number; boxes?: number }): number {
  const cases = Number(parts.cases ?? 0)
  const boxes = Number(parts.boxes ?? 0)
  if (!Number.isInteger(cases) || !Number.isInteger(boxes)) throw new Error('Quantities are whole numbers.')
  const per = invBoxesPerCase(p)
  if (boxes !== 0 && !per && p.unitType === 'case') throw new Error('Set boxes per case before counting boxes of this product.')
  return cases * (per || 1) + boxes
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US')} ${n === 1 || n === -1 ? one : many}`

export function invUnitWord(unit: string, count = 1): string {
  const one = unit === 'box' ? 'box' : unit === 'case' ? 'case' : unit === 'pack' ? 'pack' : unit === 'single' ? 'single' : 'unit'
  const many = unit === 'box' ? 'boxes' : `${one}s`
  return Math.abs(count) === 1 ? one : many
}

/** "2 cases + 3 boxes", "1 case", "5 boxes" for a counted-in-boxes case; "4 boxes", "1 pack" otherwise. */
export function invDescribeQty(p: InvProductUnits, units: number, loose?: number | null): string {
  const n = Math.trunc(Number(units) || 0)
  const per = invBoxesPerCase(p)
  if (per > 1) {
    const sign = n < 0 ? '−' : ''
    const abs = Math.abs(n)
    const l = loose === null || loose === undefined ? abs % per : invReconcileLoose(abs, loose, per)
    const sealed = (abs - l) / per
    return sign + invDescribeSealedLoose(sealed, l)
  }
  if (per === 1) return plural(n, 'case', 'cases')
  const unit = invCountUnit(p)
  return plural(n, invUnitWord(unit, 1), invUnitWord(unit, 2))
}

/** "1 case + 2 boxes" from sealed cases and loose boxes (RM's describeSealedLoose). */
export function invDescribeSealedLoose(sealedCases: number, looseBoxes: number): string {
  const cases = plural(sealedCases, 'case', 'cases')
  const boxes = plural(looseBoxes, 'box', 'boxes')
  if (looseBoxes === 0) return cases
  if (sealedCases === 0) return boxes
  return `${cases} + ${boxes}`
}

/**
 * A loose count made to fit a shelf of `totalBoxes`: between none and all of
 * them, and the sealed remainder a whole number of cases (the odd boxes out are
 * loose). RM's reconcileLoose.
 */
export function invReconcileLoose(totalBoxes: number, loose: number | null | undefined, boxesPerCase: number): number {
  const per = positiveInt(boxesPerCase)
  const total = Math.max(0, Math.trunc(Number(totalBoxes) || 0))
  if (!per) return 0
  let l = Math.min(Math.max(0, Math.trunc(Number(loose) || 0)), total)
  const odd = (total - l) % per
  if (odd !== 0) l += odd
  return Math.min(l, total)
}

/** Sealed cases and loose boxes on a shelf. */
export function invSealedAndLoose(totalBoxes: number, loose: number | null | undefined, boxesPerCase: number): { sealedCases: number; looseBoxes: number } {
  const per = positiveInt(boxesPerCase)
  if (!per) return { sealedCases: 0, looseBoxes: 0 }
  const l = invReconcileLoose(totalBoxes, loose, per)
  return { sealedCases: Math.max(0, (Math.max(0, totalBoxes) - l) / per), looseBoxes: l }
}

/**
 * The shelf's loose count after a movement of `deltaBoxes` (RM's nextLoose):
 *   - arriving: whole cases arrive sealed, the boxes past them loose, unless the
 *     movement says how many are loose (`explicit`);
 *   - leaving: whole cases come off sealed cases, single boxes off loose boxes
 *     first, and a sealed case is opened only when the loose ones run out.
 */
export function invNextLoose(args: { totalBefore: number; loose: number; deltaBoxes: number; boxesPerCase: number; explicit?: number | null }): number {
  const per = positiveInt(args.boxesPerCase)
  if (!per) return 0
  const before = Math.max(0, Math.trunc(Number(args.totalBefore) || 0))
  const delta = Math.trunc(Number(args.deltaBoxes) || 0)
  const after = Math.max(0, before + delta)
  let loose = invReconcileLoose(before, args.loose, per)
  if (args.explicit !== null && args.explicit !== undefined && Number.isFinite(Number(args.explicit))) {
    return invReconcileLoose(after, loose + Math.trunc(Number(args.explicit)), per)
  }
  if (delta > 0) return invReconcileLoose(after, loose + (delta % per), per)
  if (delta < 0) {
    let sealed = (before - loose) / per
    const want = -delta
    const fromSealed = Math.min(Math.floor(want / per), sealed)
    sealed -= fromSealed
    let rest = want - fromSealed * per
    if (loose >= rest) {
      loose -= rest
      rest = 0
    } else {
      rest -= loose
      loose = 0
      const opened = Math.min(Math.ceil(rest / per), sealed)
      loose = Math.max(0, opened * per - rest)
    }
    return invReconcileLoose(after, loose, per)
  }
  return invReconcileLoose(after, loose, per)
}

/** Is a case product's stock part-opened? 'partial': only loose boxes; 'mixed': sealed and loose side by side. */
export function invCaseOpenState(p: InvProductUnits, units: number, loose: number | null | undefined): 'partial' | 'mixed' | null {
  const per = invBoxesPerCase(p)
  if (per < 2 || units <= 0) return null
  const { sealedCases, looseBoxes } = invSealedAndLoose(units, loose, per)
  if (looseBoxes === 0) return null
  return sealedCases > 0 ? 'mixed' : 'partial'
}

/** Guess boxes per case from a name like "2026 Example Baseball Hobby 12-Box Case". */
export function invBoxesPerCaseFromName(name: string): number | null {
  const m = /(\d{1,3})\s*-?\s*(?:box|bx)\b/i.exec(String(name ?? ''))
  if (!m) return null
  const n = Number(m[1])
  return n >= 2 && n <= 200 ? n : null
}

/** Guess the stock unit from a name: "case", "pack" or "box". */
export function invUnitTypeFromName(name: string): InvUnitType {
  const s = String(name ?? '').toLowerCase()
  if (/\bcase\b/.test(s)) return 'case'
  if (/\bpacks?\b/.test(s) && !/\bbox\b/.test(s)) return 'pack'
  return 'box'
}

/** A whole number of stock units at or below `reorderPoint` (in stock units)? 0 = off. */
export function invIsLowStock(p: InvProductUnits & { reorderPoint: number }, unitsOnHand: number): boolean {
  if (!(p.reorderPoint > 0)) return false
  return unitsOnHand <= p.reorderPoint * invUnitsPerStockUnit(p)
}
