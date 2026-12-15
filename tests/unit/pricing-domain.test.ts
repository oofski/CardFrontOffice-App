import { describe, expect, it } from 'vitest'
import {
  PRICING_DEFAULT_SETTINGS as S,
  PRICING_SUGGEST_AT,
  pricingBuildBuyers,
  pricingBuyersFor,
  pricingBuyersFrom,
  pricingCatalogVocabulary,
  pricingCheckSettings,
  pricingCleanSettings,
  pricingCleanStoreUrl,
  pricingDailyDue,
  pricingEbayFeeCents,
  pricingEbayListingMatches,
  pricingEbayNetCents,
  pricingEbayQuery,
  pricingLooksBlocked,
  pricingMatchScore,
  pricingMinEbayCents,
  pricingMinWebCents,
  pricingPageDataOnly,
  pricingParsePercent,
  pricingParseTitle,
  pricingPercentText,
  pricingPlanBidClear,
  pricingReadItemSummary,
  pricingReadProductPage,
  pricingRunOutcome,
  pricingSamePage,
  pricingScanDue,
  pricingStoreSourceOf,
  pricingSuggestEbayPrice,
  pricingSuggestWebPrice,
  pricingTargetNetCents,
  pricingUndercutCents,
  pricingWebFeeCents,
  pricingWebNetCents,
  type PricingBuyerLine,
  type PricingQuoteInput
} from '../../packages/domain/src/pricing'

const jsonLd = (o: unknown): string => `<html><head><script type="application/ld+json">${JSON.stringify(o)}</script></head><body>x</body></html>`

describe('pricing: fees and the minimum', () => {
  it('has the defaults: 6% on cost, 3% card fee, 1.5% under, eBay 12.35% to $2,500 then 2.35% plus 40c', () => {
    expect([S.marginBp, S.webFeeBp, S.undercutBp]).toEqual([600, 300, 150])
    expect([S.ebayFeeBp, S.ebayTierTopCents, S.ebayFeeOverBp, S.ebayOrderFeeCents]).toEqual([1235, 250_000, 235, 40])
    expect(S.runTimes).toEqual(['07:00', '14:00'])
  })

  it('works the fees out in whole cents', () => {
    expect(pricingEbayFeeCents(10_000, S)).toBe(1235 + 40)
    expect(pricingEbayFeeCents(300_000, S)).toBe(Math.round(250_000 * 0.1235 + 50_000 * 0.0235) + 40)
    expect(pricingWebFeeCents(10_000, S)).toBe(300)
    expect(pricingTargetNetCents(10_000, S)).toBe(10_600)
  })

  it('finds the least price that keeps the margin, to the cent', () => {
    for (const cost of [1999, 10_000, 240_000, 300_000, 650_000]) {
      const target = pricingTargetNetCents(cost, S)
      const me = pricingMinEbayCents(cost, S)
      const mw = pricingMinWebCents(cost, S)
      expect(pricingEbayNetCents(me, S)).toBeGreaterThanOrEqual(target)
      expect(pricingEbayNetCents(me - 1, S)).toBeLessThan(target)
      expect(pricingWebNetCents(mw, S)).toBeGreaterThanOrEqual(target)
      expect(pricingWebNetCents(mw - 1, S)).toBeLessThan(target)
    }
    // A $100 box: at least $121.39 on eBay, $109.28 on the website.
    expect(pricingMinEbayCents(10_000, S)).toBe(12_139)
    expect(pricingMinWebCents(10_000, S)).toBe(10_928)
  })

  it('counts shipping the buyer pays and our own postage', () => {
    const paid = { ...S, ebayBuyerShipCents: 1000 }
    const mp = pricingMinEbayCents(10_000, paid)
    expect(mp).toBe(12_139 - 1000)
    expect(pricingEbayNetCents(mp, paid)).toBeGreaterThanOrEqual(10_600)
    expect(pricingEbayNetCents(mp - 1, paid)).toBeLessThan(10_600)
    const post = { ...S, ebayShipCostCents: 1200 }
    expect(pricingEbayNetCents(12_139, post)).toBe(10_600 - 1200)
    expect(pricingMinEbayCents(10_000, post)).toBeGreaterThan(12_139)
  })
})

