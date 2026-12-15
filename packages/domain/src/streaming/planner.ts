/**
 * THE BREAK PLANNER: "if I break these tonight, what do I make?" Each past
 * break's net revenue (cents) at its box count is the history; tonight's
 * breaks are drawn from it 20,000 times, with a shared night-to-night swing,
 * against what the boxes cost. Ported from RM's Monte Carlo tab. The model
 * works in floating point because it is a forecast; every figure it shows is
 * rounded to whole cents and none is stored.
 */

export interface StreamBreakObservation {
  day: string
  boxes: number
  netCents: number
}

export interface StreamRevenuePool {
  basis: 'observed' | 'estimated'
  boxes: number
  centreCents: number
  residuals: number[]
  n: number
  nAtBoxes: number
  elasticity: number | null
}

export type StreamPoolRefusal = 'no-history' | 'too-thin' | 'one-box-count'

export interface StreamNightEffects {
  effects: number[]
  nights: number
}

export interface StreamPlannedBreak {
  productKey: string
  boxes: number
  /** What the boxes cost, in cents; null when unknown. */
  costCents: number | null
  extrasCents: number
  fixedCents: number
}

export interface StreamNightSummary {
  expectedCents: number
  perBreakCents: number
  pLoss: number
  p5Cents: number
  p25Cents: number
  medianCents: number
  p75Cents: number
  p95Cents: number
  capitalCents: number
  roi: number | null
  trials: number
}

export const STREAM_PLANNER_MIN_AT_BOX_COUNT = 5
export const STREAM_PLANNER_MIN_FOR_FIT = 8
const MIN_BOX_COUNTS_FOR_FIT = 2
const MAX_EXTRAPOLATION = 2
export const STREAM_PLANNER_TRIALS = 20_000

/** A small seeded generator so a plan reads the same twice. */
export function streamMakeRng(seed = 1): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function streamQuantile(sorted: ArrayLike<number>, q: number): number {
  if (sorted.length === 0) return 0
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]!
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo)
}

const mean = (xs: number[]): number => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0)

const usable = (o: StreamBreakObservation): boolean => Number.isFinite(o.netCents) && o.netCents > 0 && Number.isInteger(o.boxes) && o.boxes >= 1

/** How much each night ran above or below the usual for its box counts (log scale). */
export function streamNightEffects(obs: readonly StreamBreakObservation[]): StreamNightEffects {
  const rows = obs.filter(usable)
  if (!rows.length) return { effects: [], nights: 0 }
  const byBoxes = new Map<number, number[]>()
  for (const r of rows) byBoxes.set(r.boxes, [...(byBoxes.get(r.boxes) ?? []), Math.log(r.netCents)])
  const centre = new Map<number, number>()
  for (const [b, logs] of byBoxes) centre.set(b, mean(logs))
  const byNight = new Map<string, number[]>()
  for (const r of rows) byNight.set(r.day, [...(byNight.get(r.day) ?? []), Math.log(r.netCents) - (centre.get(r.boxes) ?? 0)])
  const effects = [...byNight.values()].map(mean)
  return { effects, nights: effects.length }
}

function fit(rows: StreamBreakObservation[]): { slope: number; intercept: number } | null {
  if (rows.length < STREAM_PLANNER_MIN_FOR_FIT) return null
  if (new Set(rows.map((r) => r.boxes)).size < MIN_BOX_COUNTS_FOR_FIT) return null
  const xs = rows.map((r) => Math.log(r.boxes))
  const ys = rows.map((r) => Math.log(r.netCents))
  const mx = mean(xs)
  const my = mean(ys)
  let num = 0
  let den = 0
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my)
    den += (xs[i]! - mx) ** 2
  }
  if (den < 1e-9) return null
  const slope = num / den
  return { slope, intercept: my - slope * mx }
}

