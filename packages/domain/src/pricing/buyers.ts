/**
 * WHO BUYS IT: the top buyers of a product over the last 90 days, beside its
 * row on the daily pricing tab, so the person pricing it knows who to call.
 * Money in cents, units whole.
 */

export const PRICING_BUYER_DAYS = 90
export const PRICING_BUYER_TOP = 5

/** One sold line: what the sales module hands over. */
export interface PricingBuyerLine {
  productId: string
  productName: string
  category: string
  unitType: string | null
  boxesPerCase: number | null
  /** The order it was on: counts orders, never lines. */
  orderId: string
  /** The business date it sold. */
  day: string
  /** The buyer, as one key (a contact id). */
  customerKey: string
  customerName: string
  units: number
  spendCents: number
}

export interface PricingBuyer {
  customerKey: string
  name: string
  units: number
  orders: number
  spendCents: number
  lastDay: string
  /** What they paid per unit on their latest day, for that product. */
  lastPriceCents: number | null
  lastProductId: string
  lastProductName: string
  lastUnitType: string | null
  lastBoxesPerCase: number | null
}

export interface PricingBuyersReport {
  from: string
  to: string
  days: number
  byProduct: Record<string, PricingBuyer[]>
  byCategory: Record<string, PricingBuyer[]>
}

export function pricingCategoryKey(c: string | null | undefined): string {
  return String(c ?? '')
    .trim()
    .toLowerCase()
}

function addDays(day: string, n: number): string {
  const t = Date.parse(`${day}T12:00:00Z`)
  if (!Number.isFinite(t)) return day
  return new Date(t + n * 86_400_000).toISOString().slice(0, 10)
}

/** The first day of the window ending `today`, both counted. */
export function pricingBuyersFrom(today: string, days: number = PRICING_BUYER_DAYS): string {
  return addDays(today, -(Math.max(1, Math.round(days)) - 1))
}

interface Acc {
  customerKey: string
  name: string
  nameDay: string
  units: number
  spend: number
  orders: Set<string>
  lastDay: string
  dayUnits: number
  daySpend: number
  lastProductId: string
  lastProductName: string
  lastUnitType: string | null
  lastBoxesPerCase: number | null
}

function accumulate(into: Map<string, Acc>, l: PricingBuyerLine): void {
  let a = into.get(l.customerKey)
  if (!a) {
    a = {
      customerKey: l.customerKey,
      name: l.customerName,
      nameDay: l.day,
      units: 0,
      spend: 0,
      orders: new Set(),
      lastDay: '',
      dayUnits: 0,
      daySpend: 0,
      lastProductId: l.productId,
      lastProductName: l.productName,
      lastUnitType: l.unitType,
      lastBoxesPerCase: l.boxesPerCase
    }
    into.set(l.customerKey, a)
  }
  const units = Math.trunc(Number(l.units) || 0)
  const spend = Math.trunc(Number(l.spendCents) || 0)
  a.units += units
  a.spend += spend
  a.orders.add(l.orderId)
  // The name on their latest order wins: a renamed buyer shows as they are now.
  if (l.day > a.nameDay && l.customerName) {
    a.name = l.customerName
    a.nameDay = l.day
  }
  if (l.day > a.lastDay) {
    a.lastDay = l.day
    a.dayUnits = 0
    a.daySpend = 0
    a.lastProductId = l.productId
    a.lastProductName = l.productName
    a.lastUnitType = l.unitType
    a.lastBoxesPerCase = l.boxesPerCase
  }
  if (l.day === a.lastDay && l.productId === a.lastProductId) {
    a.dayUnits += units
    a.daySpend += spend
  }
}

