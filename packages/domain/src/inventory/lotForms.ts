/**
 * WHICH COST LAYER A SEALED CASE OR A LOOSE BOX CAME OFF (RM's lotForms.ts).
 *
 * The shelf's rule for what physically leaves (see invNextLoose) is: whole
 * cases off sealed cases while there are any; the boxes past them off loose
 * boxes first; a sealed case opened only when the loose ones run out. This
 * module says which LAYER each of those came from, first in first out within
 * each kind:
 *
 *   - a sealed case leaving is the oldest sealed case;
 *   - a loose box leaving is the oldest loose box;
 *   - a case that has to be opened is the oldest sealed case.
 *
 * So a loose box never stands in for a sealed case, and the cost booked is the
 * cost of what actually went. Everything here is in whole boxes (units).
 */

export interface InvFormLayer {
  id: string
  /** Units (boxes) the layer still holds. */
  boxes: number
  /** How many of those are loose. The rest are sealed, in whole cases. */
  loose: number
}

export interface InvFormTake {
  id: string
  boxes: number
  /** Of those, how many left loose (including boxes out of a case this take opened). */
  looseBoxes: number
}

export interface InvFormPlan {
  takes: InvFormTake[]
  /** Every layer after the take, in the same order. */
  after: InvFormLayer[]
  /** Units the layers could not supply. */
  short: number
}

const whole = (n: unknown): number => {
  const v = Math.trunc(Number(n))
  return Number.isFinite(v) && v > 0 ? v : 0
}

/**
 * A layer's loose count made to fit it: between none and all of its boxes, and
 * the sealed part a whole number of cases. A layer nobody has said anything
 * about (`stored` null) is loose exactly by its odd boxes.
 */
export function invNormalLoose(boxes: number, stored: number | null | undefined, boxesPerCase: number): number {
  const per = whole(boxesPerCase)
  const b = whole(boxes)
  if (!per || !b) return 0
  const odd = b % per
  let l = stored === null || stored === undefined || !Number.isFinite(Number(stored)) ? odd : Math.trunc(Number(stored))
  l = Math.min(Math.max(0, l), b)
  const sealedOdd = (b - l) % per
  if (sealedOdd !== 0) l += sealedOdd
  return Math.min(l, b)
}

/** How many boxes of an arriving layer are loose: what the movement said, else whole cases sealed and the rest loose. */
export function invArrivalLoose(boxes: number, explicit: number | null | undefined, boxesPerCase: number): number {
  return invNormalLoose(boxes, explicit === null || explicit === undefined ? null : explicit, boxesPerCase)
}

const sealedCases = (l: InvFormLayer, per: number): number => Math.floor((l.boxes - l.loose) / per)

/**
 * Which layers `wantBoxes` leave from, and in what form. Asked for more than
 * the layers hold, it takes everything and reports the difference in `short`.
 * With no boxes per case (`boxesPerCase` 0) it is plain oldest-first.
 */
export function invPlanFormTake(layers: readonly InvFormLayer[], boxesPerCase: number, wantBoxes: number): InvFormPlan {
  const per = whole(boxesPerCase) > 1 ? whole(boxesPerCase) : 0
  const st: InvFormLayer[] = layers.map((l) => {
    const boxes = whole(l.boxes)
    return { id: l.id, boxes, loose: per ? invNormalLoose(boxes, l.loose, per) : 0 }
  })
  let need = whole(wantBoxes)
  const taken = new Map<string, InvFormTake>()
  const give = (l: InvFormLayer, boxes: number, loose: number): void => {
    if (boxes <= 0) return
    const t = taken.get(l.id) ?? { id: l.id, boxes: 0, looseBoxes: 0 }
    t.boxes += boxes
    t.looseBoxes += loose
    taken.set(l.id, t)
    need -= boxes
  }

  if (per) {
    // 1. Whole cases off sealed cases, oldest first.
    let cases = Math.min(Math.floor(need / per), st.reduce((n, l) => n + sealedCases(l, per), 0))
    for (const l of st) {
      if (cases <= 0) break
      const k = Math.min(sealedCases(l, per), cases)
      if (k <= 0) continue
      l.boxes -= k * per
      give(l, k * per, 0)
      cases -= k
    }
    // 2. The rest off loose boxes, oldest first.
    for (const l of st) {
      if (need <= 0) break
      const t = Math.min(l.loose, need)
      if (t <= 0) continue
      l.loose -= t
      l.boxes -= t
      give(l, t, t)
    }
    // 3. Open sealed cases, oldest first, for what the loose ones could not cover.
    for (const l of st) {
      while (need > 0 && sealedCases(l, per) >= 1) {
        l.loose += per
        const t = Math.min(per, need)
        l.loose -= t
        l.boxes -= t
        give(l, t, t)
      }
      if (need <= 0) break
    }
  } else {
    for (const l of st) {
      if (need <= 0) break
      const t = Math.min(l.boxes, need)
      if (t <= 0) continue
      l.boxes -= t
      give(l, t, 0)
    }
  }

  const takes = st.map((l) => taken.get(l.id)).filter((t): t is InvFormTake => !!t)
  return { takes, after: st, short: Math.max(0, need) }
}

/**
 * The layers' loose counts made to agree with the shelf's loose count, which
 * is the one a person set ("Open a case", "These boxes are a sealed case").
 * More loose on the shelf: the oldest sealed cases are the ones opened. Fewer:
 * whole cases' worth of loose boxes go back to sealed, oldest first.
 */
export function invReconcileForms(layers: readonly InvFormLayer[], boxesPerCase: number, shelfLoose: number): InvFormLayer[] {
  const per = whole(boxesPerCase)
  const st: InvFormLayer[] = layers.map((l) => {
    const boxes = whole(l.boxes)
    return { id: l.id, boxes, loose: per ? invNormalLoose(boxes, l.loose, per) : 0 }
  })
  if (!per) return st
  const total = st.reduce((n, l) => n + l.boxes, 0)
  let target = Math.min(Math.max(0, Math.trunc(Number(shelfLoose) || 0)), total)
  const odd = (total - target) % per
  if (odd !== 0) target += odd
  let diff = target - st.reduce((n, l) => n + l.loose, 0)
  if (diff > 0) {
    for (const l of st) {
      if (diff < per) break
      const k = Math.min(sealedCases(l, per), Math.floor(diff / per))
      if (k <= 0) continue
      l.loose += k * per
      diff -= k * per
    }
  } else if (diff < 0) {
    let seal = Math.floor(-diff / per)
    for (const l of st) {
      if (seal <= 0) break
      const optional = l.loose - (l.boxes % per)
      const k = Math.min(Math.floor(optional / per), seal)
      if (k <= 0) continue
      l.loose -= k * per
      seal -= k
    }
  }
  return st
}
