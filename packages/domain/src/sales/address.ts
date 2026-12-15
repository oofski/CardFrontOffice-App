/**
 * SALES: addresses on an order. The box goes to the ship-to when there is one,
 * the bill-to otherwise; every label and print reads shipTo from here.
 */

export interface SalesAddress {
  line1: string | null
  line2: string | null
  city: string | null
  region: string | null
  postalCode: string | null
  country: string | null
}

export function salesHasAddress(a: Partial<SalesAddress> | null | undefined): boolean {
  if (!a) return false
  return [a.line1, a.line2, a.city, a.region, a.postalCode, a.country].some((v) => String(v ?? '').trim() !== '')
}

export function salesShipTo(o: { ship?: SalesAddress | null; bill?: SalesAddress | null }): SalesAddress | null {
  if (salesHasAddress(o.ship)) return o.ship ?? null
  if (salesHasAddress(o.bill)) return o.bill ?? null
  return null
}

/** As written on a parcel; blank parts dropped. */
export function salesFormatAddress(a: Partial<SalesAddress> | null | undefined, sep = '\n'): string {
  if (!a) return ''
  const t = (v: string | null | undefined) => String(v ?? '').trim()
  const cityLine = [t(a.city), t(a.region)].filter(Boolean).join(', ')
  return [t(a.line1), t(a.line2), [cityLine, t(a.postalCode)].filter(Boolean).join(' '), t(a.country)].filter(Boolean).join(sep)
}

const STREET_WORDS: Array<[RegExp, string]> = [
  [/\bst\b/g, 'street'],
  [/\bstr\b/g, 'street'],
  [/\brd\b/g, 'road'],
  [/\bave?\b/g, 'avenue'],
  [/\bdr\b/g, 'drive'],
  [/\bblvd\b/g, 'boulevard'],
  [/\bln\b/g, 'lane'],
  [/\bct\b/g, 'court'],
  [/\bpl\b/g, 'place'],
  [/\bhwy\b/g, 'highway'],
  [/\bpkwy\b/g, 'parkway'],
  [/\bste\b/g, 'suite'],
  [/\bapt\b/g, 'apartment'],
  [/\bn\b/g, 'north'],
  [/\bs\b/g, 'south'],
  [/\be\b/g, 'east'],
  [/\bw\b/g, 'west']
]

function normalisePart(v: string | null | undefined): string {
  let t = String(v ?? '').toLowerCase()
  t = t.replace(/[.,#'"\-/\\]/g, ' ').replace(/\s+/g, ' ').trim()
  for (const [re, full] of STREET_WORDS) t = t.replace(re, full)
  return t.replace(/\s+/g, ' ').trim()
}

/** Same place? "Main St" and "Main Street" are; two blanks are not. */
export function salesSameAddress(a: Partial<SalesAddress> | null | undefined, b: Partial<SalesAddress> | null | undefined): boolean {
  if (!salesHasAddress(a) || !salesHasAddress(b)) return false
  const keys: Array<keyof SalesAddress> = ['line1', 'line2', 'city', 'region', 'postalCode', 'country']
  return keys.every((k) => normalisePart(a?.[k]) === normalisePart(b?.[k]))
}

/** What the form says about a typed ship-to against what is on file for the buyer. */
export function salesCheckAddress(typed: Partial<SalesAddress> | null | undefined, onFile: ReadonlyArray<{ label: string; address: Partial<SalesAddress> | null | undefined }>): { standing: 'nothing-typed' | 'none-on-file' | 'matches' | 'new'; sentence: string } {
  const known = onFile.filter((e) => salesHasAddress(e.address))
  if (!salesHasAddress(typed)) {
    return {
      standing: 'nothing-typed',
      sentence: known.length === 0 ? 'Nothing on file for this buyer yet, and nothing typed: the box goes wherever the bill does.' : 'Nothing typed, so this ships to the billing address.'
    }
  }
  if (known.length === 0) return { standing: 'none-on-file', sentence: 'Nothing is on file for this buyer, so this address is new. It is saved with the order either way.' }
  const hit = known.find((e) => salesSameAddress(typed, e.address))
  if (hit) return { standing: 'matches', sentence: `Same as their ${hit.label.toLowerCase()}: nothing new to add.` }
  return { standing: 'new', sentence: `This is not any of the ${known.length === 1 ? 'address' : `${known.length} addresses`} on file for this buyer; treat it as a new one.` }
}
