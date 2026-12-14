import { businessDateOf, businessStamp, instantFromWallClock } from '../time'
import { streamIsSuspiciouslyLong, streamRowInWindow } from './shows'
import { streamIsTeamName } from './teams'

/**
 * THE WHATNOT LEDGER: Whatnot's CSV of every money movement (sales, tips,
 * fees, payouts), each stamped with a wall-clock time and no show. Ported from
 * RM's shared financeStreaming.ts (classification, parsing, attribution) and
 * the importer in main/db/financeStreaming.ts (strict parse, repair,
 * quarantine). Money is integer cents throughout.
 *
 * THE GOVERNING RULE: a row's business day is its SHOW's day, never the
 * row's own date. A show from 9 PM to 2 AM earns most of its money after
 * midnight, and filing that by the row's date would move a quarter of the
 * business onto the wrong day.
 */

// ---------------------------------------------------------------------------
// Buckets
// ---------------------------------------------------------------------------

export type StreamLedgerBucket =
  | 'sale'
  | 'product_sale'
  | 'tip'
  | 'seller_bonus'
  | 'shipping_subsidy'
  | 'giveaway_shipping'
  | 'shipping_charge'
  | 'show_boost'
  | 'refund_shipping'
  | 'sale_reversal'
  | 'payout'
  | 'unclassified'

/** revenue adds to the top line, contra reduces it, expense is a cost of the show, ignored is not P&L. */
export type StreamLedgerTreatment = 'revenue' | 'contra' | 'expense' | 'ignored'

export interface StreamLedgerBucketDef {
  key: StreamLedgerBucket
  label: string
  treatment: StreamLedgerTreatment
  hint: string
}

export const STREAM_LEDGER_BUCKETS: readonly StreamLedgerBucketDef[] = [
  { key: 'sale', label: 'Break spots', treatment: 'revenue', hint: 'A spot in a break — one team, one buyer.' },
  { key: 'product_sale', label: 'Whole products', treatment: 'revenue', hint: 'A sealed box or case sold outright, off a listing rather than a break.' },
  { key: 'shipping_subsidy', label: 'Shipping subsidy', treatment: 'revenue', hint: "Whatnot's contribution toward postage." },
  { key: 'tip', label: 'Tips', treatment: 'revenue', hint: 'Viewer tips during a show.' },
  { key: 'seller_bonus', label: 'Seller bonus', treatment: 'revenue', hint: 'Platform bonus payments.' },
  { key: 'sale_reversal', label: 'Sales reversals', treatment: 'contra', hint: 'A refunded order — the only true reversal of revenue.' },
  { key: 'giveaway_shipping', label: 'Giveaway postage', treatment: 'expense', hint: 'What it cost to mail a giveaway won on stream. NOT a refund.' },
  { key: 'shipping_charge', label: 'Shipping charges', treatment: 'expense', hint: 'Postage Whatnot charged back to the seller.' },
  { key: 'refund_shipping', label: 'Refund postage', treatment: 'expense', hint: 'Postage cost on a refunded order.' },
  { key: 'show_boost', label: 'Show Boost', treatment: 'expense', hint: 'Paid promotion of a show.' },
  { key: 'payout', label: 'Payouts', treatment: 'ignored', hint: 'Transfer to the bank. Money moving, not money earned — excluded from the P&L.' },
  { key: 'unclassified', label: 'Unrecognised', treatment: 'revenue', hint: 'A message shape this version does not know. Counted at face value and flagged, never dropped.' }
]

const BUCKET_BY_KEY = new Map(STREAM_LEDGER_BUCKETS.map((b) => [b.key, b]))

export function streamBucketDef(bucket: string): StreamLedgerBucketDef {
  return BUCKET_BY_KEY.get(bucket as StreamLedgerBucket) ?? STREAM_LEDGER_BUCKETS[STREAM_LEDGER_BUCKETS.length - 1]!
}

