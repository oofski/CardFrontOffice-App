import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { addMember, createTestApp, ownerWithWorkspace, setAddOns, setPlan, uniqueSlug, type TestApp } from '../../../../tests/support/harness'
import { setPricingOutside } from '../../src/modules/pricing/outside'

/**
 * Pricing end to end: our cost (the next unit out), the eBay scan against a
 * stand-in for eBay, store prices sent from a browser or read by the server,
 * applying prices, website pricing, the daily tab, and that a person who may
 * not see costs never receives one. Every product, page and listing here is
 * invented, and nothing touches the network: `fetch` is replaced.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof ownerWithWorkspace>>
let base: string
let restore: (() => void) | null = null
const ids: Record<string, string> = {}

const CHROME = '2024 Invented Chrome Baseball Hobby Box'
const GALAXY = '2024 Invented Galaxy Baseball Hobby Box'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function page(o: unknown): string {
  return `<html><head><title>Store</title><script type="application/ld+json">${JSON.stringify(o)}</script></head><body>Add to cart</body></html>`
}

function listing(id: string, title: string, price: string, ship = '0.00') {
  return { itemId: id, title, price: { value: price, currency: 'USD' }, shippingOptions: [{ shippingCost: { value: ship, currency: 'USD' } }], itemWebUrl: `https://www.ebay.com/itm/${id}` }
}

/** A stand-in for eBay and the stores: answers from the fixtures below and records what was asked. */
function standIn(opts: { searches?: (q: string) => Response; pages?: Record<string, Response | (() => Response)> } = {}) {
  const asked: string[] = []
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    asked.push(url)
    if (url.endsWith('/identity/v1/oauth2/token')) {
      expect(init?.method).toBe('POST')
      expect(String((init?.headers as Record<string, string>).authorization)).toMatch(/^Basic /)
      return json({ access_token: 'stand-in-token', expires_in: 7200 })
    }
    if (url.includes('/buy/browse/v1/item_summary/search')) {
      const q = new URL(url).searchParams.get('q') ?? ''
      return opts.searches ? opts.searches(q) : json({ itemSummaries: [] })
    }
    const p = opts.pages?.[url]
    if (p) {
      const res = typeof p === 'function' ? p() : p
      Object.defineProperty(res, 'url', { value: url })
      return res
    }
    throw new Error(`no stand-in for ${url}`)
  }) as typeof fetch
  return { fake, asked }
}

async function runUntilIdle(client = A.client): Promise<void> {
  for (let i = 0; i < 30; i++) {
    const w = await client.post(`${base}/pricing/work`, {})
    expect(w.status).toBe(200)
    if (!w.body.scanning && !w.body.readingStores && !w.body.pricingWebsite) return
  }
  throw new Error('the runs never finished')
}

beforeAll(async () => {
  t = await createTestApp()
  A = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('pricing'))
  await setPlan(A.orgId, 'enterprise')
  await setAddOns(A.orgId, { pricing: true })
  base = `/api/o/${A.slug}`
  const make = async (name: string, avgCostCents: number, quantity: number | null) => {
    const r = await A.client.post(`${base}/inventory/products`, {
      name,
      sku: name.split(' ')[2]!.toUpperCase(),
      unitType: 'box',
      year: '2024',
      category: 'Baseball',
      avgCostCents,
      opening: quantity ? { quantity } : null
    })
    expect(r.status).toBe(200)
    return r.body.id as string
  }
  ids.chrome = await make(CHROME, 10_000, 2)
  ids.galaxy = await make(GALAXY, 600_000, 1)
  ids.quiet = await make('2024 Invented Quiet Baseball Hobby Box', 5_000, null)
})

afterEach(() => {
  restore?.()
  restore = null
})

afterAll(async () => {
  await t.close()
})

describe('the Prices tab', () => {
  it('lists what is on a shelf with our cost, and says eBay is not connected without keys', async () => {
    restore = setPricingOutside({ ebayKeys: () => null })
    const r = await A.client.get(`${base}/pricing`)
    expect(r.status).toBe(200)
    expect(r.body.connected.ebay).toBe(false)
    const names = r.body.rows.map((x: { name: string }) => x.name)
    expect(names).toEqual([CHROME, GALAXY])
    const chrome = r.body.rows.find((x: { name: string }) => x.name === CHROME)
    expect(chrome.costCents).toBe(10_000)
    expect(chrome.web.suggestion.rule).toBe('no_market')
    expect(chrome.web.suggestion.minCents).toBe(10_928)
    expect(chrome.ebay.suggestion.minCents).toBe(12_139)
    const scan = await A.client.post(`${base}/pricing/scan`, {})
    expect(scan.status).toBe(400)
    expect(scan.body.message).toMatch(/not connected yet/)
  })

  it('takes the next unit out as our cost: the oldest layer, the dearer shelf', async () => {
    const loc = await A.client.post(`${base}/inventory/locations`, { name: 'Back Room' })
    expect(loc.status).toBe(200)
    const rec = await A.client.post(`${base}/inventory/products/${ids.chrome}/receive`, { locationId: loc.body.id, quantity: 1, unitCostCents: 11_000 })
    expect(rec.status).toBe(200)
    const r = await A.client.get(`${base}/pricing`)
    expect(r.body.rows.find((x: { name: string }) => x.name === CHROME).costCents).toBe(11_000)
  })
})

