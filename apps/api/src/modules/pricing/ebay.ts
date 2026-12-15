import { pricingEbayCategory, pricingReadItemSummary, type PricingEbayListing, type PricingSettings } from '@cfo/domain'
import { cachedEbayToken, keepEbayToken, outside, resetEbayToken, timedFetch } from './outside'

/**
 * eBay's Browse API with an application token (client credentials): the
 * cheapest new, Buy It Now, US listings for a product. One token serves the
 * whole platform and is kept until two minutes before eBay says it expires.
 */

const SCOPE = 'https://api.ebay.com/oauth/api_scope'

export const EBAY_NOT_CONNECTED = 'Pricing lookups are not connected yet: the eBay keys have not been set up for this platform.'

export function ebayConnected(): boolean {
  return outside.ebayKeys() !== null
}

type TokenAnswer = { ok: true; token: string } | { ok: false; error: string }

async function appToken(): Promise<TokenAnswer> {
  const now = outside.now()
  const cached = cachedEbayToken(now)
  if (cached) return { ok: true, token: cached }
  const k = outside.ebayKeys()
  if (!k) return { ok: false, error: EBAY_NOT_CONNECTED }
  let res: Response
  try {
    res = await timedFetch(`${outside.ebayBase}/identity/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${k.clientId}:${k.clientSecret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json'
      },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: SCOPE }).toString()
    })
  } catch {
    return { ok: false, error: 'eBay could not be reached. The next scan tries again.' }
  }
  let body: Record<string, unknown> = {}
  try {
    body = (await res.json()) as Record<string, unknown>
  } catch {
    // An unreadable answer is judged on its status below.
  }
  if (res.status === 401 || res.status === 400 || body.error === 'invalid_client') {
    return { ok: false, error: 'eBay refused the platform keys. The platform admin checks EBAY_CLIENT_ID and EBAY_CLIENT_SECRET (the Production keyset).' }
  }
  const value = typeof body.access_token === 'string' ? body.access_token : ''
  if (!res.ok || !value) return { ok: false, error: `eBay did not give a token (status ${res.status}). The next scan tries again.` }
  const seconds = Number(body.expires_in) > 0 ? Number(body.expires_in) : 7200
  keepEbayToken(value, now + Math.max(60, seconds - 120) * 1000)
  return { ok: true, token: value }
}

export type EbaySearchAnswer = { ok: true; listings: PricingEbayListing[]; returned: number } | { ok: false; error: string; stop: boolean }

/**
 * One search. `stop` means the rest of the scan would fare no better (no
 * keys, eBay unreachable, the token refused, the day's searches used up);
 * otherwise only this product failed and the scan carries on.
 */
export async function searchEbay(query: string, unit: string | null, s: PricingSettings): Promise<EbaySearchAnswer> {
  const t = await appToken()
  if (!t.ok) return { ok: false, error: t.error, stop: true }
  const params = new URLSearchParams({
    q: query,
    sort: 'price',
    limit: '100',
    filter: 'buyingOptions:{FIXED_PRICE},conditionIds:{1000},itemLocationCountry:US,deliveryCountry:US,priceCurrency:USD'
  })
  const category = pricingEbayCategory(unit, s)
  if (category) params.set('category_ids', category)
  let res: Response
  try {
    res = await timedFetch(`${outside.ebayBase}/buy/browse/v1/item_summary/search?${params.toString()}`, {
      headers: { authorization: `Bearer ${t.token}`, accept: 'application/json', 'x-ebay-c-marketplace-id': 'EBAY_US' }
    })
  } catch {
    return { ok: false, error: 'eBay could not be reached. The next scan tries again.', stop: true }
  }
  if (res.status === 401) {
    resetEbayToken()
    return { ok: false, error: 'eBay refused the token. The next scan asks for a new one.', stop: true }
  }
  if (res.status === 429) return { ok: false, error: 'eBay says the daily number of searches is used up. The next scan carries on.', stop: true }
  if (!res.ok) return { ok: false, error: `eBay answered status ${res.status} for this product.`, stop: false }
  let body: Record<string, unknown> = {}
  try {
    body = (await res.json()) as Record<string, unknown>
  } catch {
    return { ok: false, error: 'eBay sent an answer that could not be read.', stop: false }
  }
  const items = Array.isArray(body.itemSummaries) ? body.itemSummaries : []
  return { ok: true, returned: items.length, listings: items.map(pricingReadItemSummary).filter((l): l is PricingEbayListing => l !== null) }
}
