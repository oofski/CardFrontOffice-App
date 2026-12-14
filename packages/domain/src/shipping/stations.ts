/**
 * The packing bench as two jobs, pick and pack, worked from several stations
 * at once. A station takes a buyer's package by writing a claim; the claim
 * stays theirs while the screen keeps beating. A claim that stops beating goes
 * stale after 90 seconds (shown, still held) and lapses after ten minutes, when
 * anyone may take the package over. Claims are never edited into a new owner:
 * taking over writes a new claim that names the one it supersedes, so the
 * history of who had what is never rewritten.
 *
 * A picker finishing a package hands it to the pack queue. A packer who finds
 * it wrong sends it back with a reason, which puts it back in front of pickers.
 */

export type ShipStationRole = 'pick' | 'pack'
export const SHIP_STATION_ROLES: ShipStationRole[] = ['pick', 'pack']
export function isShipStationRole(v: unknown): v is ShipStationRole {
  return v === 'pick' || v === 'pack'
}

export const SHIP_CLAIM_LEASE_MS = 10 * 60 * 1000
export const SHIP_CLAIM_STALE_MS = 90 * 1000
export const SHIP_CLAIM_BEAT_MS = 30 * 1000
export const SHIP_STATION_SESSION_MAX_MS = 12 * 60 * 60 * 1000
export const SHIP_SEND_BACK_PREFIX = 'sent back:'

export interface ShipWorkClaim {
  id: string
  shipmentId: string
  role: ShipStationRole
  stationId: string
  operatorId: string | null
  claimedAt: string
  heartbeatAt: string
  finishedAt: string | null
  releasedAt: string | null
  supersedes: string | null
  note: string | null
}

export type ShipClaimState = 'live' | 'stale' | 'expired' | 'finished' | 'dead'

export function shipClaimState(claim: ShipWorkClaim, deadIds: ReadonlySet<string>, now: number): ShipClaimState {
  if (claim.releasedAt || deadIds.has(claim.id)) return 'dead'
  if (claim.finishedAt) return 'finished'
  const age = now - Date.parse(claim.heartbeatAt)
  if (!Number.isFinite(age)) return 'live'
  if (age > SHIP_CLAIM_LEASE_MS) return 'expired'
  if (age > SHIP_CLAIM_STALE_MS) return 'stale'
  return 'live'
}

export function shipSupersededIds(claims: readonly ShipWorkClaim[]): Set<string> {
  const out = new Set<string>()
  for (const c of claims) if (c.supersedes) out.add(c.supersedes)
  return out
}

/** Who holds this package for this job: the earliest live or stale claim. */
export function shipHolderOf(claims: readonly ShipWorkClaim[], role: ShipStationRole, now: number): ShipWorkClaim | null {
  const dead = shipSupersededIds(claims)
  const live = claims.filter((c) => {
    if (c.role !== role) return false
    const s = shipClaimState(c, dead, now)
    return s === 'live' || s === 'stale'
  })
  if (live.length === 0) return null
  return live.reduce((best, c) => {
    const d = c.claimedAt.localeCompare(best.claimedAt)
    if (d !== 0) return d < 0 ? c : best
    return c.id < best.id ? c : best
  })
}

export function shipIsSendBack(claim: ShipWorkClaim): boolean {
  return !!claim.note && claim.note.startsWith(SHIP_SEND_BACK_PREFIX)
}

export function shipSentBackAt(claims: readonly ShipWorkClaim[]): string | null {
  const dead = shipSupersededIds(claims)
  const backs = claims
    .filter((c) => c.role === 'pack' && c.releasedAt && shipIsSendBack(c) && !dead.has(c.id))
    .map((c) => c.releasedAt as string)
    .sort()
  return backs.length > 0 ? backs[backs.length - 1]! : null
}

export function shipSendBackReason(claims: readonly ShipWorkClaim[]): string | null {
  const dead = shipSupersededIds(claims)
  const latest = claims
    .filter((c) => c.role === 'pack' && c.releasedAt && shipIsSendBack(c) && !dead.has(c.id))
    .sort((a, b) => (b.releasedAt ?? '').localeCompare(a.releasedAt ?? ''))[0]
  if (!latest) return null
  return latest.note?.slice(SHIP_SEND_BACK_PREFIX.length).trim() || 'no reason given'
}

/** When the picker handed this package over, unless a packer has sent it back since. */
export function shipHandedOverAt(claims: readonly ShipWorkClaim[]): string | null {
  const dead = shipSupersededIds(claims)
  const back = shipSentBackAt(claims)
  const handoffs = claims
    .filter((c) => c.role === 'pick' && c.finishedAt && !c.releasedAt && !dead.has(c.id))
    .map((c) => c.finishedAt as string)
    .filter((t) => !back || t > back)
    .sort()
  return handoffs.length > 0 ? handoffs[0]! : null
}

export function shipPackUnderway(claims: readonly ShipWorkClaim[]): boolean {
  const dead = shipSupersededIds(claims)
  return claims.some((c) => c.role === 'pack' && !c.finishedAt && !c.releasedAt && !dead.has(c.id))
}

export function shipNeedsRepick(claims: readonly ShipWorkClaim[]): boolean {
  const dead = shipSupersededIds(claims)
  const back = shipSentBackAt(claims)
  if (!back) return false
  return !claims.some((c) => c.role === 'pick' && c.finishedAt && !c.releasedAt && !dead.has(c.id) && c.finishedAt > back)
}

/** A station's session ends by itself after twelve hours. */
export function shipSessionExpired(startedAt: string, now: number): boolean {
  const t = Date.parse(startedAt)
  return Number.isFinite(t) && now - t > SHIP_STATION_SESSION_MAX_MS
}

/** A send-back reason is kept short and never blank. */
export function shipCleanSendBackReason(reason: string): string {
  return reason.trim().slice(0, 200) || 'no reason given'
}
