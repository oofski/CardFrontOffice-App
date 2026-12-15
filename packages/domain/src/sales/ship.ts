/**
 * SALES: carriers, tracking numbers typed by hand, and how many of the places
 * an order ships from have sent something.
 *
 * A PLACE is where boxes leave from: our own shelves are one place ('here'),
 * and each supplier shipping direct is a place of its own. A parcel names the
 * place it left from; an order is fully out when every place has a parcel that
 * has gone (a tracking number, or a pickup / hand delivery).
 */

export const SALES_CARRIERS = [
  { id: 'usps', label: 'USPS', services: ['Priority Mail Express', 'Priority Mail', 'Ground Advantage', 'First-Class Mail'] },
  {
    id: 'fedex',
    label: 'FedEx',
    services: ['SameDay', 'First Overnight', 'Priority Overnight', 'Standard Overnight', '2Day A.M.', '2Day', 'Express Saver', 'Ground', 'Home Delivery', 'Ground Economy']
  },
  {
    id: 'ups',
    label: 'UPS',
    services: ['Next Day Air Early', 'Next Day Air', 'Next Day Air Saturday', 'Next Day Air Saver', '2nd Day Air A.M.', '2nd Day Air', '3 Day Select', 'Ground']
  },
  { id: 'dhl', label: 'DHL', services: ['Express'] },
  { id: 'local', label: 'Pickup / hand delivery', services: ['Customer pickup', 'Hand delivery'] }
] as const

export type SalesCarrier = (typeof SALES_CARRIERS)[number]['id']

export function salesAsCarrier(v: unknown): SalesCarrier | null {
  return SALES_CARRIERS.some((c) => c.id === v) ? (v as SalesCarrier) : null
}

export function salesCarrierLabel(id: string | null | undefined): string {
  return SALES_CARRIERS.find((c) => c.id === id)?.label ?? ''
}

export function salesServicesFor(carrier: string | null | undefined): readonly string[] {
  return SALES_CARRIERS.find((c) => c.id === carrier)?.services ?? []
}

/** Guess the carrier from the shape of a tracking number. Null when it could be anyone's. */
export function salesDetectCarrier(tracking: string): SalesCarrier | null {
  const t = String(tracking ?? '').replace(/[\s-]/g, '').toUpperCase()
  if (!t) return null
  if (/^1Z[0-9A-Z]{16}$/.test(t)) return 'ups'
  if (/^(94|93|92|95)\d{18,20}$/.test(t)) return 'usps'
  if (/^\d{22}$/.test(t)) return 'usps'
  if (/^\d{10}$/.test(t)) return 'dhl'
  if (/^JJD\d{9,}$/.test(t) || /^JD\d{9,}$/.test(t)) return 'dhl'
  if (/^\d{12}$/.test(t) || /^\d{15}$/.test(t)) return 'fedex'
  return null
}

