import { contactHasAddress, type ContactAddress } from './names'

/**
 * CONTACTS FROM A SPREADSHEET (CSV or tab-separated, as exported by an
 * accounting package or typed by hand).
 *
 * The rule that governs this file: never guess. Each cell is either recognised
 * exactly or kept as written with a warning. A row is never dropped for being
 * odd; an address that cannot be split is kept whole in the first street line,
 * because a wrong city looks right until a parcel goes missing.
 */

/** Split delimited text into a grid (RFC 4180 quoting; quoted cells may hold new lines). Tab wins when the first line has one. */
export function contactParseGrid(text: string): string[][] {
  const body = String(text ?? '').replace(/^\uFEFF/, '')
  let delimiter = ','
  for (const line of body.split(/\r?\n/)) {
    if (!line.trim()) continue
    delimiter = line.includes('\t') ? '\t' : ','
    break
  }
  const grid: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endCell = (): void => {
    row.push(cell)
    cell = ''
  }
  const endRow = (): void => {
    endCell()
    grid.push(row)
    row = []
  }
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
      continue
    }
    if (ch === '"' && cell === '') quoted = true
    else if (ch === delimiter) endCell()
    else if (ch === '\r') {
      if (body[i + 1] === '\n') i++
      endRow()
    } else if (ch === '\n') endRow()
    else cell += ch
  }
  if (cell !== '' || row.length > 0) endRow()
  return grid
}

/** Trim and squeeze every run of whitespace (non-breaking spaces too) to one space. */
export function contactCollapse(v: string | undefined | null): string {
  return (v ?? '').replace(/\s+/g, ' ').trim()
}

export type ContactSheetField =
  | 'name'
  | 'fullName'
  | 'company'
  | 'phones'
  | 'email'
  | 'billAddr'
  | 'shipAddr'
  | 'fullAddr'
  | 'street'
  | 'city'
  | 'state'
  | 'zip'
  | 'country'
  | 'label'
  | 'terms'
  | 'notes'

/**
 * Which header means which field, IN ORDER: the first matcher a header passes
 * claims it, and each field is claimed once. "Ship address" must be tried
 * before plain "address", and "Customer full name" (the display name) before
 * plain "Full name".
 */
const HEADER_MATCHERS: Array<{ field: ContactSheetField; test: (h: string) => boolean }> = [
  { field: 'shipAddr', test: (h) => h.includes('addr') && h.includes('ship') },
  { field: 'billAddr', test: (h) => h.includes('addr') && h.includes('bill') },
  { field: 'fullAddr', test: (h) => h.includes('addr') && h.includes('full') },
  { field: 'email', test: (h) => h.includes('email') || h.includes('e-mail') },
  { field: 'phones', test: (h) => h.includes('phone') || h.includes('mobile') || h.includes('tel') || h.includes('cell') },
  { field: 'street', test: (h) => h.includes('street') || h.includes('addr') },
  { field: 'city', test: (h) => h.includes('city') || h.includes('town') },
  { field: 'state', test: (h) => h.includes('state') || h.includes('province') || h.includes('region') },
  { field: 'zip', test: (h) => h.includes('zip') || h.includes('postal') || h.includes('post code') || h.includes('postcode') },
  { field: 'country', test: (h) => h.includes('country') },
  { field: 'label', test: (h) => h.includes('label') || h.includes('filed') },
  { field: 'terms', test: (h) => h.includes('terms') },
  { field: 'notes', test: (h) => h.includes('note') || h.includes('memo') },
  { field: 'name', test: (h) => h.includes('customer') || h.includes('display name') || h.includes('vendor') || h.includes('supplier') || h.includes('business') },
  { field: 'company', test: (h) => h.includes('company') || h.includes('organi') },
  { field: 'fullName', test: (h) => h.includes('name') }
]

export type ContactColumnMap = Partial<Record<ContactSheetField, number>>