describe('the eBay scan', () => {
  it('searches each product, keeps only true matches, and prices from the cheapest', async () => {
    const s = standIn({
      searches: (q) =>
        q.includes('chrome')
          ? json({
              itemSummaries: [
                listing('1', `${CHROME} Break Random Team`, '20.00'),
                listing('2', '2024 Invented Chrome Update Baseball Hobby Box', '90.00'),
                listing('3', `${CHROME} Factory Sealed`, '140.00', '10.00'),
                listing('4', `${CHROME} IN HAND`, '160.00')
              ]
            })
          : json({ itemSummaries: [listing('5', '2023 Invented Galaxy Baseball Hobby Box', '5.00')] })
    })
    restore = setPricingOutside({ fetch: s.fake, ebayKeys: () => ({ clientId: 'invented-id', clientSecret: 'invented-secret' }) })
    const start = await A.client.post(`${base}/pricing/scan`, {})
    expect(start.status).toBe(200)
    expect(start.body.run.products).toBe(0)
    const again = await A.client.post(`${base}/pricing/scan`, {})
    expect(again.status).toBe(409)
    await runUntilIdle()
    const searches = s.asked.filter((u) => u.includes('item_summary/search'))
    expect(searches).toHaveLength(2)
    const first = new URL(searches[0]!)
    expect(first.searchParams.get('category_ids')).toBe('261332')
    expect(first.searchParams.get('filter')).toMatch(/FIXED_PRICE/)
    expect(s.asked.filter((u) => u.endsWith('/oauth2/token'))).toHaveLength(1)

    const r = await A.client.get(`${base}/pricing`)
    expect(r.body.scan.running).toBeNull()
    expect(r.body.scan.last).toMatchObject({ products: 2, found: 1, failed: 0, error: null })
    const chrome = r.body.rows.find((x: { name: string }) => x.name === CHROME)
    expect(chrome.ebay.quote.priceCents).toBe(15_000)
    expect(chrome.ebay.current).toBe(true)
    expect(chrome.ebay.quote.detail.others).toHaveLength(1)
    expect(chrome.ebay.suggestion).toMatchObject({ rule: 'match', priceCents: 15_000, viable: true })
    const galaxy = r.body.rows.find((x: { name: string }) => x.name === GALAXY)
    expect(galaxy.ebay.quote).toBeNull()
    expect(galaxy.ebay.lookedAt).not.toBeNull()
  })

  it('stops in words when eBay says the day’s searches are used up', async () => {
    const s = standIn({ searches: () => json({ errors: [] }, 429) })
    restore = setPricingOutside({ fetch: s.fake, ebayKeys: () => ({ clientId: 'invented-id', clientSecret: 'invented-secret' }) })
    expect((await A.client.post(`${base}/pricing/scan`, {})).status).toBe(200)
    await runUntilIdle()
    const r = await A.client.get(`${base}/pricing`)
    expect(r.body.scan.last.error).toMatch(/daily number of searches/)
    // The price found before stands.
    expect(r.body.rows.find((x: { name: string }) => x.name === CHROME).ebay.quote.priceCents).toBe(15_000)
  })
})

