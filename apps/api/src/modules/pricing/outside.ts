/**
 * THE OUTSIDE WORLD, in one place so tests can stand in for it: eBay and the
 * three store sites are only ever reached through `outside.fetch`, from the
 * API, never from the browser. Tests swap it for a function that answers from
 * hand-written fixtures and never touches the network.
 */

export interface PricingOutside {
  fetch: typeof fetch
  /** eBay's application keys: a platform-wide setting from the environment, never stored in code or the database. */
  ebayKeys: () => { clientId: string; clientSecret: string } | null
  ebayBase: string
  now: () => number
}

function keysFromEnv(): { clientId: string; clientSecret: string } | null {
  const clientId = (process.env.EBAY_CLIENT_ID ?? '').trim()
  const clientSecret = (process.env.EBAY_CLIENT_SECRET ?? '').trim()
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

const DEFAULTS: PricingOutside = {
  fetch: (...args) => fetch(...args),
  ebayKeys: keysFromEnv,
  ebayBase: 'https://api.ebay.com',
  now: () => Date.now()
}

export const outside: PricingOutside = { ...DEFAULTS }

/** Tests only: stand in for some of the outside world. Returns a function that puts it back. */
export function setPricingOutside(over: Partial<PricingOutside>): () => void {
  Object.assign(outside, over)
  resetEbayToken()
  return () => {
    Object.assign(outside, DEFAULTS)
    resetEbayToken()
  }
}

let token: { value: string; until: number } | null = null

export function cachedEbayToken(nowMs: number): string | null {
  return token && token.until > nowMs ? token.value : null
}

export function keepEbayToken(value: string, until: number): void {
  token = { value, until }
}

export function resetEbayToken(): void {
  token = null
}

/** A request that gives up after `ms`: a hung store never holds a run. */
export async function timedFetch(url: string, init: RequestInit, ms = 20_000): Promise<Response> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    return await outside.fetch(url, { ...init, signal: ctl.signal })
  } finally {
    clearTimeout(timer)
  }
}
