/**
 * Money is whole cents in integer columns (tenancy rule 6). Never floats.
 *
 * RM stored most money as floating-point dollars, and paid for it in reports
 * that disagreed with themselves by a cent. Here a price is an integer number
 * of cents from the moment it is typed to the moment it is printed:
 *
 *   - Postgres: bigint columns.
 *   - TypeScript: a plain `number` that must be a safe integer. 2^53 cents is
 *     about ninety trillion dollars, so a JS number never loses a cent here.
 *
 * Arithmetic on cents is exact. The only place rounding exists is where a rate
 * applies (a fee percentage, a split), and that rounding is explicit and named.
 */

export type Cents = number

/** Is this a usable cents value: a safe integer? */
export function isCents(value: unknown): value is Cents {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

/**
 * Parse what a person typed ("12", "12.5", "$1,234.56", "-3.10") into cents.
 * Returns null for anything that is not a plain amount, including more than
 * two decimal places: silently rounding "1.239" would hide a typo.
 */
export function parseMoneyToCents(input: string): Cents | null {
  if (typeof input !== 'string') return null
  const s = input.trim().replace(/[$,\s]/g, '')
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(s) ?? /^(-)?()\.(\d{1,2})$/.exec(s)
  if (!m) return null
  const whole = m[2] ? Number(m[2]) : 0
  const frac = m[3] ? Number(m[3].padEnd(2, '0')) : 0
  const cents = whole * 100 + frac
  if (!Number.isSafeInteger(cents)) return null
  return m[1] ? -cents : cents
}

/** Cents as a plain decimal string, "1234.50", for CSV exports. */
export function centsToDecimalString(cents: Cents): string {
  if (!isCents(cents)) return ''
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** Cents formatted for a person to read: "$1,234.50". */
export function formatCents(cents: Cents, currency = 'USD', locale = 'en-US'): string {
  if (!isCents(cents)) return '—'
  // Intl takes a number of whole units; dividing by 100 here is display only,
  // and every amount that fits in cents fits exactly in a double after /100
  // for display purposes (it is rounded to 2 places by the formatter anyway).
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100)
}

/**
 * Apply a rate in basis points (1% = 100 bp) to an amount, rounding half away
 * from zero. Rates as integers too, so a 2.9% fee is 290, never 0.029.
 */
export function applyBasisPoints(cents: Cents, basisPoints: number): Cents {
  if (!isCents(cents) || !Number.isInteger(basisPoints)) throw new Error('integer inputs only')
  const product = cents * basisPoints
  if (!Number.isSafeInteger(product)) throw new Error('amount too large to apply a rate to')
  const q = Math.trunc(product / 10000)
  const r = product % 10000
  if (Math.abs(r) * 2 >= 10000) return q + Math.sign(product)
  return q
}

/**
 * Split an amount into `parts` shares that add back up exactly. The remainder
 * cents go to the first shares, one each, so 100 split 3 ways is 34, 33, 33.
 */
export function splitCents(cents: Cents, parts: number): Cents[] {
  if (!isCents(cents) || !Number.isInteger(parts) || parts < 1) throw new Error('bad split')
  const sign = cents < 0 ? -1 : 1
  const abs = Math.abs(cents)
  const base = Math.trunc(abs / parts)
  let extra = abs - base * parts
  const out: Cents[] = []
  for (let i = 0; i < parts; i++) {
    out.push(sign * (base + (extra > 0 ? 1 : 0)))
    if (extra > 0) extra--
  }
  return out
}