/** The revenue a break of this size has drawn: from history at this size, or fitted across sizes. */
export function streamBuildPool(obs: readonly StreamBreakObservation[], boxes: number): StreamRevenuePool | { refused: StreamPoolRefusal } {
  if (!Number.isInteger(boxes) || boxes < 1) return { refused: 'no-history' }
  const rows = obs.filter(usable)
  if (!rows.length) return { refused: 'no-history' }
  const at = rows.filter((r) => r.boxes === boxes)
  if (at.length >= STREAM_PLANNER_MIN_AT_BOX_COUNT) {
    const logs = at.map((r) => Math.log(r.netCents))
    const c = mean(logs)
    return { basis: 'observed', boxes, centreCents: Math.exp(c), residuals: logs.map((l) => l - c), n: at.length, nAtBoxes: at.length, elasticity: null }
  }
  const f = fit(rows)
  if (!f) {
    const distinct = new Set(rows.map((r) => r.boxes))
    return { refused: rows.length >= STREAM_PLANNER_MIN_FOR_FIT && distinct.size < MIN_BOX_COUNTS_FOR_FIT ? 'one-box-count' : 'too-thin' }
  }
  const seen = rows.map((r) => r.boxes)
  if (boxes > Math.max(...seen) * MAX_EXTRAPOLATION || boxes * MAX_EXTRAPOLATION < Math.min(...seen)) return { refused: 'one-box-count' }
  return {
    basis: 'estimated',
    boxes,
    centreCents: Math.exp(f.intercept + f.slope * Math.log(boxes)),
    residuals: rows.map((r) => Math.log(r.netCents) - (f.intercept + f.slope * Math.log(r.boxes))),
    n: rows.length,
    nAtBoxes: at.length,
    elasticity: f.slope
  }
}

export function streamPlannedCost(b: StreamPlannedBreak): number | null {
  if (b.costCents === null || !Number.isFinite(b.costCents)) return null
  return b.costCents + b.extrasCents + b.fixedCents
}

/** Simulate the night; null when any break has no cost or no pool. */
export function streamSimulateNight(plan: readonly StreamPlannedBreak[], pools: ReadonlyMap<string, StreamRevenuePool>, nights: StreamNightEffects, opts: { trials?: number; rng?: () => number } = {}): Float64Array | null {
  if (!plan.length) return null
  const legs: Array<{ centre: number; residuals: number[]; cost: number }> = []
  for (const b of plan) {
    const pool = pools.get(b.productKey)
    const cost = streamPlannedCost(b)
    if (!pool || !pool.residuals.length || cost === null) return null
    legs.push({ centre: pool.centreCents, residuals: pool.residuals, cost })
  }
  const trials = opts.trials ?? STREAM_PLANNER_TRIALS
  const rng = opts.rng ?? streamMakeRng(1)
  const out = new Float64Array(trials)
  const fx = nights.effects
  for (let t = 0; t < trials; t++) {
    const night = fx.length ? fx[(rng() * fx.length) | 0]! : 0
    let total = 0
    for (const leg of legs) total += leg.centre * Math.exp(night + leg.residuals[(rng() * leg.residuals.length) | 0]!) - leg.cost
    out[t] = total
  }
  return out
}

export function streamSummarizeNight(trials: Float64Array, plan: readonly StreamPlannedBreak[]): StreamNightSummary | null {
  if (!trials.length) return null
  const v = Array.from(trials).sort((a, b) => a - b)
  let sum = 0
  let losses = 0
  for (const x of v) {
    sum += x
    if (x < 0) losses += 1
  }
  const expected = sum / v.length
  const capital = plan.reduce((s, b) => s + (streamPlannedCost(b) ?? 0), 0)
  const r = Math.round
  return {
    expectedCents: r(expected),
    perBreakCents: plan.length ? r(expected / plan.length) : 0,
    pLoss: losses / v.length,
    p5Cents: r(streamQuantile(v, 0.05)),
    p25Cents: r(streamQuantile(v, 0.25)),
    medianCents: r(streamQuantile(v, 0.5)),
    p75Cents: r(streamQuantile(v, 0.75)),
    p95Cents: r(streamQuantile(v, 0.95)),
    capitalCents: capital,
    roi: capital > 0 ? expected / capital : null,
    trials: v.length
  }
}

export function streamRefusalText(reason: StreamPoolRefusal, boxes: number): string {
  const word = `box${boxes === 1 ? '' : 'es'}`
  if (reason === 'no-history') return 'No breaks of this on file yet.'
  if (reason === 'too-thin') return `Too few breaks on file to say anything about ${boxes} ${word}.`
  return `Never broken at anything close to ${boxes} ${word}.`
}