describe('pricing: suggestions', () => {
  const q = (a: number, b: number, c: number): PricingQuoteInput[] => [
    { source: 'dacardworld', priceCents: a, availability: 'in_stock' },
    { source: 'steelcity', priceCents: b, availability: 'in_stock' },
    { source: 'burbank', priceCents: c, availability: 'in_stock' }
  ]

  it('goes 1.5% under the cheapest store, rounded down to the dollar from $100', () => {
    const s = pricingSuggestWebPrice(600_000, q(710_000, 700_000, 690_000), S)
    expect(s).toMatchObject({ rule: 'under', priceCents: 679_600, viable: true, market: { source: 'burbank' } })
    expect(pricingUndercutCents(9999, S)).toBe(9849)
    expect(pricingUndercutCents(10_000, S)).toBe(9800)
  })

  it('matches the cheapest when under would miss the margin, and says when even that does', () => {
    expect(pricingSuggestWebPrice(625_000, q(710_000, 700_000, 690_000), S)).toMatchObject({ rule: 'match', priceCents: 690_000 })
    const below = pricingSuggestWebPrice(660_000, q(710_000, 700_000, 690_000), S)
    expect(below).toMatchObject({ rule: 'below_min', viable: false, priceCents: pricingMinWebCents(660_000, S) })
  })

  it('skips a sold-out store, counts a pre-order, and says when there is nothing', () => {
    const soldOut = pricingSuggestWebPrice(600_000, [{ source: 'burbank', priceCents: 500_000, availability: 'out_of_stock' }, ...q(710_000, 700_000, 690_000).slice(0, 2)], S)
    expect(soldOut.market?.source).toBe('steelcity')
    expect(pricingSuggestWebPrice(600_000, [{ source: 'burbank', priceCents: 680_000, availability: 'preorder' }], S).market?.source).toBe('burbank')
    expect(pricingSuggestWebPrice(600_000, [], S).rule).toBe('no_market')
    expect(pricingSuggestWebPrice(null, q(1, 2, 3), S).rule).toBe('no_cost')
  })

  it('prices eBay at the cheapest listing when it keeps the margin', () => {
    const e = pricingSuggestEbayPrice(10_000, [{ itemId: 'a', title: 't', totalCents: 15_000, url: '' }, { itemId: 'b', title: 't', totalCents: 14_000, url: '' }], S)
    expect(e).toMatchObject({ rule: 'match', priceCents: 14_000, viable: true })
    const low = pricingSuggestEbayPrice(10_000, [{ itemId: 'a', title: 't', totalCents: 11_000, url: '' }], S)
    expect(low).toMatchObject({ rule: 'below_min', viable: false, priceCents: 12_139 })
    const paid = pricingSuggestEbayPrice(10_000, [{ itemId: 'a', title: 't', totalCents: 15_000, url: '' }], { ...S, ebayBuyerShipCents: 1000 })
    expect(paid).toMatchObject({ priceCents: 14_000, viable: true })
  })
})

