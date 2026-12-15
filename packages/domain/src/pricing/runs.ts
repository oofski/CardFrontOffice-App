/** How a run of the website pricing is described once it is over (or is not). */

export type PricingRunOutcome = 'running' | 'done' | 'warning' | 'failed' | 'stopped'

/**
 * A run with no finish is running only while something is still working on
 * it; otherwise it stopped part way (the server restarted). A finished run
 * that put no prices on is a failure; one that did, with a note, a warning.
 */
export function pricingRunOutcome(r: { finishedAt: string | null; error: string | null; applied: boolean; runningNow: boolean }): PricingRunOutcome {
  if (!r.finishedAt) return r.runningNow ? 'running' : 'stopped'
  if (!r.applied) return 'failed'
  return r.error ? 'warning' : 'done'
}

export const PRICING_OUTCOME_LABEL: Record<PricingRunOutcome, string> = {
  running: 'Running',
  done: 'Finished',
  warning: 'Finished, with a note',
  failed: 'Failed',
  stopped: 'Stopped before it finished'
}

/** How many past website-pricing runs the screen lists. */
export const PRICING_RECENT_RUNS = 20

/** A store price older than this is shown struck through and no longer counts. */
export const PRICING_STORE_PRICE_DAYS = 14

/** Prices a daily-pricing run reads count as fresh this long: a second run the same day re-reads nothing. */
export const PRICING_FRESH_MS = 12 * 3_600_000

/** Quotes older than this are dropped; the latest per product and store is always kept. */
export const PRICING_KEEP_QUOTES_DAYS = 90

/** Store-read log rows older than this are dropped. */
export const PRICING_KEEP_READS_DAYS = 100

/** A run that has not moved for this long is closed as stopped. */
export const PRICING_STALE_RUN_MS = 10 * 60_000
