import { streamDeriveSaleFee, type StreamFeeRates } from './fees'

/**
 * A SHOW DAY'S STATEMENT: the ledger rows filed on that day against the cost
 * of what was broken and given away on its shows. All integer cents.
 *
 *   revenue  = gross of every sale (payout + the fees Whatnot kept)
 *              + tips + bonuses + shipping subsidy + unrecognised rows
 *              + reversals (negative)
 *   fees     = commission + processing (negative)
 *              + postage on giveaways, shipping charges, refund postage
 *              + Show Boost (all negative as Whatnot writes them)
 *   cogs     = cost of products broken + cost of products given away
 *   net      = revenue + fees - cogs
 *
 * revenue + fees is exactly the sum of the day's non-payout ledger rows, which
 * is the checksum the tests hold this to.
 */

export interface StreamFinanceRow {
  bucket: string
  amountCents: number
  rates: StreamFeeRates
}

export interface StreamFinanceItem {
  kind: 'break' | 'giveaway'
  /** null: entered with no cost yet. */
  costCents: number | null
}

export interface StreamDayFigures {
  rowCount: number
  saleCount: number
  breakSpotGrossCents: number
  productSaleGrossCents: number
  tipsCents: number
  bonusCents: number
  shippingSubsidyCents: number
  unclassifiedCents: number
  reversalsCents: number
  commissionCents: number
  processingCents: number
  giveawayShippingCents: number
  shippingChargeCents: number
  refundShippingCents: number
  showBoostCents: number
  breakCostCents: number
  giveawayCostCents: number
  uncostedItems: number
  revenueCents: number
  feesCents: number
  cogsCents: number
  netProfitCents: number
}

export function streamEmptyFigures(): StreamDayFigures {
  return {
    rowCount: 0, saleCount: 0, breakSpotGrossCents: 0, productSaleGrossCents: 0, tipsCents: 0, bonusCents: 0,
    shippingSubsidyCents: 0, unclassifiedCents: 0, reversalsCents: 0, commissionCents: 0, processingCents: 0,
    giveawayShippingCents: 0, shippingChargeCents: 0, refundShippingCents: 0, showBoostCents: 0, breakCostCents: 0,
    giveawayCostCents: 0, uncostedItems: 0, revenueCents: 0, feesCents: 0, cogsCents: 0, netProfitCents: 0
  }
}

export function streamDayFigures(rows: readonly StreamFinanceRow[], items: readonly StreamFinanceItem[]): StreamDayFigures {
  const f = streamEmptyFigures()
  for (const r of rows) {
    if (r.bucket === 'payout') continue
    f.rowCount += 1
    const a = r.amountCents
    switch (r.bucket) {
      case 'sale':
      case 'product_sale': {
        const fee = streamDeriveSaleFee(a, r.rates)
        f.saleCount += 1
        if (r.bucket === 'sale') f.breakSpotGrossCents += fee.grossCents
        else f.productSaleGrossCents += fee.grossCents
        f.commissionCents += fee.commissionCents
        f.processingCents += fee.processingCents
        break
      }
      case 'tip': f.tipsCents += a; break
      case 'seller_bonus': f.bonusCents += a; break
      case 'shipping_subsidy': f.shippingSubsidyCents += a; break
      case 'sale_reversal': f.reversalsCents += a; break
      case 'giveaway_shipping': f.giveawayShippingCents += a; break
      case 'shipping_charge': f.shippingChargeCents += a; break
      case 'refund_shipping': f.refundShippingCents += a; break
      case 'show_boost': f.showBoostCents += a; break
      default: f.unclassifiedCents += a
    }
  }
  for (const it of items) {
    if (it.costCents === null) {
      f.uncostedItems += 1
      continue
    }
    if (it.kind === 'giveaway') f.giveawayCostCents += it.costCents
    else f.breakCostCents += it.costCents
  }
  return streamFinishFigures(f)
}

/** Recompute the four totals from the lines. */
export function streamFinishFigures(f: StreamDayFigures): StreamDayFigures {
  f.revenueCents = f.breakSpotGrossCents + f.productSaleGrossCents + f.tipsCents + f.bonusCents + f.shippingSubsidyCents + f.unclassifiedCents + f.reversalsCents
  f.feesCents = f.commissionCents + f.processingCents + f.giveawayShippingCents + f.shippingChargeCents + f.refundShippingCents + f.showBoostCents
  f.cogsCents = f.breakCostCents + f.giveawayCostCents
  f.netProfitCents = f.revenueCents + f.feesCents - f.cogsCents
  return f
}