export function contactMapColumns(header: string[]): ContactColumnMap {
  const map: ContactColumnMap = {}
  header.forEach((raw, index) => {
    const h = String(raw ?? '').replace(/[*:]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
    if (!h) return
    for (const m of HEADER_MATCHERS) {
      if (map[m.field] !== undefined) continue
      if (m.test(h)) {
        map[m.field] = index
        return
      }
    }
  })
  // A hand-made sheet may only have "Name", or only "Company".
  if (map.name === undefined && map.fullName !== undefined) {
    map.name = map.fullName
    delete map.fullName
  } else if (map.name === undefined && map.company !== undefined) {
    map.name = map.company
    delete map.company
  }
  return map
}

/**
 * The header row, skipping any title rows above it. A header names at least two
 * fields and one of them is the name, so a report title ("Customer Contact
 * List") is not mistaken for it.
 */
export function contactFindHeaderRow(grid: string[][]): { index: number; columns: ContactColumnMap } | null {
  const limit = Math.min(grid.length, 25)
  for (let i = 0; i < limit; i++) {
    const columns = contactMapColumns(grid[i] ?? [])
    if (Object.keys(columns).length >= 2 && columns.name !== undefined) return { index: i, columns }
  }
  return null
}

export interface ContactSplitPhones {
  phone: string | null
  mobile: string | null
  /** Anything under a label with no slot, as "Fax: 555 0100". */
  other: string[]
}

const PHONE_LABELS: Record<string, 'phone' | 'mobile'> = {
  phone: 'phone',
  telephone: 'phone',
  primaryphone: 'phone',
  work: 'phone',
  workphone: 'phone',
  business: 'phone',
  businessphone: 'phone',
  mobile: 'mobile',
  cell: 'mobile',
  cellphone: 'mobile',
  mobilephone: 'mobile'
}

/** "Phone:(555) 010-0100 Mobile:(555) 010-0199" -> the two numbers, exactly as written (never reformatted). */
export function contactSplitPhones(raw: string): ContactSplitPhones {
  const text = contactCollapse(raw)
  const out: ContactSplitPhones = { phone: null, mobile: null, other: [] }
  if (!text) return out
  const labelRe = /([A-Za-z][A-Za-z .]{0,16}?)\s*:\s*/g
  const hits: Array<{ label: string; start: number; end: number }> = []
  let m: RegExpExecArray | null
  while ((m = labelRe.exec(text)) !== null) hits.push({ label: m[1]!, start: m.index, end: m.index + m[0].length })
  if (hits.length === 0) {
    if (/\d/.test(text)) out.phone = text
    else out.other.push(text)
    return out
  }
  hits.forEach((hit, i) => {
    const value = text.slice(hit.end, i + 1 < hits.length ? hits[i + 1]!.start : text.length).trim()
    if (!value) return
    const slot = PHONE_LABELS[hit.label.replace(/[^A-Za-z]/g, '').toLowerCase()]
    if (slot === 'phone' && !out.phone) out.phone = value
    else if (slot === 'mobile' && !out.mobile) out.mobile = value
    else out.other.push(`${hit.label.trim()}: ${value}`)
  })
  return out
}

/** Digits only, so two spellings of one number compare equal. */
export function contactPhoneDigits(v: string | null | undefined): string {
  return (v ?? '').replace(/\D/g, '')
}

const EMAIL_SHAPE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/

export function contactIsEmail(v: string | null | undefined): boolean {
  return EMAIL_SHAPE.test(String(v ?? '').trim())
}

/** The first address wins; the rest are reported, never silently dropped. */
export function contactSplitEmails(raw: string): { email: string | null; extras: string[]; rejected: string[] } {
  const out = { email: null as string | null, extras: [] as string[], rejected: [] as string[] }
  const text = contactCollapse(raw)
  if (!text) return out
  for (const token of text.split(/[,;\s]+/)) {
    if (!token) continue
    if (EMAIL_SHAPE.test(token)) {
      if (!out.email) out.email = token
      else out.extras.push(token)
    } else out.rejected.push(token)
  }
  return out
}

const COUNTRY_ALIASES: Array<[string, string]> = [
  ['united states of america', 'United States'],
  ['united states', 'United States'],
  ['u.s.a.', 'United States'],
  ['u.s.', 'United States'],
  ['usa', 'United States'],
  ['us', 'United States'],
  ['united kingdom', 'United Kingdom'],
  ['great britain', 'United Kingdom'],
  ['england', 'United Kingdom'],
  ['scotland', 'United Kingdom'],
  ['wales', 'United Kingdom'],
  ['u.k.', 'United Kingdom'],
  ['uk', 'United Kingdom'],
  ['canada', 'Canada'],
  ['mexico', 'Mexico'],
  ['australia', 'Australia'],
  ['new zealand', 'New Zealand'],
  ['ireland', 'Ireland'],
  ['germany', 'Germany'],
  ['france', 'France'],
  ['netherlands', 'Netherlands'],
  ['spain', 'Spain'],
  ['italy', 'Italy'],
  ['japan', 'Japan'],
  ['south korea', 'South Korea'],
  ['korea', 'South Korea'],
  ['china', 'China'],
  ['hong kong', 'Hong Kong'],
  ['taiwan', 'Taiwan'],
  ['singapore', 'Singapore'],
  ['philippines', 'Philippines'],
  ['india', 'India'],
  ['brazil', 'Brazil']
]
const COUNTRIES = [...COUNTRY_ALIASES].sort((a, b) => b[0].length - a[0].length)

export const CONTACT_US_STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT',
  delaware: 'DE', 'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL',
  indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD',
  massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT',
  nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY',
  'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA',
  'puerto rico': 'PR', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN',
  texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV',
  wisconsin: 'WI', wyoming: 'WY'
}
const STATE_NAMES = Object.keys(CONTACT_US_STATES).sort((a, b) => b.length - a.length)