describe('pricing: settings', () => {
  it('reads percentages as basis points and writes them back', () => {
    expect(pricingParsePercent('12.35')).toBe(1235)
    expect(pricingParsePercent('6%')).toBe(600)
    expect(pricingParsePercent('1.5')).toBe(150)
    expect(pricingParsePercent('.5')).toBe(50)
    expect(pricingParsePercent('six')).toBeNull()
    expect(pricingParsePercent('1.234')).toBeNull()
    expect(pricingPercentText(1235)).toBe('12.35')
    expect(pricingPercentText(150)).toBe('1.5')
    expect(pricingPercentText(600)).toBe('6')
  })

  it('refuses a change in words and cleans what is stored', () => {
    expect(pricingCheckSettings({ marginBp: 800, runTimes: '07:30, 15:00' }).ok).toBe(true)
    const bad = pricingCheckSettings({ marginBp: 20_000 })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error).toMatch(/least we make/i)
    expect(pricingCheckSettings({ marginBp: 6.5 }).ok).toBe(false)
    expect(pricingCheckSettings({ runTimes: '7am' }).ok).toBe(false)
    expect(pricingCheckSettings({ sources: { amazon: true } }).ok).toBe(false)
    expect(pricingCleanSettings({ marginBp: 500_000 }).marginBp).toBe(600)
    expect(pricingCleanSettings({ runTimes: ['14:00', '07:00', '14:00'] }).runTimes).toEqual(['07:00', '14:00'])
    expect(pricingCleanSettings({ ebayBoxCategory: 'abc' }).ebayBoxCategory).toBe('261332')
  })

  it('knows when a timed scan is due, on the workspace clock', () => {
    const zone = 'America/Chicago'
    // 27 Nov is CST (UTC-6): 07:00 there is 13:00Z, 14:00 is 20:00Z.
    const at = (iso: string): number => Date.parse(iso)
    expect(pricingScanDue(null, at('2026-11-27T12:59:00Z'), S, zone)).toBe(false)
    expect(pricingScanDue(null, at('2026-11-27T13:01:00Z'), S, zone)).toBe(true)
    expect(pricingScanDue('2026-11-27T13:01:30Z', at('2026-11-27T19:00:00Z'), S, zone)).toBe(false)
    expect(pricingScanDue('2026-11-27T13:01:30Z', at('2026-11-27T20:00:30Z'), S, zone)).toBe(true)
    expect(pricingScanDue('2026-11-26T20:01:00Z', at('2026-11-27T22:00:00Z'), S, zone)).toBe(true)
    expect(pricingScanDue(null, at('2026-11-27T20:00:30Z'), { ...S, auto: false }, zone)).toBe(false)
    // The same instant in another zone is another answer.
    expect(pricingScanDue(null, at('2026-11-27T12:59:00Z'), S, 'Europe/London')).toBe(true)
  })

  it('runs daily pricing only after it was turned on', () => {
    const zone = 'America/Chicago'
    const s = { dailyPricing: true, dailyPricingAt: '07:30', dailyPricingFrom: '2026-11-27T14:00:00Z' }
    expect(pricingDailyDue(null, Date.parse('2026-11-27T15:00:00Z'), s, zone)).toBe(false)
    expect(pricingDailyDue(null, Date.parse('2026-11-28T13:31:00Z'), s, zone)).toBe(true)
    expect(pricingDailyDue(null, Date.parse('2026-11-28T13:31:00Z'), { ...s, dailyPricing: false }, zone)).toBe(false)
  })
})