export function streamIsLedgerBucket(v: unknown): v is StreamLedgerBucket {
  return typeof v === 'string' && BUCKET_BY_KEY.has(v as StreamLedgerBucket)
}

/** Bumped whenever the classification rules change; stored on each row so Re-attribute can find stale ones. */
export const STREAM_LEDGER_CLASSIFIER_VERSION = 1

/** A break marker in a listing title. The `=` is real: "BREAK #=7" turns up in exports. */
const RE_LEDGER_BREAK = /break\s*#?\s*=?\s*\d/i
/** A numbered lot at the END of a title ("… #12"): one pack of a box sold a pack at a time. */
const RE_TRAILING_LOT = /#\s*\d+\s*$/
const RE_EARNINGS_HEAD = /^Earnings for selling\s+(?:a|an|the)\s+/i

/** The product name out of a whole-product sale line; '' for anything else. */
export function streamProductSaleName(message: string): string {
  const msg = (message || '').trim()
  if (!RE_EARNINGS_HEAD.test(msg)) return ''
  return msg.replace(RE_EARNINGS_HEAD, '').replace(/\s+/g, ' ').trim()
}

/** The team a break spot was sold as: the tail after the LAST " - ", trailing punctuation off. */
export function streamSaleTeamName(message: string): string {
  const msg = message || ''
  const at = msg.lastIndexOf(' - ')
  if (at < 0) return ''
  return msg
    .slice(at + 3)
    .trim()
    .replace(/[)\]}.,;:]+$/, '')
    .trim()
}

/**
 * What a row is. First match wins, on the stable leading phrase of the
 * message, because Whatnot appends ids and titles that vary per row.
 *
 * A SALE is split in two: a break spot (carries a break number, a trailing
 * lot number, or ends in a team) and a whole product sold off a listing.
 * Erring toward a break spot is deliberate.
 */
export function streamClassifyLedgerRow(txnType: string, message: string, isTeamName: (s: string) => boolean = streamIsTeamName): StreamLedgerBucket {
  const type = (txnType || '').trim().toUpperCase()
  const msg = (message || '').trim()
  if (type === 'PAYOUT') return 'payout'
  if (type === 'TIP') return 'tip'
  if (type === 'SALES') {
    if (msg.startsWith('Earnings for selling')) {
      if (RE_LEDGER_BREAK.test(msg)) return 'sale'
      if (RE_TRAILING_LOT.test(msg)) return 'sale'
      const tail = streamSaleTeamName(msg)
      if (tail && isTeamName(tail)) return 'sale'
      return 'product_sale'
    }
    // Negative SALES rows are the postage for mailing a giveaway, not refunds.
    if (msg.startsWith('Charged deduction of') && msg.includes('for giveaway order')) return 'giveaway_shipping'
    return 'unclassified'
  }
  if (type === 'ADJUSTMENT') {
    if (msg === 'Shipping Subsidy') return 'shipping_subsidy'
    if (msg.startsWith('Whatnot platform charge for shipping adjustment')) return 'shipping_charge'
    if (msg.startsWith('Seller purchased Show Boost for')) return 'show_boost'
    if (msg.startsWith('Reversal of sales transaction for order refund')) return 'sale_reversal'
    if (msg.startsWith('Deduction for order refund shipping costs')) return 'refund_shipping'
    if (msg === 'Super Seller Bonus') return 'seller_bonus'
    return 'unclassified'
  }
  return 'unclassified'
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

const MONTHS: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 }

/** "Jul 17, 2026, 3:07:44 AM": non-padded day and hour, uppercase AM/PM. */
const LEDGER_DATE_RE = /^([A-Z][a-z]{2})\s+(\d{1,2}),\s*(\d{4}),\s*(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)$/

/**
 * A Whatnot timestamp as an ISO instant. The file carries no offset, so it is
 * read on the WORKSPACE's clock (the one the seller's account is set to).
 * Never `new Date(string)`, whose reading of this shape depends on the host.
 * Null for anything unrecognised: the row is quarantined, never guessed.
 */