describe('store prices', () => {
  const dacardworld = 'https://www.dacardworld.com/sports-cards/invented-chrome-hobby-box'
  const steelcity = 'https://www.steelcitycollectibles.com/i/invented-chrome-hobby-box'

  it('reads a page sent from the browser and suggests the product', async () => {
    const html = page({ '@type': 'Product', name: 'Invented Chrome Baseball Hobby Box 2024', offers: { price: '149.95', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } })
    const r = await A.client.post(`${base}/pricing/capture/read`, { url: `${dacardworld}#top`, html })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ source: 'dacardworld', url: dacardworld, priceCents: 14_995, availability: 'in_stock', matchedProductId: null })
    expect(r.body.suggestions[0].productId).toBe(ids.chrome)
    expect(r.body.suggestions[0].score).toBeGreaterThanOrEqual(r.body.suggestAt)
    const off = await A.client.post(`${base}/pricing/capture/read`, { url: 'https://shop.example.test/x', html })
    expect(off.status).toBe(400)
  })

  it('saves a price for a product, moving the page off another product', async () => {
    const wrong = await A.client.post(`${base}/pricing/capture`, { productId: ids.galaxy, url: dacardworld, priceCents: 14_995, how: 'browser' })
    expect(wrong.status).toBe(200)
    const right = await A.client.post(`${base}/pricing/capture`, { productId: ids.chrome, url: dacardworld, priceCents: 14_995, availability: 'in_stock', how: 'browser' })
    expect(right.status).toBe(200)
    const typed = await A.client.post(`${base}/pricing/capture`, { productId: ids.chrome, url: steelcity, priceCents: 14_500, availability: 'out_of_stock', how: 'typed' })
    expect(typed.status).toBe(200)
    const tooMuch = await A.client.post(`${base}/pricing/capture`, { productId: ids.chrome, url: steelcity, priceCents: 100_000_001 })
    expect(tooMuch.status).toBe(400)
    const r = await A.client.get(`${base}/pricing`)
    const chrome = r.body.rows.find((x: { name: string }) => x.name === CHROME)
    const galaxy = r.body.rows.find((x: { name: string }) => x.name === GALAXY)
    expect(galaxy.stores.find((c: { source: string }) => c.source === 'dacardworld').match).toBeNull()
    const dw = chrome.stores.find((c: { source: string }) => c.source === 'dacardworld')
    expect(dw.match.url).toBe(dacardworld)
    expect(dw.quote.priceCents).toBe(14_995)
    // Steel City is sold out, so Dave & Adams is the price we compete with: 1.5% under, rounded down to the dollar from $100.
    expect(chrome.web.suggestion).toMatchObject({ rule: 'under', priceCents: 14_700, viable: true, market: { source: 'dacardworld' } })
  })

  it('reads the stores from the server, and says so when a bot check answers', async () => {
    const s = standIn({
      pages: {
        [dacardworld]: () => new Response(page({ '@type': 'Product', name: 'X', offers: { price: '139.00', priceCurrency: 'USD' } }), { status: 200 }),
        [steelcity]: () => new Response('<html><head><title>Just a moment...</title></head></html>', { status: 403 })
      }
    })
    restore = setPricingOutside({ fetch: s.fake })
    const start = await A.client.post(`${base}/pricing/store-read`, {})
    expect(start.status).toBe(200)
    await runUntilIdle()
    const r = await A.client.get(`${base}/pricing`)
    expect(r.body.stores.last).toMatchObject({ pages: 2, pricesRead: 1, failed: 1 })
    expect(r.body.stores.last.error).toMatch(/bot check/)
    const chrome = r.body.rows.find((x: { name: string }) => x.name === CHROME)
    const dw = chrome.stores.find((c: { source: string }) => c.source === 'dacardworld')
    expect(dw.quote).toMatchObject({ priceCents: 13_900, how: 'reader', availability: 'in_stock' })
    expect(dw.quote.detail).toEqual({ stock: 'as last seen' })
  })

  it('tests one page by hand', async () => {
    const s = standIn({ pages: { [dacardworld]: () => new Response(page({ '@type': 'Product', name: 'X', offers: { price: '138.00', priceCurrency: 'USD' } })) } })
    restore = setPricingOutside({ fetch: s.fake })
    const r = await A.client.post(`${base}/pricing/store-test`, { url: dacardworld })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true, priceCents: 13_800, matched: { productId: ids.chrome } })
  })
})

