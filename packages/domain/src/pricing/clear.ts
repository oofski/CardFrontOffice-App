/**
 * CLEARING THE HIGH BIDS on the daily pricing tab: what the button will do,
 * said before it is pressed. Only the rows on screen are cleared; a filter
 * that hides priced rows is said out loud.
 */

export interface PricingPricedRow {
  id: string
  highBidCents: number | null
}

export interface PricingBidClearPlan {
  ids: string[]
  count: number
  narrowed: boolean
  hidden: number
  sentence: string
}

function prices(n: number): string {
  return `${n} ${n === 1 ? 'price' : 'prices'}`
}

export function pricingPlanBidClear(shown: readonly PricingPricedRow[], all: readonly PricingPricedRow[]): PricingBidClearPlan {
  const ids = shown.filter((r) => r.highBidCents != null).map((r) => r.id)
  const count = ids.length
  const totalPriced = all.filter((r) => r.highBidCents != null).length
  const hidden = Math.max(0, totalPriced - count)
  const narrowed = hidden > 0
  if (count === 0) {
    return {
      ids,
      count,
      narrowed,
      hidden,
      sentence: narrowed
        ? 'Nothing on screen has a price. The rest of the tab still does: clear the filter to reach it.'
        : 'Nothing on the tab has a price yet, so there is nothing to clear.'
    }
  }
  return {
    ids,
    count,
    narrowed,
    hidden,
    sentence: narrowed
      ? `This takes the price off the ${prices(count)} showing here and leaves the other ${prices(hidden)} on the tab alone, because a filter is hiding them. ` +
        'Cleared prices are not kept anywhere: they have to be typed again.'
      : `This takes the price off all ${prices(count)} on the tab. Cleared prices are not kept anywhere: they have to be typed again.`
  }
}