const emptyAddress = (): ContactAddress => ({ line1: null, line2: null, city: null, region: null, postalCode: null, country: null })

function stripCountry(line: string): { rest: string; country: string | null } {
  const low = line.toLowerCase()
  for (const [alias, canonical] of COUNTRIES) {
    if (!low.endsWith(alias)) continue
    const cut = line.length - alias.length
    if (cut > 0 && /[A-Za-z0-9]/.test(line[cut - 1]!)) continue
    return { rest: line.slice(0, cut).replace(/[\s,.]+$/, ''), country: canonical }
  }
  return { rest: line, country: null }
}

function parseCityStateZip(line: string): { city: string; region: string | null; postalCode: string } | null {
  const zip = /(?:^|[\s,])(\d{5}(?:-\d{4})?)$/.exec(line)
  if (!zip) return null
  const head = line.slice(0, line.length - zip[1]!.length).replace(/[\s,.]+$/, '')
  if (!head) return { city: '', region: null, postalCode: zip[1]! }
  const abbrev = /^(.*?)[\s,]+([A-Za-z]{2})$/.exec(head)
  if (abbrev && !/\d$/.test(abbrev[1]!)) return { city: abbrev[1]!.replace(/[\s,.]+$/, ''), region: abbrev[2]!.toUpperCase(), postalCode: zip[1]! }
  const low = head.toLowerCase()
  for (const name of STATE_NAMES) {
    if (!low.endsWith(name)) continue
    const cut = head.length - name.length
    if (cut > 0 && /[A-Za-z]/.test(head[cut - 1]!)) continue
    return { city: head.slice(0, cut).replace(/[\s,.]+$/, ''), region: CONTACT_US_STATES[name]!, postalCode: zip[1]! }
  }
  return { city: head, region: null, postalCode: zip[1]! }
}

/**
 * A written address block -> its parts. Only the last line's "City ST ZIP" is
 * taken as structure (and a known country after it). Everything else stays as
 * written, with a warning when a part could not be placed.
 */