describe('pricing: reading titles and matching', () => {
  const ours = pricingParseTitle('2024 Invented Chrome Baseball Hobby Box', { year: '2024', category: 'Baseball', unit: 'box' })
  const v = (t: string) => pricingMatchScore(ours, pricingParseTitle(t))

  it('reads our product', () => {
    expect(ours).toMatchObject({ year: '2024', sport: 'baseball', unit: 'box', words: ['chrome', 'invented'] })
  })

  it('scores the same product 100 and refuses another', () => {
    expect(v('2024 Invented Chrome Baseball Hobby Box - 24 Packs').score).toBe(100)
    expect(v('2024 Invented Chrome MLB Hobby Box').score).toBe(100)
    for (const t of [
      '2024 Invented Chrome Baseball Jumbo Box',
      '2024 Invented Chrome Baseball Hobby 12-Box Case',
      '2024 Invented Chrome Baseball Hobby Pack',
      '2023 Invented Chrome Baseball Hobby Box',
      '2024 Invented Chrome Football Hobby Box'
    ]) {
      expect(v(t).refused).not.toBeNull()
    }
    expect(v('2024 Invented Chrome Update Baseball Hobby Box').score).toBeLessThan(PRICING_SUGGEST_AT)
    const s1 = pricingParseTitle('2025 Invented Series 1 Baseball Hobby Box')
    expect(pricingMatchScore(s1, pricingParseTitle('2025 Invented Series 2 Baseball Hobby Box')).score).toBeLessThan(PRICING_SUGGEST_AT)
  })

  it('reads seasons and makers that own other lines', () => {
    const season = pricingParseTitle('2024-25 Invented Prizm Basketball Hobby Box', { year: '2024', category: 'Basketball', unit: 'box' })
    expect(season.year).toBe('2024-25')
    expect(pricingMatchScore(season, pricingParseTitle('2024/25 Invented Prizm NBA Hobby Box')).score).toBe(100)
    expect(pricingMatchScore(pricingParseTitle('2024 Donruss Optic Football Hobby Box'), pricingParseTitle('2024 Panini Donruss Optic Football Hobby Box')).refused).toBeNull()
    expect(pricingMatchScore(pricingParseTitle('2024 Topps Chrome Baseball Hobby Box'), pricingParseTitle('2024 Panini Chrome Baseball Hobby Box')).refused).not.toBeNull()
  })

  it('tells a box that mentions a case from a case', () => {
    expect(pricingParseTitle('2024 Invented Chrome Baseball Hobby Box Case Fresh').unit).toBe('box')
    expect(pricingParseTitle('2024 Invented Chrome Baseball Hobby Box Sealed From A Case').unit).toBe('box')
    expect(pricingParseTitle('2024 Invented Chrome Baseball Hobby Case Fresh').unit).not.toBe('case')
    expect(pricingParseTitle('2024 Invented Chrome Baseball Hobby 12-Box Case').unit).toBe('case')
    expect(pricingParseTitle('2024 Invented Chrome Hobby Case (12 Boxes)').unit).toBe('case')
    const caseKey = pricingParseTitle('2024 Invented Chrome Baseball Hobby 12-Box Case', { year: '2024', category: 'Baseball', unit: 'case' })
    expect(pricingEbayListingMatches(caseKey, '2024 Invented Chrome Baseball Hobby Box Case Fresh').refused).not.toBeNull()
    expect(pricingEbayListingMatches(caseKey, '2024 Invented Chrome Baseball Hobby Half Case (6 Boxes)').refused).not.toBeNull()
    expect(pricingEbayListingMatches(ours, '2024 Invented Chrome Baseball Hobby Box Case Fresh').refused).toBeNull()
  })

  it('applies eBay strict test', () => {
    const strict = (t: string) => pricingEbayListingMatches(ours, t)
    expect(strict('2024 Invented Chrome Baseball Hobby Box Factory Sealed IN HAND').refused).toBeNull()
    expect(strict('2024 Invented Chrome Baseball Hobby Box Break Random Team').refused).toMatch(/break/)
    expect(strict('1 pack from 2024 Invented Chrome Baseball Hobby Box').refused).not.toBeNull()
    expect(strict('2024 Invented Chrome Baseball Hobby Box OPENED').refused).not.toBeNull()
    expect(strict('2024 Invented Chrome Update Baseball Hobby Box').refused).toMatch(/update/)
    expect(strict('Invented Chrome Baseball Hobby Box').refused).not.toBeNull()
    expect(strict('2024 Invented Baseball Hobby Box').refused).toMatch(/does not say/)
    expect(strict('2024 Invented Chrome Logofractor Edition Baseball Hobby Box').refused).not.toBeNull()
    const pack = pricingParseTitle('2024 Invented Chrome Baseball Hobby Pack', { year: '2024', category: 'Baseball', unit: 'pack' })
    expect(pricingEbayListingMatches(pack, '2024 Invented Chrome Baseball Hobby 1 Pack').refused).toBeNull()
    const vocab = pricingCatalogVocabulary([ours, pricingParseTitle('2024 Invented Galaxy Baseball Hobby Box')])
    expect(pricingEbayListingMatches(ours, '2024 Invented Chrome Galaxy Baseball Hobby Box', vocab).refused).not.toBeNull()
    expect(pricingEbayListingMatches(ours, '2024 Invented Chrome Baseball Hobby Box Sample Player', vocab).refused).toBeNull()
  })

  it('asks eBay for the product in its own words', () => {
    const key = pricingParseTitle('2024 Invented Chrome Baseball Hobby Box (24 packs)', { year: '2024', unit: 'box' })
    expect(pricingEbayQuery({ name: '2024 Invented Chrome Baseball Hobby Box (24 packs)', unitType: 'box', key })).toBe('2024 invented chrome baseball box')
  })
})