function finish(a: Acc): PricingBuyer {
  return {
    customerKey: a.customerKey,
    name: a.name || 'Unnamed buyer',
    units: a.units,
    orders: a.orders.size,
    spendCents: a.spend,
    lastDay: a.lastDay,
    lastPriceCents: a.dayUnits > 0 ? Math.round(a.daySpend / a.dayUnits) : null,
    lastProductId: a.lastProductId,
    lastProductName: a.lastProductName,
    lastUnitType: a.lastUnitType,
    lastBoxesPerCase: a.lastBoxesPerCase
  }
}

const byDay = (a: PricingBuyer, b: PricingBuyer): number => (b.lastDay > a.lastDay ? 1 : b.lastDay < a.lastDay ? -1 : 0)

/** For one product: who took the most units. */
export function pricingByMostBought(a: PricingBuyer, b: PricingBuyer): number {
  return b.units - a.units || b.orders - a.orders || b.spendCents - a.spendCents || byDay(a, b) || a.name.localeCompare(b.name)
}

/** Across a category: who spent the most (units of different products do not add up). */
export function pricingByMostSpent(a: PricingBuyer, b: PricingBuyer): number {
  return b.spendCents - a.spendCents || b.orders - a.orders || byDay(a, b) || a.name.localeCompare(b.name)
}

export function pricingBuildBuyers(lines: readonly PricingBuyerLine[], window: { from: string; to: string }, top: number = PRICING_BUYER_TOP): PricingBuyersReport {
  const perProduct = new Map<string, Map<string, Acc>>()
  const perCategory = new Map<string, Map<string, Acc>>()
  for (const l of lines) {
    if (!l || !l.day || l.day < window.from || l.day > window.to) continue
    if (!(Number(l.units) > 0)) continue
    const pid = String(l.productId ?? '').trim()
    if (!pid) continue
    const p = perProduct.get(pid) ?? new Map<string, Acc>()
    perProduct.set(pid, p)
    accumulate(p, l)
    const ck = pricingCategoryKey(l.category)
    if (ck) {
      const c = perCategory.get(ck) ?? new Map<string, Acc>()
      perCategory.set(ck, c)
      accumulate(c, l)
    }
  }
  const n = Math.max(1, Math.round(top))
  const byProduct: Record<string, PricingBuyer[]> = {}
  for (const [pid, m] of perProduct) byProduct[pid] = [...m.values()].map(finish).sort(pricingByMostBought).slice(0, n)
  const byCategory: Record<string, PricingBuyer[]> = {}
  for (const [ck, m] of perCategory) byCategory[ck] = [...m.values()].map(finish).sort(pricingByMostSpent).slice(0, n)
  return { from: window.from, to: window.to, days: PRICING_BUYER_DAYS, byProduct, byCategory }
}

export type PricingBuyersFor =
  | { basis: 'product'; buyers: PricingBuyer[] }
  | { basis: 'category'; category: string; buyers: PricingBuyer[] }
  | { basis: 'none'; buyers: [] }

/** The product's own buyers; failing that, its category's; failing that, nobody. */
export function pricingBuyersFor(report: PricingBuyersReport | null | undefined, product: { id: string; category?: string | null }): PricingBuyersFor {
  if (!report) return { basis: 'none', buyers: [] }
  const own = report.byProduct[product.id]
  if (own && own.length > 0) return { basis: 'product', buyers: own }
  const ck = pricingCategoryKey(product.category)
  const cat = ck ? report.byCategory[ck] : undefined
  if (cat && cat.length > 0) return { basis: 'category', category: String(product.category ?? '').trim(), buyers: cat }
  return { basis: 'none', buyers: [] }
}

export function pricingCategoryNote(category: string, days: number = PRICING_BUYER_DAYS): string {
  return `No sales of this exact product in the last ${days} days. These are the top buyers of ${category}.`
}

export function pricingBuyerDayText(day: string | null | undefined): string {
  const t = Date.parse(`${String(day ?? '')}T12:00:00Z`)
  if (!Number.isFinite(t)) return '-'
  return new Date(t).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function pricingOrdersText(n: number): string {
  return `${n.toLocaleString('en-US')} order${n === 1 ? '' : 's'}`
}