export function streamParseLedgerDate(value: string, timeZone: string): string | null {
  const m = LEDGER_DATE_RE.exec((value || '').trim())
  if (!m) return null
  const month = MONTHS[m[1]!]
  if (month === undefined) return null
  const day = Number(m[2])
  const year = Number(m[3])
  let hour = Number(m[4]) % 12
  if (m[7] === 'PM') hour += 12
  const dim = new Date(Date.UTC(year, month, 0)).getUTCDate()
  if (day < 1 || day > dim) return null
  const ms = instantFromWallClock({ year, month, day, hour, minute: Number(m[5]), second: Number(m[6]) }, timeZone)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString()
}

/**
 * A money cell as integer cents. Both of Whatnot's formats: "-$4.15" and the
 * accounting "($4.15)" (with a trailing space). The parenthesis case is the
 * dangerous one: stripped carelessly it reads as +4.15. Null when unreadable.
 */
export function streamParseLedgerCents(value: string): number | null {
  const raw = (value || '').trim()
  if (!raw) return null
  const neg = raw.startsWith('-') || (raw.startsWith('(') && raw.endsWith(')'))
  const digits = raw.replace(/[^0-9.]/g, '')
  const m = /^(\d*)(?:\.(\d*))?$/.exec(digits)
  if (!m || !/[0-9]/.test(digits)) return null
  const whole = m[1] ? Number(m[1]) : 0
  const fracRaw = m[2] ?? ''
  if (fracRaw.length > 2 && /[1-9]/.test(fracRaw.slice(2))) {
    // More than cents: round half away from zero, as a person would.
    const exact = Number(`${m[1] || '0'}.${fracRaw}`)
    const cents = Math.round(exact * 100)
    return neg ? -cents : cents
  }
  const frac = Number((fracRaw + '00').slice(0, 2))
  if (!Number.isFinite(whole) || !Number.isFinite(frac)) return null
  const cents = whole * 100 + frac
  return neg ? -cents : cents
}

/**
 * The identity of a row, for de-duplicating overlapping uploads: SIX fields,
 * every one load-bearing (anything shorter collides on real exports). Status
 * and Completed Date are left out so a row moving from pending to completed
 * stays one row. The time is its wall-clock digits and the amount its cents,
 * so a change in how Whatnot FORMATS either does not make old rows look new.
 * Joined on the unit separator so field boundaries cannot be ambiguous.
 */
export function streamLedgerFingerprintSource(occurredAt: string, amountCents: number, listingId: string, orderId: string, message: string, txnType: string, timeZone: string): string {
  return [
    businessStamp(occurredAt, timeZone),
    String(Math.round(amountCents)),
    (listingId || '').trim(),
    (orderId || '').trim(),
    (message || '').trim(),
    (txnType || '').trim().toUpperCase()
  ].join('\u001F')
}

/** Break numbers are small; a four-figure answer from a bare pattern is a year. */
const MAX_BREAK_NUMBER = 999

/**
 * The break number on a sale, from any of the three layouts in real exports:
 * "… - Break #18 - Team", "Break 19: 4x … - Team", "[Break 1] … - Team".
 * "Break 11A" reads as 11.
 */
