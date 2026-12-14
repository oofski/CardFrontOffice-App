import { pricingLooksBlocked, pricingPageDataOnly, pricingReadProductPage, pricingSamePage, type PricingAvailability } from '@cfo/domain'
import { timedFetch } from './outside'

/**
 * THE STORE READER: one product page fetched by the server and read for its
 * price. The stores put bot checks in front of their pages, so a refusal is
 * expected and said in words; the bookmark ("Send to CFO") is the route that
 * always works, because the person's own browser has already been let in.
 */

export interface PageRead {
  ok: boolean
  blocked: boolean
  title: string | null
  priceCents: number | null
  availability: PricingAvailability
  upc: string
  error: string | null
}

const HEADERS = {
  accept: 'text/html,application/xhtml+xml',
  'accept-language': 'en-US,en;q=0.9',
  'user-agent': 'Mozilla/5.0 (compatible; CardFrontOffice price check)'
}

export async function readStorePage(url: string, storeName: string): Promise<PageRead> {
  const fail = (error: string, blocked = false): PageRead => ({ ok: false, blocked, title: null, priceCents: null, availability: 'unknown', upc: '', error })
  let res: Response
  try {
    res = await timedFetch(url, { headers: HEADERS, redirect: 'follow' })
  } catch {
    return fail(`${storeName} could not be reached.`)
  }
  let html = ''
  try {
    html = (await res.text()).slice(0, 3_000_000)
  } catch {
    return fail(`${storeName} sent a page that could not be read.`)
  }
  if (pricingLooksBlocked(html)) return fail(`${storeName} showed its bot check instead of the page. Use the bookmark from a browser instead.`, true)
  if (res.status === 404 || res.status === 410) return fail(`${storeName} says the page is gone (status ${res.status}).`)
  if (!res.ok) return fail(`${storeName} answered status ${res.status}.`, res.status === 403 || res.status === 429)
  if (!pricingSamePage(url, res.url || null)) return fail(`The link now goes to another page on ${storeName}; the product may be gone.`)
  const { data, title } = pricingPageDataOnly(html)
  const read = pricingReadProductPage(`<html><head><title>${title}</title>${data}</head></html>`)
  if (read.priceCents === null) return { ...fail(`No price on the page at ${storeName}.`), title: read.title }
  return { ok: true, blocked: false, title: read.title, priceCents: read.priceCents, availability: read.availability, upc: read.upc, error: null }
}