export function contactParseAddress(raw: string): { address: ContactAddress | null; warnings: string[] } {
  const warnings: string[] = []
  const lines = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(contactCollapse)
    .filter((l) => l !== '')
  if (lines.length === 0) return { address: null, warnings }
  let country: string | null = null
  const stripped = stripCountry(lines[lines.length - 1]!)
  if (stripped.country) {
    country = stripped.country
    if (stripped.rest) lines[lines.length - 1] = stripped.rest
    else lines.pop()
  }
  if (lines.length === 0) return { address: { ...emptyAddress(), country }, warnings }
  const placed = parseCityStateZip(lines[lines.length - 1]!)
  if (!placed) {
    warnings.push('no city, state or ZIP was recognised, so the address was kept exactly as written')
    return { address: { ...emptyAddress(), line1: lines[0]!, line2: lines.slice(1).join(', ') || null, country }, warnings }
  }
  const street = lines.slice(0, -1)
  if (street.length === 0) {
    if (placed.city) warnings.push('the whole address was on one line, so the street and the city were not separated')
    return { address: { line1: placed.city || null, line2: null, city: null, region: placed.region, postalCode: placed.postalCode, country }, warnings }
  }
  if (!placed.region) warnings.push('the state was not recognised, so only the ZIP was filed')
  return {
    address: { line1: street[0]!, line2: street.slice(1).join(', ') || null, city: placed.city || null, region: placed.region, postalCode: placed.postalCode, country },
    warnings
  }
}

/** A state cell: two letters, or a spelled-out US state. */
export function contactParseState(raw: string): string | null {
  const text = contactCollapse(raw)
  if (!text) return null
  if (/^[A-Za-z]{2}$/.test(text)) return text.toUpperCase()
  return CONTACT_US_STATES[text.toLowerCase()] ?? text
}

/** A ZIP cell. A spreadsheet drops the leading zero of a numeric ZIP; that is put back, with a warning. */
export function contactParseZip(raw: string): { postalCode: string | null; warning: string | null } {
  const text = contactCollapse(raw)
  if (!text) return { postalCode: null, warning: null }
  if (/^\d{5}(-\d{4})?$/.test(text)) return { postalCode: text, warning: null }
  if (/^\d{3,4}$/.test(text)) {
    const padded = text.padStart(5, '0')
    return { postalCode: padded, warning: `the ZIP was ${text.length} digits, so it was read as ${padded}` }
  }
  return { postalCode: text, warning: null }
}

export interface ContactSheetRow {
  /** 1-based row in the sheet. */
  row: number
  name: string
  company: string | null
  email: string | null
  phone: string | null
  mobile: string | null
  bill: ContactAddress | null
  ship: ContactAddress | null
  filedUnder: string | null
  terms: string | null
  notes: string | null
  warnings: string[]
}

export interface ContactSkippedRow {
  row: number
  label: string
  reason: string
}

export interface ContactSheet {
  contacts: ContactSheetRow[]
  skipped: ContactSkippedRow[]
  rowsSeen: number
  error: string | null
}