export function streamParseBreakNumber(message: string): number | null {
  const m = message || ''
  const bracketed = /[[({]\s*Break\s*#?\s*=?\s*(\d+)/i.exec(m)
  if (bracketed) return Number(bracketed[1])
  const trailing = /-\s*Break\s*#\s*=?\s*(\d+)/i.exec(m)
  if (trailing) return Number(trailing[1])
  const leading = /\bBreak\s+#?\s*=?\s*(\d+)\s*:/i.exec(m)
  if (leading) return Number(leading[1])
  const bare = /\bBreak\s*#?\s*=?\s*(\d+)/i.exec(m)
  if (bare) {
    const n = Number(bare[1])
    if (n >= 1 && n <= MAX_BREAK_NUMBER) return n
  }
  return null
}

// ---------------------------------------------------------------------------
// The CSV: strict first, repair second, quarantine third
// ---------------------------------------------------------------------------

export const STREAM_LEDGER_HEADER = ['Created Date', 'Amount', 'Listing ID', 'Order ID', 'Message', 'Status', 'Transaction Type', 'Completed Date'] as const
const COL_CREATED = 0
const COL_AMOUNT = 1
const COL_LISTING = 2
const COL_ORDER = 3
const COL_MESSAGE = 4
const COL_TYPE = 6
const FIELD_COUNT = STREAM_LEDGER_HEADER.length
/** How far a quoted field may reach for its closing quote before the line is handled alone. */
const MAX_RECORD_LINES = 32

type SplitResult = { kind: 'ok'; fields: string[] } | { kind: 'unterminated' } | { kind: 'malformed' }

/** Strict RFC 4180 for one record. Fails on anything not exactly to spec, which routes Whatnot's bad rows to the repair. */
function strictSplit(text: string): SplitResult {
  const out: string[] = []
  const n = text.length
  let i = 0
  for (;;) {
    let field = ''
    if (text[i] === '"') {
      i += 1
      for (;;) {
        if (i >= n) return { kind: 'unterminated' }
        const ch = text[i]
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"'
            i += 2
            continue
          }
          i += 1
          break
        }
        field += ch
        i += 1
      }
      if (i < n && text[i] !== ',') return { kind: 'malformed' }
    } else {
      while (i < n && text[i] !== ',') {
        if (text[i] === '"') return { kind: 'malformed' }
        field += text[i]
        i += 1
      }
    }
    out.push(field)
    if (i >= n) return { kind: 'ok', fields: out }
    i += 1
  }
}

/**
 * The anchored repair for Whatnot's unescaped quotes. The first four fields
 * and the last three can hold no quote or comma; only Message is free text.
 * Bind both ends and let a greedy middle take the rest.
 */
const ANCHOR = '(?:"[^"]*"|[^",]*)'
const REPAIR_RE = new RegExp(`^(${ANCHOR}),(${ANCHOR}),(${ANCHOR}),(${ANCHOR}),(.*),(${ANCHOR}),(${ANCHOR}),(${ANCHOR})$`)

function unquote(value: string): string {
  const v = value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value
  return v.replace(/""/g, '"')
}

function repairSplit(line: string): string[] | null {
  const m = REPAIR_RE.exec(line)
  if (!m) return null
  let message = m[5]!
  if (message.startsWith('"')) message = message.slice(1)
  if (message.endsWith('"')) message = message.slice(0, -1)
  message = message.replace(/""/g, '"')
  return [unquote(m[1]!), unquote(m[2]!), unquote(m[3]!), unquote(m[4]!), message, unquote(m[6]!), unquote(m[7]!), unquote(m[8]!)]
}

export interface StreamLedgerParsedRow {
  lineNumber: number
  fields: string[]
  repaired: boolean
}

export interface StreamLedgerQuarantineLine {
  lineNumber: number
  raw: string
  reason: string
}

export interface StreamLedgerParse {
  rows: StreamLedgerParsedRow[]
  quarantine: StreamLedgerQuarantineLine[]
  repaired: number
  /** Logical records after the header: rows + quarantine. */
  dataLines: number
  headerError: string | null
}

/**
 * Parse a ledger file: strictly, then the repair, then quarantine, in that
 * order, on either export format. A line is joined to the next only while a
 * quoted field is still open, so one bad line never swallows its neighbours.
 * Nothing is ever dropped: what cannot be read is kept, with the reason.
 */
export function streamParseLedgerCsv(text: string): StreamLedgerParse {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const lines = body.split('\n').map((l) => l.replace(/\r$/, ''))
  const out: StreamLedgerParse = { rows: [], quarantine: [], repaired: 0, dataLines: 0, headerError: null }
  const headerLine = lines[0] ?? ''
  if (!headerLine.trim()) {
    out.headerError = 'That file is empty.'
    return out
  }
  const header = strictSplit(headerLine)
  const names = header.kind === 'ok' ? header.fields.map((h) => h.trim()) : null
  let padColumns = 0
  if (names) {
    while (names.length - padColumns > FIELD_COUNT && names[names.length - 1 - padColumns] === '') padColumns += 1
  }
  const width = names ? names.length - padColumns : 0
  if (!names || width !== FIELD_COUNT || STREAM_LEDGER_HEADER.some((h, i) => names[i] !== h)) {
    out.headerError = `That does not look like a Whatnot ledger export. Expected the columns ${STREAM_LEDGER_HEADER.join(', ')} but the file starts with: ${headerLine.slice(0, 300)}`
    return out
  }
  // Padding comes off the raw line, and only off a line that does not already parse.
  const PAD_SUFFIX = padColumns > 0 ? new RegExp(`(?:,[ \\t]*){${padColumns}}$`) : null
  const unpadded = (line: string): string | null => {
    if (!PAD_SUFFIX) return null
    const stripped = line.replace(PAD_SUFFIX, '')
    return stripped === line ? null : stripped
  }

  let i = 1
  while (i < lines.length) {
    const raw = lines[i]!
    if (!raw.trim()) {
      i += 1
      continue
    }
    const lineNumber = i + 1
    out.dataLines += 1
    const raw2 = unpadded(raw) ?? raw
    const strict = strictSplit(raw2)
    if (strict.kind === 'ok' && strict.fields.length === FIELD_COUNT) {
      out.rows.push({ lineNumber, fields: strict.fields, repaired: false })
      i += 1
      continue
    }
    if (strict.kind === 'unterminated') {
      let joined = raw2
      let taken = 0
      let closed = false
      while (i + taken + 1 < lines.length && taken < MAX_RECORD_LINES) {
        taken += 1
        const next = lines[i + taken]!
        joined += `\n${unpadded(next) ?? next}`
        const again = strictSplit(joined)
        if (again.kind === 'ok') {
          if (again.fields.length === FIELD_COUNT) {
            out.rows.push({ lineNumber, fields: again.fields, repaired: false })
            i += taken + 1
            closed = true
          }
          break
        }
        if (again.kind !== 'unterminated') break
      }
      if (closed) continue
    }
    const fixed = repairSplit(raw2)
    if (fixed) {
      out.repaired += 1
      out.rows.push({ lineNumber, fields: fixed, repaired: true })
      i += 1
      continue
    }
    out.quarantine.push({
      lineNumber,
      raw,
      reason: strict.kind === 'ok' ? `Expected ${FIELD_COUNT} fields, found ${strict.fields.length}.` : 'The line is not valid CSV and the anchored repair did not match it.'
    })
    i += 1
  }
  return out
}

/** One parsed row, read: its instant, its cents, its bucket and break. */
export interface StreamLedgerStagedRow {
  lineNumber: number
  occurredAt: string
  instantMs: number
  amountCents: number
  listingId: string
  orderId: string
  message: string
  txnType: string
  bucket: StreamLedgerBucket
  breakNumber: number | null
  productName: string
  repaired: boolean
}

/** Read the cells of each row; a date or amount that cannot be read is quarantined with the cell named. */
export function streamStageLedgerRows(parsed: StreamLedgerParse, timeZone: string): { rows: StreamLedgerStagedRow[]; quarantine: StreamLedgerQuarantineLine[] } {
  const rows: StreamLedgerStagedRow[] = []
  const quarantine: StreamLedgerQuarantineLine[] = []
  for (const row of parsed.rows) {
    const createdRaw = row.fields[COL_CREATED] ?? ''
    const amountRaw = row.fields[COL_AMOUNT] ?? ''
    const occurredAt = streamParseLedgerDate(createdRaw, timeZone)
    if (!occurredAt) {
      quarantine.push({ lineNumber: row.lineNumber, raw: row.fields.join(','), reason: `Created Date could not be read: "${createdRaw}"` })
      continue
    }
    const amountCents = streamParseLedgerCents(amountRaw)
    if (amountCents === null) {
      quarantine.push({ lineNumber: row.lineNumber, raw: row.fields.join(','), reason: `Amount could not be read: "${amountRaw}"` })
      continue
    }
    const message = row.fields[COL_MESSAGE] ?? ''
    const txnType = row.fields[COL_TYPE] ?? ''
    const bucket = streamClassifyLedgerRow(txnType, message)
    rows.push({
      lineNumber: row.lineNumber,
      occurredAt,
      instantMs: Date.parse(occurredAt),
      amountCents,
      listingId: row.fields[COL_LISTING] ?? '',
      orderId: row.fields[COL_ORDER] ?? '',
      message,
      txnType,
      bucket,
      breakNumber: streamParseBreakNumber(message),
      productName: bucket === 'product_sale' ? streamProductSaleName(message) : '',
      repaired: row.repaired
    })
  }
  return { rows, quarantine }
}

// ---------------------------------------------------------------------------
// Attribution
// ---------------------------------------------------------------------------

/**
 * How a row found its day.
 *   in_window     its instant fell inside a show (the strong case)
 *   carried_back  a settlement row that landed after the show that caused it
 *   own_day       a whole product sold off a listing: there was never a show
 *   unattributed  nothing owns it, and the app says so ("Waiting for a show")
 */
export type StreamLedgerAttribution = 'in_window' | 'carried_back' | 'own_day' | 'unattributed'

/** A single show taking more than this share of an upload is almost certainly a forgotten End stream. */
export const STREAM_SESSION_VACUUM_SHARE = 0.4

/** A settlement row reaches back at most this far for its show. */
export const STREAM_CARRY_BACK_MAX_HOURS = 36

/** Whole products sold outside any show book to their own day. Break spots never do: that is a missing show. */
export function streamBooksToOwnDay(bucket: string): boolean {
  return bucket === 'product_sale'
}

/** Settlement rows attach to the show that most recently ended. Never sales (a missing show), never Show Boost (bought for the NEXT show). */
const CARRY_BACK = new Set<string>(['shipping_subsidy', 'shipping_charge', 'giveaway_shipping', 'refund_shipping', 'sale_reversal', 'seller_bonus', 'tip'])
export function streamCarryBackEligible(bucket: string): boolean {
  return CARRY_BACK.has(bucket)
}

export interface StreamWindow {
  id: string
  title: string
  streamDate: string
  startedAt: string
  endedAt: string | null
}

interface SortedWindow extends StreamWindow {
  startMs: number
}

/** Shows sorted by start, ready for matching. */
export function streamSortWindows<T extends StreamWindow>(windows: readonly T[]): Array<T & { startMs: number }> {
  return windows
    .map((w) => ({ ...w, startMs: Date.parse(w.startedAt) }))
    .filter((w) => !Number.isNaN(w.startMs))
    .sort((a, b) => a.startMs - b.startMs)
}

/** The one show containing this instant: the last to start at or before it, if its window holds it. */
export function streamMatchWindow<T extends SortedWindow>(sorted: readonly T[], instantMs: number): T | null {
  let lo = 0
  let hi = sorted.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (sorted[mid]!.startMs <= instantMs) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  if (found < 0) return null
  const s = sorted[found]!
  return streamRowInWindow(instantMs, s.startedAt, s.endedAt) ? s : null
}

/** The show a gap row settles against: the latest that ended at or before it, within 36 hours. */
export function streamFindCarryBack<T extends StreamWindow>(instantMs: number, windows: readonly T[]): T | null {
  let best: T | null = null
  let bestEnd = -Infinity
  for (const s of windows) {
    if (!s.endedAt) continue
    const end = Date.parse(s.endedAt)
    if (Number.isNaN(end) || end > instantMs) continue
    if (end > bestEnd) {
      bestEnd = end
      best = s
    }
  }
  if (!best) return null
  if (instantMs - bestEnd > STREAM_CARRY_BACK_MAX_HOURS * 3600_000) return null
  return best
}

export interface StreamRowAttribution<T> {
  session: T | null
  attribution: StreamLedgerAttribution
}

/**
 * The two passes, in order: inside a show's window wins; then a whole product
 * books to its own day; then a settlement row carries back. Payouts belong to
 * no show, ever.
 */
export function streamAttributeRow<T extends SortedWindow>(bucket: string, instantMs: number, sorted: readonly T[]): StreamRowAttribution<T> {
  if (bucket === 'payout' || Number.isNaN(instantMs)) return { session: null, attribution: 'unattributed' }
  const inWindow = streamMatchWindow(sorted, instantMs)
  if (inWindow) return { session: inWindow, attribution: 'in_window' }
  if (streamBooksToOwnDay(bucket)) return { session: null, attribution: 'own_day' }
  if (!streamCarryBackEligible(bucket)) return { session: null, attribution: 'unattributed' }
  const settled = streamFindCarryBack(instantMs, sorted)
  return settled ? { session: settled, attribution: 'carried_back' } : { session: null, attribution: 'unattributed' }
}

/** The day a row is filed under: its show's, its own (whole products), or none. */
export function streamRowDay(found: StreamRowAttribution<StreamWindow>, occurredAt: string, timeZone: string): string | null {
  if (found.session) return found.session.streamDate
  if (found.attribution === 'own_day') return businessDateOf(occurredAt, timeZone)
  return null
}

// ---------------------------------------------------------------------------
// What an upload has to say
// ---------------------------------------------------------------------------

export interface StreamImportStats {
  eligible: number
  perSession: Map<string, number>
  carriedBackRows: number
  carriedBackCents: number
  unattributedRows: number
  unattributedCents: number
  /** Business day (the row's own date) → rows and cents nothing owns. */
  unattributedByDay: Map<string, { rows: number; cents: number }>
  unclassified: number
  unclassifiedExample: string | null
}

export function streamEmptyImportStats(): StreamImportStats {
  return { eligible: 0, perSession: new Map(), carriedBackRows: 0, carriedBackCents: 0, unattributedRows: 0, unattributedCents: 0, unattributedByDay: new Map(), unclassified: 0, unclassifiedExample: null }
}

const usd = (cents: number): string => {
  const sign = cents < 0 ? '-' : ''
  return `${sign}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** "2026-07-26" → "Sun 26 Jul". */
export function streamShortDay(dayKey: string): string {
  const [y, m, d] = (dayKey || '').split('-').map(Number)
  if (!y || !m || !d) return dayKey
  const dt = new Date(Date.UTC(y, m - 1, d, 12))
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${DAYS[dt.getUTCDay()]} ${d} ${MON[m - 1]}`
}

/**
 * The things an upload must tell the person, most destructive first: a show
 * that swallowed the file (a forgotten End stream), unreadable lines,
 * unrecognised messages, money on days with no show, money outside the logged
 * hours, rows carried back, and rows repaired. One sentence each, with what to do.
 */
export function streamImportWarnings(stats: StreamImportStats, sessions: ReadonlyMap<string, StreamWindow>, rowsQuarantined: number, rowsRepaired: number): string[] {
  const warnings: string[] = []
  for (const [sessionId, count] of stats.perSession) {
    const session = sessions.get(sessionId)
    if (!session) continue
    const share = stats.eligible > 0 ? count / stats.eligible : 0
    const name = session.title.trim() || 'an untitled stream'
    if (share > STREAM_SESSION_VACUUM_SHARE && stats.eligible >= 10) {
      const tail = session.endedAt ? '' : ' It has no end time, so it runs to the end of time and will keep absorbing every later row.'
      warnings.push(`"${name}" (${session.streamDate}) absorbed ${count} of ${stats.eligible} rows (${Math.round(share * 100)}% of this import).${tail} Check its end time before trusting these day totals.`)
    } else if (!session.endedAt || streamIsSuspiciouslyLong(session)) {
      warnings.push(`"${name}" (${session.streamDate}) is ${session.endedAt ? 'longer than 12 hours' : 'still live with no end time'} and took ${count} rows. A forgotten "End stream" attributes money to the wrong show.`)
    }
  }
  if (rowsQuarantined > 0) {
    warnings.push(`${rowsQuarantined} line${rowsQuarantined === 1 ? '' : 's'} could not be read and ${rowsQuarantined === 1 ? 'was' : 'were'} quarantined. Every total below is incomplete until they are cleared — the raw lines are kept.`)
  }
  if (stats.unclassified > 0) {
    warnings.push(`${stats.unclassified} row${stats.unclassified === 1 ? '' : 's'} had an unrecognised message and ${stats.unclassified === 1 ? 'was' : 'were'} counted at face value: "${(stats.unclassifiedExample ?? '').slice(0, 90)}".`)
  }
  if (stats.unattributedRows > 0) {
    const logged = new Set<string>()
    for (const w of sessions.values()) if (w.streamDate) logged.add(w.streamDate)
    const missing: Array<[string, number]> = []
    const outside: Array<[string, number]> = []
    for (const [day, v] of stats.unattributedByDay) {
      if (!day) continue
      ;(logged.has(day) ? outside : missing).push([day, v.cents])
    }
    const byDay = (a: [string, number], b: [string, number]): number => (a[0] < b[0] ? -1 : 1)
    missing.sort(byDay)
    outside.sort(byDay)
    const phrase = (days: Array<[string, number]>): string => {
      const shown = days.slice(0, 5).map(([d]) => streamShortDay(d))
      const more = days.length - shown.length
      const list = shown.length === 1 ? shown[0]! : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
      return more > 0 ? `${list} (+${more} more)` : list
    }
    const sum = (days: Array<[string, number]>): number => days.reduce((a, [, c]) => a + c, 0)
    if (missing.length > 0) warnings.push(`${usd(sum(missing))} on ${phrase(missing)} has no show logged. Add ${missing.length === 1 ? 'it' : 'them'} in Streaming, then Re-attribute.`)
    if (outside.length > 0) warnings.push(`${usd(sum(outside))} on ${phrase(outside)} fell outside the logged hours. Add the second show, or widen the times.`)
    if (missing.length === 0 && outside.length === 0) warnings.push(`${usd(stats.unattributedCents)} is not inside any logged show.`)
  }
  if (stats.carriedBackRows > 0) {
    const n = stats.carriedBackRows
    warnings.push(`${n} late shipping and fee row${n === 1 ? '' : 's'} (${usd(stats.carriedBackCents)}) ${n === 1 ? 'was' : 'were'} counted on the show that caused ${n === 1 ? 'it' : 'them'}. Nothing to do.`)
  }
  if (rowsRepaired > 0) {
    warnings.push(`${rowsRepaired} line${rowsRepaired === 1 ? '' : 's'} ${rowsRepaired === 1 ? 'was' : 'were'} repaired — Whatnot writes titles with unescaped quotes. Nothing was lost.`)
  }
  return warnings
}

/** Where the uploads stand, in one sentence (no date). */
export function streamDescribeImports(s: { importCount: number; rowsImported: number; quarantined: number; withWarnings: number }): string {
  if (s.importCount === 0) return 'No ledger has been uploaded yet'
  const parts = [`${s.importCount.toLocaleString('en-US')} ${s.importCount === 1 ? 'upload' : 'uploads'}`, `${s.rowsImported.toLocaleString('en-US')} ${s.rowsImported === 1 ? 'row' : 'rows'}`]
  if (s.quarantined > 0) parts.push(`${s.quarantined.toLocaleString('en-US')} ${s.quarantined === 1 ? 'row' : 'rows'} could not be read`)
  if (s.withWarnings > 0) parts.push(`${s.withWarnings} with warnings`)
  return parts.join(' · ')
}
