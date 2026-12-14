/**
 * The three bench steps every break goes through before its cards can be
 * packed: sleeve and top-load the whole break, sort it into trays, then bag it
 * team by team. Each step opens only when the one before it is done. Packing
 * (step 4) and scanning out (step 5) belong to the whole floor, not a break.
 */
export type BreakStepId = 'sleeve' | 'sort' | 'bag'
export interface BreakStepDef {
  id: BreakStepId
  n: number
  label: string
  detail: string
  perTeam: boolean
}
export const BREAK_STEPS: BreakStepDef[] = [
  {
    id: 'sleeve',
    n: 1,
    label: 'Sleeve & top-load',
    detail: 'Every card in this break into a sleeve and a top loader.',
    perTeam: false
  },
  {
    id: 'sort',
    n: 2,
    label: 'Sort into trays',
    detail: 'Lay the sleeved cards into trays, one team per tray.',
    perTeam: false
  },
  {
    id: 'bag',
    n: 3,
    label: 'Sticker & team-bag',
    detail: 'Team by team: match the buyer, bag it, sticker it, into the break box.',
    perTeam: true
  }
]
export type ShipStepId = 'pack' | 'scan'
export interface ShipStepDef {
  id: ShipStepId
  n: number
  label: string
  detail: string
}
export const SHIP_STEPS: ShipStepDef[] = [
  {
    id: 'pack',
    n: BREAK_STEPS.length + 1,
    label: 'Pack',
    detail: 'Build each buyer’s package from the break boxes.'
  },
  {
    id: 'scan',
    n: BREAK_STEPS.length + 2,
    label: 'Scan & ship',
    detail: 'Label it, scan it out, and hand it to the carrier.'
  }
]
export function breakStep(id: BreakStepId): BreakStepDef {
  const found = BREAK_STEPS.find((s) => s.id === id)
  return found ?? BREAK_STEPS[0]!
}
export interface StepStamp {
  at: string | null
  by: string | null
}
export const NO_STAMP: StepStamp = { at: null, by: null }
export function isStamped(stamp: StepStamp | null | undefined): boolean {
  return !!stamp?.at
}
/** One team's line in step 3: a buyer's card, or a team nobody bought (bagged to the house). */
export interface BreakBagRow {
  teamName: string
  spotWith: string[]
  handle: string | null
  realName: string
  slotId: string | null
  bagged: boolean
  baggedAt: string | null
  orderId: string | null
  buyOrder: number | null
  slipPage: number | null
  slipPosition: number | null
  isGiveaway: boolean
  readable: boolean
}
export function bagRowKey(row: {
  slotId: string | null
  teamName: string
}): string {
  return row.slotId ? `slot:${row.slotId}` : `team:${row.teamName}`
}
export interface BreakStepState {
  breakId: string
  breakLabel: string
  sleeve: StepStamp
  sort: StepStamp
  baggedTeams: number
  totalTeams: number
}
export interface BreakBenchDetail {
  state: BreakStepState
  rows: BreakBagRow[]
  bagBlockedReason: string | null
  shipGate: ShipGate
}
export interface FloorPackages {
  total: number
  packed: number
  shipped: number
}
export const NO_PACKAGES: FloorPackages = { total: 0, packed: 0, shipped: 0 }
export function orderSeq(orderId: string | null | undefined): number {
  const digits = (orderId ?? '').replace(/\D+/g, '')
  if (!digits)
    return Number.MAX_SAFE_INTEGER
  const n = Number(digits)
  return Number.isSafeInteger(n) ? n : Number.MAX_SAFE_INTEGER
}
export function compareBagRows(a: BreakBagRow, b: BreakBagRow): number {
  if (a.readable !== b.readable)
    return a.readable ? -1 : 1
  const ao = orderSeq(a.orderId)
  const bo = orderSeq(b.orderId)
  if (ao !== bo)
    return ao - bo
  const ap = a.slipPage ?? Number.MAX_SAFE_INTEGER
  const bp = b.slipPage ?? Number.MAX_SAFE_INTEGER
  if (ap !== bp)
    return ap - bp
  const ai = a.slipPosition ?? Number.MAX_SAFE_INTEGER
  const bi = b.slipPosition ?? Number.MAX_SAFE_INTEGER
  if (ai !== bi)
    return ai - bi
  return a.teamName.localeCompare(b.teamName)
}
export function sortBagRows(rows: BreakBagRow[]): BreakBagRow[] {
  let n = 0
  return [...rows].sort(compareBagRows).map((r) => ({
    ...r,
    buyOrder: r.handle ? ++n : null
  }))
}
export interface BagRowCounts {
  sold: number
  unsold: number
  unreadable: number
  total: number
}
export function bagRowCounts(rows: BreakBagRow[]): BagRowCounts {
  let sold = 0
  let unsold = 0
  let unreadable = 0
  for (const r of rows) {
    if (!r.handle)
      unsold++
    else if (!r.readable)
      unreadable++
    else
      sold++
  }
  return { sold, unsold, unreadable, total: rows.length }
}
export function slateSentence(counts: BagRowCounts): string | null {
  if (counts.total === 0)
    return null
  if (counts.unsold === 0 && counts.unreadable === 0)
    return null
  const parts: string[] = [`${counts.sold} of ${counts.total} sold`]
  if (counts.unsold > 0) {
    parts.push(`${counts.unsold} nobody bought, bagged to the house`)
  }
  if (counts.unreadable > 0) {
    parts.push(`${counts.unreadable} the slip did not read — at the bottom, check them against the paper`)
  }
  return parts.join(' · ')
}
export function canStartStep(step: BreakStepId, state: BreakStepState): boolean {
  switch (step) {
    case 'sleeve':
      return true
    case 'sort':
      return isStamped(state.sleeve)
    case 'bag':
      return isStamped(state.sleeve) && isStamped(state.sort)
    default: {
      const never: never = step
      throw new Error(`Unknown break step: ${String(never)}`)
    }
  }
}
export function blockedReason(step: BreakStepId, state: BreakStepState): string | null {
  if (canStartStep(step, state))
    return null
  if (step === 'sort')
    return 'Sleeve and top-load this break first.'
  return isStamped(state.sleeve)
    ? 'Sort this break into trays first.'
    : 'Sleeve, top-load and sort this break first.'
}
/** Undoing step 1 undoes step 2, which was done on top of it. */
export function stepsClearedBy(step: BreakStepId): BreakStepId[] {
  if (step === 'sleeve')
    return ['sort']
  return []
}
export function isStepDone(step: BreakStepId, state: BreakStepState): boolean {
  if (step === 'sleeve')
    return isStamped(state.sleeve)
  if (step === 'sort')
    return isStamped(state.sort)
  return state.totalTeams > 0 && state.baggedTeams >= state.totalTeams
}
export function isBreakReady(state: BreakStepState): boolean {
  return BREAK_STEPS.every((s) => isStepDone(s.id, state))
}
export function currentStep(state: BreakStepState): BreakStepId | null {
  return BREAK_STEPS.find((s) => !isStepDone(s.id, state))?.id ?? null
}
/** Sleeving and sorting are a tenth each; bagging, team by team, is the rest. */
export function breakProgress(state: BreakStepState): number {
  const bagShare = state.totalTeams > 0 ? state.baggedTeams / state.totalTeams : 0
  const done = (isStamped(state.sleeve) ? 1 : 0) + (isStamped(state.sort) ? 1 : 0)
  return Math.min(1, done * 0.1 + bagShare * 0.8)
}
export function breaksNotReady(states: BreakStepState[]): BreakStepState[] {
  return states.filter((s) => !isBreakReady(s))
}
export function notReadyMessage(states: BreakStepState[]): string | null {
  const blocked = breaksNotReady(states)
  if (!blocked.length)
    return null
  const parts = blocked.map((s) => {
    const step = currentStep(s)
    const what = step === 'bag' ? `${s.baggedTeams}/${s.totalTeams} bagged` : breakStep(step ?? 'sleeve').label
    return `#${s.breakLabel} (${what})`
  })
  const list = parts.length <= 3 ? parts.join(', ') : `${parts.slice(0, 3).join(', ')} and ${parts.length - 3} more`
  return `${blocked.length === 1 ? 'This break is' : 'These breaks are'} not finished on the bench yet: ${list}.`
}
export type ShipGateStatus = 'locked' | 'waiting' | 'go'
export interface ShipGate {
  status: ShipGateStatus
  reason: string
  packages: FloorPackages
}
/** Packing waits until every break on the floor is off the bench. */
export function shipGate(breakId: string, all: BreakStepState[], packages: FloorPackages): ShipGate {
  const mine = all.find((s) => s.breakId === breakId) ?? null
  if (!mine || !isBreakReady(mine)) {
    const step = mine ? currentStep(mine) : null
    return {
      packages,
      status: 'locked',
      reason: step
        ? `Finish this break first — step ${breakStep(step).n}, ${breakStep(step).label.toLowerCase()}.`
        : 'Finish this break on the bench first.'
    }
  }
  const others = all.filter((s) => s.breakId !== breakId && !isBreakReady(s))
  if (others.length) {
    return {
      packages,
      status: 'waiting',
      reason: `This break is boxed. ${notReadyMessage(others)}`
    }
  }
  return {
    packages,
    status: 'go',
    reason: 'Every break is off the bench — packing can start.'
  }
}
export type ShipStepStatus = 'locked' | 'ready' | 'done'
export interface ShipStepView extends ShipStepDef {
  status: ShipStepStatus
  done: number
  total: number
  reason: string | null
}
export function shipStepViews(gate: ShipGate): ShipStepView[] {
  const p = gate.packages
  const complete = (n: number): boolean => p.total > 0 && n >= p.total
  const open = gate.status === 'go'
  return SHIP_STEPS.map((s) => {
    if (s.id === 'pack') {
      const status: ShipStepStatus = complete(p.packed) ? 'done' : open ? 'ready' : 'locked'
      return {
        ...s,
        status,
        done: p.packed,
        total: p.total,
        reason: status === 'locked' ? gate.reason : null
      }
    }
    const packingLeft = Math.max(0, p.total - p.packed)
    const status: ShipStepStatus = complete(p.shipped)
      ? 'done'
      : open && p.total > 0 && packingLeft === 0
        ? 'ready'
        : 'locked'
    return {
      ...s,
      status,
      done: p.shipped,
      total: p.total,
      reason: status !== 'locked'
        ? null
        : !open
          ? gate.reason
          : p.total === 0
            ? 'No packages on the floor yet.'
            : `${packingLeft} of ${p.total} ${packingLeft === 1 ? 'package is' : 'packages are'} still to pack.`
    }
  })
}