const SUMMED: ReadonlyArray<keyof StreamDayFigures> = [
  'rowCount', 'saleCount', 'breakSpotGrossCents', 'productSaleGrossCents', 'tipsCents', 'bonusCents', 'shippingSubsidyCents',
  'unclassifiedCents', 'reversalsCents', 'commissionCents', 'processingCents', 'giveawayShippingCents', 'shippingChargeCents',
  'refundShippingCents', 'showBoostCents', 'breakCostCents', 'giveawayCostCents', 'uncostedItems'
]

export function streamSumFigures(list: readonly StreamDayFigures[]): StreamDayFigures {
  const out = streamEmptyFigures()
  for (const f of list) for (const k of SUMMED) out[k] += f[k]
  return streamFinishFigures(out)
}

/** The statement lines in the order a screen shows them; the screen hides zero lines. */
export const STREAM_STATEMENT_LINES: ReadonlyArray<{ key: keyof StreamDayFigures; label: string; section: 'revenue' | 'fees' | 'cogs' }> = [
  { key: 'breakSpotGrossCents', label: 'Break spots (gross)', section: 'revenue' },
  { key: 'productSaleGrossCents', label: 'Whole products (gross)', section: 'revenue' },
  { key: 'tipsCents', label: 'Tips', section: 'revenue' },
  { key: 'bonusCents', label: 'Seller bonus', section: 'revenue' },
  { key: 'shippingSubsidyCents', label: 'Shipping subsidy', section: 'revenue' },
  { key: 'unclassifiedCents', label: 'Unrecognised rows', section: 'revenue' },
  { key: 'reversalsCents', label: 'Sales reversals', section: 'revenue' },
  { key: 'commissionCents', label: 'Whatnot commission', section: 'fees' },
  { key: 'processingCents', label: 'Payment processing', section: 'fees' },
  { key: 'giveawayShippingCents', label: 'Giveaway postage', section: 'fees' },
  { key: 'shippingChargeCents', label: 'Shipping charges', section: 'fees' },
  { key: 'refundShippingCents', label: 'Refund postage', section: 'fees' },
  { key: 'showBoostCents', label: 'Show Boost', section: 'fees' },
  { key: 'breakCostCents', label: 'Cost of products broken', section: 'cogs' },
  { key: 'giveawayCostCents', label: 'Cost of giveaways', section: 'cogs' }
]

// ---------------------------------------------------------------------------
// Month close: a snapshot of a month's figures, kept so later edits show as drift
// ---------------------------------------------------------------------------

export interface StreamMonthFigures {
  revenueCents: number
  feesCents: number
  cogsCents: number
  netProfitCents: number
}

export const STREAM_MONTH_FIGURE_LABELS: Readonly<Record<keyof StreamMonthFigures, string>> = {
  revenueCents: 'Total revenue',
  feesCents: 'Fees & costs',
  cogsCents: 'Cost of goods sold',
  netProfitCents: 'Net profit'
}

const MONTH_KEYS = Object.keys(STREAM_MONTH_FIGURE_LABELS) as Array<keyof StreamMonthFigures>

export interface StreamMonthNight {
  date: string
  titles: string[]
  sessionCount: number
  rowCount: number
  saleCount: number
  figures: StreamMonthFigures
}

export interface StreamMonthSnapshot {
  v: 1
  month: string
  from: string
  to: string
  totals: StreamMonthFigures & { sessionCount: number; rowCount: number; saleCount: number; dayCount: number }
  nights: StreamMonthNight[]
  waiting: { rowCount: number; cents: number; days: Array<{ date: string; rowCount: number; cents: number }> }
}

export function streamIsMonthKey(v: unknown): v is string {
  return typeof v === 'string' && streamMonthSpan(v) !== null
}