describe('pricing: reading pages and listings', () => {
  it('reads schema.org product data', () => {
    const r = pricingReadProductPage(
      jsonLd({ '@context': 'https://schema.org', '@type': 'Product', name: 'Invented Chrome Hobby Box', gtin12: '012345678905', offers: { '@type': 'Offer', price: '6900.00', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } })
    )
    expect(r).toEqual({ title: 'Invented Chrome Hobby Box', priceCents: 690_000, availability: 'in_stock', upc: '012345678905' })
    const g = pricingReadProductPage(jsonLd({ '@graph': [{ '@type': 'WebPage' }, { '@type': ['Product'], name: 'X', offers: [{ price: 120, priceCurrency: 'USD', availability: 'http://schema.org/PreOrder' }] }] }))
    expect(g).toMatchObject({ priceCents: 12_000, availability: 'preorder' })
    const agg = pricingReadProductPage(jsonLd({ '@type': 'Product', name: 'Y', offers: { '@type': 'AggregateOffer', lowPrice: '99.95', priceCurrency: 'USD', availability: 'OutOfStock' } }))
    expect(agg).toMatchObject({ priceCents: 9995, availability: 'out_of_stock' })
    expect(pricingReadProductPage(jsonLd({ '@type': 'Product', name: 'Z', offers: { price: '100', priceCurrency: 'CAD' } })).priceCents).toBeNull()
    expect(pricingReadProductPage('<script type="application/ld+json">{"@type": "Product", price: </script>').priceCents).toBeNull()
  })

  it('falls back to the product meta tags', () => {
    const meta = pricingReadProductPage(
      '<html><head><meta property="og:title" content="Invented Meta Box"><meta property="product:price:amount" content="1,234.50"><meta property="product:availability" content="instock"></head></html>'
    )
    expect(meta).toMatchObject({ priceCents: 123_450, availability: 'in_stock', title: 'Invented Meta Box' })
  })

  it('checks a pasted store link', () => {
    expect(pricingCleanStoreUrl('steelcity', 'https://www.steelcitycollectibles.com/i/invented-box#reviews')).toEqual({ ok: true, url: 'https://www.steelcitycollectibles.com/i/invented-box' })
    expect(pricingCleanStoreUrl('steelcity', 'https://www.dacardworld.com/x').ok).toBe(false)
    expect(pricingCleanStoreUrl('burbank', 'http://www.burbanksportscards.com/x').ok).toBe(false)
    expect(pricingStoreSourceOf('https://dacardworld.com/x')).toBe('dacardworld')
    expect(pricingStoreSourceOf('https://shop.example.test/x')).toBeNull()
  })

  it('reads an eBay search result with its cheapest shipping', () => {
    const l = pricingReadItemSummary({
      itemId: 'v1|1|0',
      title: '2024 Invented Chrome Baseball Hobby Box',
      price: { value: '199.99', currency: 'USD' },
      shippingOptions: [{ shippingCost: { value: '12.50', currency: 'USD' } }, { shippingCost: { value: '0.00', currency: 'USD' } }],
      itemWebUrl: 'https://www.ebay.com/itm/1'
    })
    expect(l).toEqual({ itemId: 'v1|1|0', title: '2024 Invented Chrome Baseball Hobby Box', totalCents: 19_999, url: 'https://www.ebay.com/itm/1' })
    expect(pricingReadItemSummary({ title: 'x', price: { value: '10', currency: 'GBP' } })).toBeNull()
    expect(pricingReadItemSummary({ title: 'x', price: { value: '10.00', currency: 'USD' }, shippingOptions: [{ shippingCost: { value: '5.25' } }] })?.totalCents).toBe(1525)
  })

  it('keeps only the price data of a page and spots a bot check', () => {
    const page = `<html><head><title> Invented Box </title><meta property="og:title" content="A"><meta name="viewport" content="b"><script type="application/ld+json">{"a":1}</script></head><body>${'x'.repeat(5000)}</body></html>`
    const d = pricingPageDataOnly(page)
    expect(d.title).toBe('Invented Box')
    expect(d.data).toContain('og:title')
    expect(d.data).not.toContain('viewport')
    expect(d.data).toContain('{"a":1}')
    expect(pricingLooksBlocked('<html><head><title>Just a moment...</title></head></html>')).toBe(true)
    expect(pricingLooksBlocked('<html><script src="/cdn-cgi/challenge-platform/x.js"></script></html>')).toBe(true)
    expect(pricingLooksBlocked(page)).toBe(false)
    expect(pricingSamePage('https://www.dacardworld.com/a/b/', 'https://dacardworld.com/a/b?x=1')).toBe(true)
    expect(pricingSamePage('https://www.dacardworld.com/a/b', 'https://www.dacardworld.com/')).toBe(false)
  })
})