/** The carrier's public tracking page, or null when the carrier is unknown. */
export function salesTrackingUrl(carrier: string | null | undefined, tracking: string | null | undefined): string | null {
  const t = String(tracking ?? '').trim()
  if (!t) return null
  const id = carrier || salesDetectCarrier(t)
  const n = encodeURIComponent(t)
  switch (id) {
    case 'fedex':
      return `https://www.fedex.com/fedextrack/?trknbr=${n}`
    case 'ups':
      return `https://www.ups.com/track?loc=en_US&tracknum=${n}`
    case 'usps':
      return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`
    case 'dhl':
      return `https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=${n}`
    default:
      return null
  }
}

export function salesLooksLikeTracking(tracking: string): boolean {
  const t = String(tracking ?? '').replace(/[\s-]/g, '')
  return t.length >= 8 && /^[0-9A-Za-z]+$/.test(t)
}

/* ------------------------------------------------------------------------- */
/* PLACES                                                                     */
/* ------------------------------------------------------------------------- */

export const SALES_HERE = 'here'

export interface SalesPlace {
  key: string
  label: string
  kind: 'here' | 'dropship'
  /** Sell units leaving from it. */
  units: number
}

/** The place key for a slice: 'here' for our shelves, the supplier's name for a dropship. */
export function salesPlaceKey(slice: { source: string; supplierName?: string | null }): string {
  if (slice.source !== 'dropship') return SALES_HERE
  return `drop:${String(slice.supplierName ?? '').trim().toLowerCase() || 'supplier'}`
}

/** Every place an order's goods leave from, biggest first. Services ship from nowhere. */
export function salesPlacesOf(slices: ReadonlyArray<{ source: string; supplierName?: string | null; quantity: number; hasProduct?: boolean }>): SalesPlace[] {
  const by = new Map<string, SalesPlace>()
  for (const s of slices) {
    if (s.source === 'service') continue
    if (s.source === 'stock' && s.hasProduct === false) continue
    const key = salesPlaceKey(s)
    const label = key === SALES_HERE ? 'Our shelf' : String(s.supplierName ?? '').trim() || 'Supplier'
    const units = Math.max(0, Math.trunc(Number(s.quantity) || 0))
    const p = by.get(key)
    if (p) p.units += units
    else by.set(key, { key, label, kind: key === SALES_HERE ? 'here' : 'dropship', units })
  }
  return [...by.values()].sort((a, b) => b.units - a.units || a.label.localeCompare(b.label))
}

export interface SalesParcelFact {
  carrier: string | null
  trackingNumber: string | null
  /** The place it left from; null = our shelf. */
  shipsFrom: string | null
  shippedAt?: string | Date | null
  lines?: ReadonlyArray<{ lineId: string; quantity: number }>
}

export function salesParcelGone(p: Pick<SalesParcelFact, 'carrier' | 'trackingNumber'>): boolean {
  return String(p.trackingNumber ?? '').trim() !== '' || p.carrier === 'local'
}

export interface SalesShipCoverage {
  sources: number
  parcels: number
  placesOut: number
  covered: boolean
  waiting: number
  shelfUnits: number
  shelfSent: number
  shelfShort: boolean
}

/**
 * How many places have sent something. On an order shipping from several
 * places, our shelf only counts once every unit coming off it is listed in a
 * parcel that has gone, so one label cannot close out the whole order.
 */
export function salesShipCoverage(input: {
  places: readonly SalesPlace[]
  parcels: readonly SalesParcelFact[]
  shelfLines: ReadonlyArray<{ lineId: string; quantity: number }>
}): SalesShipCoverage {
  const sources = input.places.length
  const gone = input.parcels.filter(salesParcelGone)
  const parcels = gone.length
  const keys = new Set(input.places.map((p) => p.key))
  let shelfUnits = 0
  let shelfSent = 0
  if (sources > 1) {
    const packed = new Map<string, number>()
    for (const p of gone) {
      if ((p.shipsFrom ?? SALES_HERE) !== SALES_HERE) continue
      for (const l of p.lines ?? []) packed.set(l.lineId, (packed.get(l.lineId) ?? 0) + (Number(l.quantity) || 0))
    }
    for (const l of input.shelfLines) {
      const u = Math.max(0, Number(l.quantity) || 0)
      shelfUnits += u
      shelfSent += Math.min(u, Math.max(0, packed.get(l.lineId) ?? 0))
    }
  }
  const shelfShort = shelfUnits > 0 && shelfSent < shelfUnits
  let counted: number
  if (sources <= 1) {
    counted = parcels > 0 ? sources : 0
  } else {
    const out = new Set<string>()
    let unmatched = 0
    for (const p of gone) {
      const k = p.shipsFrom ?? SALES_HERE
      if (keys.has(k)) out.add(k)
      else unmatched++
    }
    if (shelfShort) out.delete(SALES_HERE)
    counted = Math.min(sources, out.size + unmatched)
  }
  const placesOut = shelfShort ? Math.min(counted, sources - 1) : counted
  return { sources, parcels, placesOut, shelfUnits, shelfSent, shelfShort, covered: sources > 0 && placesOut >= sources, waiting: Math.max(0, sources - placesOut) }
}

const unitCount = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`

function shelfShortWords(c: SalesShipCoverage): string | null {
  if (!c.shelfShort) return null
  return `our shelf ${c.shelfSent} of ${unitCount(c.shelfUnits)} in a label`
}

/** "Ships from 3 places · 1 out, 2 still to go", or null for a one-place order. */
export function salesShipSourceSummary(c: SalesShipCoverage): string | null {
  if (c.sources <= 1) return null
  const shelf = shelfShortWords(c)
  const tail = shelf ? ` · ${shelf}` : ''
  if (c.placesOut === 0) return `Ships from ${c.sources} places · nothing out yet${tail}`
  if (c.waiting === 0) return `Ships from ${c.sources} places · all covered`
  return `Ships from ${c.sources} places · ${c.placesOut} out, ${c.waiting} still to go${tail}`
}

/** What closing shipping now would leave behind, or null when nothing is left. */
export function salesCloseOutWarning(c: SalesShipCoverage): string | null {
  if (c.sources <= 1 || c.waiting <= 0) return null
  if (c.shelfShort) {
    const others = c.waiting - 1
    return (
      `This order ships from ${c.sources} places, and only ${c.shelfSent} of the ${unitCount(c.shelfUnits)} coming off our shelf ` +
      `${c.shelfSent === 1 ? 'is' : 'are'} in a label` +
      (others > 0 ? `; ${others} other place${others === 1 ? ' has' : 's have'} no label yet` : '') +
      '. Closing it now stops anybody chasing the rest.'
    )
  }
  if (c.placesOut === 0) return `This order ships from ${c.sources} places and nothing has gone out yet. Closing it now takes it off the board with every box still here.`
  return `This order ships from ${c.sources} places and only ${c.placesOut} of them ${c.placesOut === 1 ? 'has' : 'have'} a label. Closing it now stops anybody chasing the other ${c.waiting}.`
}

export function salesCloseOutButtonTitle(c: SalesShipCoverage): string {
  const shelf = shelfShortWords(c)
  return `${c.placesOut} of ${c.sources} places ${c.placesOut === 1 ? 'has' : 'have'} a label${shelf ? ` (${shelf})` : ''}. Close it out anyway if the rest are covered.`
}

/* ------------------------------------------------------------------------- */
/* THE BUYER'S OWN LABEL                                                      */
/* ------------------------------------------------------------------------- */

export const SALES_BUYER_LABEL_PHRASE = 'Label provided by buyer'
export const SALES_BUYER_LABEL_CHIP = "Buyer's label"
export const SALES_BUYER_LABEL_ADVICE = "Use the buyer's label; do not buy one for this order."
export const SALES_BUYER_LABEL_ON_EVENT = 'Label provided by buyer: no label to buy'
export const SALES_BUYER_LABEL_OFF_EVENT = "No longer on the buyer's label: we buy the label"

/* ------------------------------------------------------------------------- */
/* PARCEL SIZE                                                                */
/* ------------------------------------------------------------------------- */

export interface SalesDims {
  weightOz: number | null
  lengthIn: number | null
  widthIn: number | null
  heightIn: number | null
}

export function salesHasDims(d: SalesDims): boolean {
  const ok = (n: number | null) => typeof n === 'number' && Number.isInteger(n) && n > 0
  return ok(d.weightOz) && ok(d.lengthIn) && ok(d.widthIn) && ok(d.heightIn)
}

/** "12 × 10 × 8 in · 3 lb 4 oz" */
export function salesDescribeDims(d: SalesDims): string | null {
  if (!salesHasDims(d)) return null
  const oz = d.weightOz as number
  const lb = Math.floor(oz / 16)
  const rest = oz % 16
  const weight = lb > 0 ? `${lb} lb${rest ? ` ${rest} oz` : ''}` : `${rest} oz`
  return `${d.lengthIn} × ${d.widthIn} × ${d.heightIn} in · ${weight}`
}