export function streamBasisText(pool: StreamRevenuePool): string {
  if (pool.basis === 'observed') return `From ${pool.nAtBoxes} break${pool.nAtBoxes === 1 ? '' : 's'} at this size.`
  return `Estimated from ${pool.n} breaks at other sizes (revenue moves ${(pool.elasticity ?? 0).toFixed(2)}x with box count).`
}

export function streamPlanVerdict(s: StreamNightSummary): { label: string; tone: 'good' | 'thin' | 'bad' } {
  if (s.pLoss <= 0.12) return { label: 'Run it', tone: 'good' }
  if (s.pLoss <= 0.35) return { label: 'Thin', tone: 'thin' }
  return { label: 'Don’t', tone: 'bad' }
}

/** Breaking against selling the same boxes wholesale. */
export function streamBreakVsWholesale(expectedCents: number | null, wholesalePerBoxCents: number | null, boxes: number): { advantageCents: number; favours: 'break' | 'wholesale' } | null {
  if (expectedCents === null || wholesalePerBoxCents === null || !(boxes >= 1)) return null
  const advantage = Math.round(expectedCents - wholesalePerBoxCents * boxes)
  return { advantageCents: advantage, favours: advantage >= 0 ? 'break' : 'wholesale' }
}

export const STREAM_PLANNER_NOTICE =
  'Breaks in a night move together, and that is modelled. What is not: boxes shown as available may already be promised on an order that has not been saved yet.'

// ---------------------------------------------------------------------------
// Which product a past break was: entered on the show, or read off its title
// ---------------------------------------------------------------------------

export interface StreamCatalogEntry {
  id: string
  name: string
}

const NOISE = new Set(['HOBBY', 'BOX', 'BOXES', 'CASE', 'CASES', 'BREAK', 'BREAKS', 'RANDOM', 'TEAMS', 'TEAM', 'THE', 'AND', 'NEW', 'RELEASE', 'HALF', 'FULL', 'PYT', 'PICK', 'YOUR'])
const norm = (s: string): string => (s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
const titleHead = (m: string): string => {
  const hit = /\bBreak\s*#?\s*=?\s*\d+|\[\s*Break/i.exec(m || '')
  return hit ? (m || '').slice(0, hit.index) : m || ''
}
const tokens = (name: string): string[] => norm(name).split(' ').filter((w) => w && !NOISE.has(w) && !/^\d+$/.test(w))

export type StreamBreakIdentity = { productId: string; source: 'entered' | 'title' } | { productId: null; reason: 'combined' | 'ambiguous' | 'unmatched' }

/** At least two distinctive words of a catalog name must appear in the listing title. */
export function streamIdentifyBreak(enteredProductId: string | null, message: string, catalog: readonly StreamCatalogEntry[], tie?: (ids: string[]) => string | null): StreamBreakIdentity {
  if (enteredProductId) return { productId: enteredProductId, source: 'entered' }
  if (/\b(?:AND|PLUS)\s+\d{1,2}\s*X\b/.test(norm(titleHead(message).replace(/\+/g, ' PLUS ')))) return { productId: null, reason: 'combined' }
  const head = ` ${norm(titleHead(message))} `
  if (!head.trim()) return { productId: null, reason: 'unmatched' }
  const scored: Array<{ id: string; matched: number; share: number; words: string }> = []
  for (const p of catalog) {
    const t = tokens(p.name)
    if (!t.length) continue
    const hit = t.filter((w) => head.includes(` ${w} `))
    if (hit.length < 2) continue
    scored.push({ id: p.id, matched: hit.length, share: hit.length / t.length, words: [...t].sort().join(' ') })
  }
  if (!scored.length) return { productId: null, reason: 'unmatched' }
  scored.sort((a, b) => b.matched - a.matched || b.share - a.share)
  const top = scored[0]!
  const tied = scored.filter((s) => s.matched === top.matched && s.share === top.share)
  if (tied.length === 1) return { productId: top.id, source: 'title' }
  if (!tied.every((s) => s.words === top.words)) return { productId: null, reason: 'ambiguous' }
  const picked = tie ? tie(tied.map((s) => s.id)) : null
  return picked ? { productId: picked, source: 'title' } : { productId: null, reason: 'ambiguous' }
}