describe('applying prices', () => {
  it('applies one product, all that make the margin, and takes an applied price off', async () => {
    const one = await A.client.post(`${base}/pricing/products/${ids.chrome}/apply`, { channel: 'ebay' })
    expect(one.status).toBe(200)
    expect(one.body.priceCents).toBe(15_000)
    const none = await A.client.post(`${base}/pricing/products/${ids.galaxy}/apply`, { channel: 'ebay' })
    expect(none.status).toBe(400)
    const all = await A.client.post(`${base}/pricing/apply`, { channel: 'web' })
    expect(all.status).toBe(200)
    expect(all.body.applied).toBe(1)
    expect(all.body.noPrice).toEqual([GALAXY])
    const again = await A.client.post(`${base}/pricing/apply`, { channel: 'web' })
    expect(again.body).toMatchObject({ applied: 0, unchanged: 1 })
    const applied = await A.client.get(`${base}/pricing/applied`)
    expect(applied.body.web).toHaveLength(1)
    expect(applied.body.ebay[0]).toMatchObject({ productId: ids.chrome, priceCents: 15_000 })
    expect((await A.client.delete(`${base}/pricing/products/${ids.chrome}/ebay-price`)).status).toBe(200)
    expect((await A.client.delete(`${base}/pricing/products/${ids.chrome}/ebay-price`)).status).toBe(404)
  })

  it('runs website pricing and records the run', async () => {
    const s = standIn({ pages: {} })
    restore = setPricingOutside({ fetch: s.fake })
    // The Dave & Adams page was read minutes ago (fresh for 12 hours), so the run reads no page;
    // a deeper undercut changes the price it puts on.
    const set = await A.client.patch(`${base}/pricing/settings`, { sources: { dacardworld: true, steelcity: false, burbank: false, ebay: true }, undercutBp: 300 })
    expect(set.status).toBe(200)
    const start = await A.client.post(`${base}/pricing/website-run`, {})
    expect(start.status).toBe(200)
    await runUntilIdle()
    const runs = await A.client.get(`${base}/pricing/website-runs`)
    const last = runs.body.runs[0]
    expect(last.outcome).toBe('done')
    expect(last.changed).toBe(1)
    expect(last.noPriceNames).toEqual([GALAXY])
  })

  it('checks settings in words and starts daily pricing from the moment it is turned on', async () => {
    const bad = await A.client.patch(`${base}/pricing/settings`, { marginBp: 20_000 })
    expect(bad.status).toBe(400)
    expect(bad.body.message).toMatch(/least we make/i)
    const on = await A.client.patch(`${base}/pricing/settings`, { dailyPricing: true, dailyPricingAt: '07:30' })
    expect(on.body.settings.dailyPricingFrom).not.toBeNull()
    const off = await A.client.patch(`${base}/pricing/settings`, { dailyPricing: false })
    expect(off.body.settings.dailyPricingFrom).toBeNull()
  })

  it('forgets a store page that is not this product', async () => {
    const r = await A.client.post(`${base}/pricing/products/${ids.chrome}/forget`, { source: 'steelcity' })
    expect(r.status).toBe(200)
    const again = await A.client.post(`${base}/pricing/products/${ids.chrome}/forget`, { source: 'steelcity' })
    expect(again.status).toBe(404)
  })
})

describe('who sees what', () => {
  it('gives a person without costs the market only, and refuses them applying', async () => {
    const sales = await addMember(t.app, A.client, A.slug, 'sales', 'Sam Sample')
    const r = await sales.client.get(`${base}/pricing`)
    expect(r.status).toBe(200)
    const chrome = r.body.rows.find((x: { name: string }) => x.name === CHROME)
    expect(chrome.costCents).toBeUndefined()
    expect(chrome.web.suggestion).toBeUndefined()
    expect(chrome.ebay.suggestion).toBeUndefined()
    expect(JSON.stringify(r.body)).not.toMatch(/"minCents"|"costCents"/)
    const daily = await sales.client.get(`${base}/pricing/daily`)
    expect(daily.status).toBe(200)
    expect(JSON.stringify(daily.body)).not.toMatch(/avgCostCents|"costCents"|spreadCents/)
    expect((await sales.client.post(`${base}/pricing/apply`, { channel: 'web' })).status).toBe(403)
    expect((await sales.client.patch(`${base}/pricing/settings`, { marginBp: 800 })).status).toBe(403)
  })

  it('shows the daily tab with high bids, pending stock and spread', async () => {
    const bid = await A.client.patch(`${base}/inventory/products/${ids.chrome}`, { highBidCents: 15_000 })
    expect(bid.status).toBe(200)
    const r = await A.client.get(`${base}/pricing/daily`)
    expect(r.status).toBe(200)
    const chrome = r.body.rows.find((x: { name: string }) => x.name === CHROME)
    expect(chrome).toMatchObject({ onHand: 3, highBidCents: 15_000, pending: 0 })
    expect(chrome.highBidAt).not.toBeNull()
    expect(typeof chrome.spreadCents).toBe('number')
    expect(r.body.buyers).toBeNull()
    expect(r.body.buyersNote).toMatch(/sales orders/)
  })

  it('refuses the module to a workspace without the add-on', async () => {
    const B = await ownerWithWorkspace(t.app, 'Sample Wholesale', uniqueSlug('pricing-off'))
    await setPlan(B.orgId, 'enterprise')
    const r = await B.client.get(`/api/o/${B.slug}/pricing`)
    expect(r.status).toBe(403)
  })
})
