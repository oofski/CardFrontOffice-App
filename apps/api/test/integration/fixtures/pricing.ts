import { must, type ModuleFixture } from './types'

/**
 * Pricing: settings, a confirmed store page with a price, an applied website
 * price and a finished website-pricing run in workspace A, on the inventory
 * fixture's product. The stores are switched off first so the run reads no
 * page: nothing here touches the network.
 */
export const pricingFixture: ModuleFixture = async ({ A, ids, bodies }) => {
  const base = `/api/o/${A.slug}/pricing`
  must(await A.client.patch(`${base}/settings`, { marginBp: 700, sources: { ebay: false, dacardworld: false, steelcity: false, burbank: false } }), 'pricing settings')
  must(
    await A.client.post(`${base}/capture`, {
      productId: ids.productId,
      url: 'https://www.dacardworld.com/sports-cards/alpha-hobby-case',
      priceCents: 2_500_000,
      availability: 'in_stock',
      title: 'Alpha Hobby Case',
      how: 'typed'
    }),
    'pricing capture'
  )
  must(await A.client.post(`${base}/website-run`, {}), 'pricing website run')
  for (let i = 0; i < 5; i++) {
    const w = must(await A.client.post(`${base}/work`, {}), 'pricing work')
    if (!w.body.scanning && !w.body.readingStores && !w.body.pricingWebsite) break
  }
  // With Dave & Adams counted again, the price on its page makes a website price to apply.
  must(await A.client.patch(`${base}/settings`, { sources: { dacardworld: true } }), 'pricing sources')
  must(await A.client.post(`${base}/products/${ids.productId}/apply`, { channel: 'web' }), 'pricing apply')
  bodies['POST /pricing/products/:productId/forget'] = { source: 'dacardworld' }
  bodies['POST /pricing/products/:productId/apply'] = { channel: 'web' }
}