export function streamMonthSpan(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month ?? ''))
  if (!m) return null
  const mo = Number(m[2])
  if (mo < 1 || mo > 12) return null
  const last = new Date(Date.UTC(Number(m[1]), mo, 0, 12)).getUTCDate()
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}` }
}

const figuresOf = (f: StreamDayFigures): StreamMonthFigures => ({ revenueCents: f.revenueCents, feesCents: f.feesCents, cogsCents: f.cogsCents, netProfitCents: f.netProfitCents })

export interface StreamDayForMonth {
  date: string
  titles: string[]
  sessionCount: number
  figures: StreamDayFigures
}

export function streamMonthSnapshot(days: readonly StreamDayForMonth[], waiting: ReadonlyArray<{ date: string; rowCount: number; cents: number }>, month: string): StreamMonthSnapshot | null {
  const span = streamMonthSpan(month)
  if (!span) return null
  const inMonth = (d: string): boolean => d >= span.from && d <= span.to
  const nights = days.filter((d) => inMonth(d.date)).sort((a, b) => a.date.localeCompare(b.date))
  const t = streamSumFigures(nights.map((n) => n.figures))
  const w = waiting.filter((x) => inMonth(x.date)).sort((a, b) => a.date.localeCompare(b.date))
  return {
    v: 1,
    month,
    from: span.from,
    to: span.to,
    totals: { ...figuresOf(t), sessionCount: nights.reduce((s, n) => s + n.sessionCount, 0), rowCount: t.rowCount, saleCount: t.saleCount, dayCount: nights.length },
    nights: nights.map((n) => ({ date: n.date, titles: [...n.titles], sessionCount: n.sessionCount, rowCount: n.figures.rowCount, saleCount: n.figures.saleCount, figures: figuresOf(n.figures) })),
    waiting: { rowCount: w.reduce((s, x) => s + x.rowCount, 0), cents: w.reduce((s, x) => s + x.cents, 0), days: w.map((x) => ({ ...x })) }
  }
}

export interface StreamNightMove {
  date: string
  closed: StreamMonthFigures | null
  now: StreamMonthFigures | null
  delta: StreamMonthFigures
  waitingDelta: number
}

export interface StreamMonthDrift {
  matches: boolean
  totalsDelta: StreamMonthFigures
  waitingDelta: number
  moved: StreamNightMove[]
}

const ZERO: StreamMonthFigures = { revenueCents: 0, feesCents: 0, cogsCents: 0, netProfitCents: 0 }
const minus = (a: StreamMonthFigures, b: StreamMonthFigures): StreamMonthFigures => ({
  revenueCents: a.revenueCents - b.revenueCents,
  feesCents: a.feesCents - b.feesCents,
  cogsCents: a.cogsCents - b.cogsCents,
  netProfitCents: a.netProfitCents - b.netProfitCents
})
const anyMoney = (f: StreamMonthFigures): boolean => MONTH_KEYS.some((k) => f[k] !== 0)

/** What moved since the month was closed, night by night. */
export function streamMonthDrift(saved: StreamMonthSnapshot, live: StreamMonthSnapshot): StreamMonthDrift {
  const closedBy = new Map(saved.nights.map((n) => [n.date, n.figures]))
  const nowBy = new Map(live.nights.map((n) => [n.date, n.figures]))
  const closedW = new Map(saved.waiting.days.map((w) => [w.date, w.cents]))
  const nowW = new Map(live.waiting.days.map((w) => [w.date, w.cents]))
  const dates = [...new Set([...closedBy.keys(), ...nowBy.keys(), ...closedW.keys(), ...nowW.keys()])].sort()
  const moved: StreamNightMove[] = []
  for (const date of dates) {
    const closed = closedBy.get(date) ?? null
    const now = nowBy.get(date) ?? null
    const delta = minus(now ?? ZERO, closed ?? ZERO)
    const waitingDelta = (nowW.get(date) ?? 0) - (closedW.get(date) ?? 0)
    if (anyMoney(delta) || waitingDelta !== 0) moved.push({ date, closed, now, delta, waitingDelta })
  }
  const totalsDelta = minus(live.totals, saved.totals)
  const waitingDelta = live.waiting.cents - saved.waiting.cents
  return { matches: !anyMoney(totalsDelta) && waitingDelta === 0 && moved.length === 0, totalsDelta, waitingDelta, moved }
}

/** A stored snapshot read back; null if it is not one this version wrote. */
export function streamReadSnapshot(value: unknown): StreamMonthSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<StreamMonthSnapshot>
  if (v.v !== 1 || typeof v.month !== 'string' || !Array.isArray(v.nights) || !v.totals || !v.waiting) return null
  return v as StreamMonthSnapshot
}

// ---------------------------------------------------------------------------
// Statements: what Whatnot's own statement says for a period, against the ledger
// ---------------------------------------------------------------------------

export const STREAM_STATEMENT_FIELDS = [
  { key: 'grossSalesCents', label: 'Gross sales' },
  { key: 'feesCents', label: 'Fees' },
  { key: 'tipsCents', label: 'Tips' },
  { key: 'shippingCents', label: 'Shipping' },
  { key: 'refundsCents', label: 'Refunds' },
  { key: 'payoutCents', label: 'Payouts' }
] as const

export type StreamStatementKey = (typeof STREAM_STATEMENT_FIELDS)[number]['key']

/** The same six figures read off the ledger for the same days. */
export function streamLedgerStatementFigures(f: StreamDayFigures, payoutCents: number): Record<StreamStatementKey, number> {
  return {
    grossSalesCents: f.breakSpotGrossCents + f.productSaleGrossCents,
    feesCents: f.commissionCents + f.processingCents,
    tipsCents: f.tipsCents,
    shippingCents: f.shippingSubsidyCents + f.giveawayShippingCents + f.shippingChargeCents + f.refundShippingCents,
    refundsCents: f.reversalsCents,
    payoutCents
  }
}