describe('pricing: runs, buyers and clearing', () => {
  it('says how a run went', () => {
    expect(pricingRunOutcome({ finishedAt: null, error: null, applied: false, runningNow: true })).toBe('running')
    expect(pricingRunOutcome({ finishedAt: null, error: null, applied: false, runningNow: false })).toBe('stopped')
    expect(pricingRunOutcome({ finishedAt: 'x', error: 'boom', applied: false, runningNow: false })).toBe('failed')
    expect(pricingRunOutcome({ finishedAt: 'x', error: 'note', applied: true, runningNow: false })).toBe('warning')
    expect(pricingRunOutcome({ finishedAt: 'x', error: null, applied: true, runningNow: false })).toBe('done')
  })

  it('ranks the top buyers of a product, then of its category', () => {
    const line = (o: Partial<PricingBuyerLine>): PricingBuyerLine => ({
      productId: 'p1',
      productName: 'Invented Box',
      category: 'Baseball',
      unitType: 'box',
      boxesPerCase: null,
      orderId: 'o1',
      day: '2026-12-01',
      customerKey: 'c1',
      customerName: 'Demo Breaks',
      units: 1,
      spendCents: 10_000,
      ...o
    })
    const window = { from: pricingBuyersFrom('2026-12-14'), to: '2026-12-14' }
    expect(window.from).toBe('2026-09-16')
    const r = pricingBuildBuyers(
      [
        line({}),
        line({ orderId: 'o2', day: '2026-12-05', units: 2, spendCents: 19_000 }),
        line({ customerKey: 'c2', customerName: 'Sample Wholesale', orderId: 'o3', units: 1, spendCents: 50_000 }),
        line({ productId: 'p2', customerKey: 'c2', customerName: 'Sample Wholesale', orderId: 'o4', units: 1, spendCents: 90_000 }),
        line({ orderId: 'o5', day: '2026-01-01' })
      ],
      window
    )
    expect(r.byProduct.p1?.map((b) => [b.name, b.units, b.orders, b.spendCents, b.lastPriceCents])).toEqual([
      ['Demo Breaks', 3, 2, 29_000, 9500],
      ['Sample Wholesale', 1, 1, 50_000, 50_000]
    ])
    expect(r.byCategory.baseball?.[0]?.name).toBe('Sample Wholesale')
    expect(pricingBuyersFor(r, { id: 'p1' }).basis).toBe('product')
    expect(pricingBuyersFor(r, { id: 'p9', category: 'Baseball' }).basis).toBe('category')
    expect(pricingBuyersFor(r, { id: 'p9', category: 'Hockey' }).basis).toBe('none')
  })

  it('says what clearing the high bids will do', () => {
    const all = [
      { id: 'a', highBidCents: 100 },
      { id: 'b', highBidCents: null },
      { id: 'c', highBidCents: 300 }
    ]
    expect(pricingPlanBidClear(all, all)).toMatchObject({ ids: ['a', 'c'], count: 2, narrowed: false })
    const some = pricingPlanBidClear([all[0]!], all)
    expect(some).toMatchObject({ ids: ['a'], hidden: 1, narrowed: true })
    expect(some.sentence).toMatch(/leaves the other 1 price/)
    expect(pricingPlanBidClear([], []).sentence).toMatch(/nothing to clear/)
  })
})
