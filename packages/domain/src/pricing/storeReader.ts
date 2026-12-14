/**
 * Reading a store's product page from the server: the checks around the fetch.
 * The parser itself is `pricingReadProductPage` in agent.ts.
 */

/**
 * Only what the price reader looks at: the structured-data blocks and the
 * price, availability and title meta tags. A whole store page is hundreds of
 * kilobytes of markup that says nothing about the price.
 */
export function pricingPageDataOnly(html: string): { data: string; title: string } {
  let data = ''
  const scripts = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  let m: RegExpExecArray | null
  while ((m = scripts.exec(html))) data += `<script type="application/ld+json">${m[1]}</script>`
  const metas = /<meta\b[^>]*>/gi
  while ((m = metas.exec(html))) {
    const tag = m[0]
    const key = /\b(?:property|name|itemprop)\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? ''
    if (/price|availability|og:title/i.test(key)) data += tag
  }
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim()
  return { data: data.slice(0, 100_000), title: title.slice(0, 300) }
}

/**
 * Did the store hand back the page we asked for? A product taken down often
 * redirects to the home page or a category, and that page's price belongs to
 * something else. Host (www or not) and path must agree; the query may differ.
 */
export function pricingSamePage(asked: string, landed: string | null): boolean {
  if (!landed) return true
  const key = (u: string): string | null => {
    try {
      const x = new URL(u)
      return `${x.hostname.toLowerCase().replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}`
    } catch {
      return null
    }
  }
  const a = key(asked)
  const b = key(landed)
  return a !== null && a === b
}

/** A bot check instead of the page: said in words, never read as "no price". */
export function pricingLooksBlocked(html: string): boolean {
  const head = html.slice(0, 30_000)
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? ''
  if (/just a moment|attention required|verify you are human|access denied|are you a robot|security check/i.test(title)) return true
  return /challenge-platform|cf-chl-|cf_chl_|captcha-delivery|px-captcha/i.test(head)
}