/** The whole sheet in one pure pass. `kind` only changes what a bare name row means. */
export function contactParseSheet(grid: string[][], kind: 'customers' | 'suppliers' = 'customers'): ContactSheet {
  const header = contactFindHeaderRow(grid)
  if (!header) {
    return {
      contacts: [],
      skipped: [],
      rowsSeen: 0,
      error: 'No header row was found. The sheet needs column titles: at least a name column and one more, such as email, phone or address.'
    }
  }
  const cols = header.columns
  const contacts: ContactSheetRow[] = []
  const skipped: ContactSkippedRow[] = []
  const seen = new Map<string, number>()
  let rowsSeen = 0
  for (let i = header.index + 1; i < grid.length; i++) {
    const cells = grid[i] ?? []
    const rowNumber = i + 1
    const at = (f: ContactSheetField): string => {
      const index = cols[f]
      return index === undefined ? '' : (cells[index] ?? '')
    }
    if (cells.every((c) => contactCollapse(c) === '')) continue
    rowsSeen++
    const name = contactCollapse(at('name') || at('fullName'))
    if (!name) {
      skipped.push({ row: rowNumber, label: contactCollapse(at('company') || at('email')), reason: 'no name in the row' })
      continue
    }
    if (name.length > 200) {
      skipped.push({ row: rowNumber, label: name.slice(0, 60), reason: `that name is ${name.length} characters, longer than a contact name may be` })
      continue
    }
    const warnings: string[] = []
    const phones = contactSplitPhones(at('phones'))
    const emails = contactSplitEmails(at('email'))
    if (emails.extras.length) warnings.push(`${emails.extras.length} more email address${emails.extras.length === 1 ? ' was' : 'es were'} in the cell and not imported`)
    if (emails.rejected.length && !emails.email) warnings.push('the email cell did not hold an address, so no email was imported')
    for (const o of phones.other) warnings.push(`not imported: ${o}`)

    let bill: ContactAddress | null = null
    const hasParts = cols.city !== undefined || cols.state !== undefined || cols.zip !== undefined
    if (cols.billAddr !== undefined) {
      const p = contactParseAddress(at('billAddr'))
      bill = p.address
      warnings.push(...p.warnings)
    }
    if (!bill && hasParts) {
      const zip = contactParseZip(at('zip'))
      if (zip.warning) warnings.push(zip.warning)
      const parts: ContactAddress = {
        line1: contactCollapse(at('street')) || null,
        line2: null,
        city: contactCollapse(at('city')) || null,
        region: contactParseState(at('state')),
        postalCode: zip.postalCode,
        country: contactCollapse(at('country')) || null
      }
      if (contactHasAddress(parts)) bill = parts
    }
    if (!bill) {
      const block = at('fullAddr') || (hasParts ? '' : at('street'))
      if (block) {
        const p = contactParseAddress(block)
        bill = p.address
        warnings.push(...p.warnings)
        if (bill && !bill.country && contactCollapse(at('country'))) bill.country = contactCollapse(at('country'))
      }
    }
    let ship: ContactAddress | null = null
    if (cols.shipAddr !== undefined) {
      const p = contactParseAddress(at('shipAddr'))
      ship = p.address
    }
    if (!bill && ship) {
      bill = ship
      warnings.push('there was no billing address, so the shipping address was used for it too')
    }
    const filedUnder = contactCollapse(at('label')) || null
    const terms = contactCollapse(at('terms')) || null
    const notes = String(at('notes') ?? '').trim() || null
    const company = contactCollapse(at('company')) || null
    const hasDetail = !!(emails.email || phones.phone || phones.mobile || phones.other.length || bill || ship || filedUnder || notes || company)
    // A customer with nothing beside the name is not a contact (and catches a
    // report's printed footer). A supplier with only a name still is one.
    if (!hasDetail && kind === 'customers') {
      skipped.push({ row: rowNumber, label: name, reason: 'no email, phone or address, so nothing to import' })
      continue
    }
    const key = name.toLowerCase()
    const earlier = seen.get(key)
    if (earlier !== undefined) {
      skipped.push({ row: rowNumber, label: name, reason: `the same name is already on row ${earlier}` })
      continue
    }
    seen.set(key, rowNumber)
    let mobile = phones.mobile
    const phone = phones.phone ?? phones.mobile
    if (mobile && phone && contactPhoneDigits(mobile) === contactPhoneDigits(phone)) mobile = null
    contacts.push({ row: rowNumber, name, company, email: emails.email, phone, mobile, bill, ship, filedUnder, terms, notes, warnings })
  }
  return { contacts, skipped, rowsSeen, error: null }
}

export interface ContactImportResult {
  source: string
  kind: 'customers' | 'suppliers'
  rowsSeen: number
  added: number
  updated: number
  unchanged: number
  skipped: ContactSkippedRow[]
  notes: Array<{ row: number; name: string; note: string }>
}

export function contactImportSummary(r: Pick<ContactImportResult, 'added' | 'updated' | 'unchanged' | 'skipped'>): string {
  const parts: string[] = []
  if (r.added) parts.push(`${r.added} added`)
  if (r.updated) parts.push(`${r.updated} updated`)
  if (r.unchanged) parts.push(`${r.unchanged} already up to date`)
  if (r.skipped.length) parts.push(`${r.skipped.length} skipped`)
  return parts.length ? parts.join(', ') + '.' : 'Nothing to import.'
}
