import { CONTACT_DEFAULT_TERMS, contactAddressText, contactHasAddress, contactNormalizeName, contactTidyName, type ContactAddress } from './names'

/**
 * COMBINING CONTACTS: two or more records that are one person or business
 * become one. The kept record's history stays put; the others are marked as
 * merged into it, and every name any of them was filed under becomes a name the
 * kept one is also known by, so a search for an old name still finds it.
 *
 * The person picks which record each detail comes from. With "save the details
 * I didn't pick in the notes" ticked (the default), nothing is lost: every
 * other value is written into the notes in plain words.
 */

export interface ContactFold {
  id: string
  name: string
  email: string | null
  phone: string | null
  mobile: string | null
  terms: string | null
  location: string | null
  className: string | null
  message: string | null
  notes: string | null
  filedUnder: string | null
  bill: ContactAddress | null
  ship: ContactAddress | null
  isCustomer: boolean
  isSupplier: boolean
  taxExempt: boolean
  taxExemptId: string | null
  alsoKnownAs: string[]
}

export type ContactCombineField =
  | 'name'
  | 'email'
  | 'phone'
  | 'mobile'
  | 'bill'
  | 'ship'
  | 'terms'
  | 'taxExempt'
  | 'className'
  | 'message'
  | 'filedUnder'
  | 'location'

export const CONTACT_COMBINE_FIELDS: ReadonlyArray<{ key: ContactCombineField; label: string }> = [
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'mobile', label: 'Mobile' },
  { key: 'bill', label: 'Billing address' },
  { key: 'ship', label: 'Shipping address' },
  { key: 'terms', label: 'Terms' },
  { key: 'taxExempt', label: 'Tax exempt' },
  { key: 'className', label: 'Class' },
  { key: 'message', label: 'Standing message on their invoices' },
  { key: 'filedUnder', label: 'Filed under' },
  { key: 'location', label: 'Location' }
]

export interface ContactCombinePicks {
  /** Which record (member id) each detail is taken from. */
  fields: Partial<Record<ContactCombineField, string>>
  /** 'all' joins every record's notes; a member id keeps that record's alone. */
  notes: string
}

export interface ContactCombineResult {
  name: string
  email: string | null
  phone: string | null
  mobile: string | null
  terms: string | null
  location: string | null
  className: string | null
  message: string | null
  notes: string | null
  filedUnder: string | null
  bill: ContactAddress | null
  ship: ContactAddress | null
  isCustomer: boolean
  isSupplier: boolean
  taxExempt: boolean
  taxExemptId: string | null
  alsoKnownAs: string[]
  /** What was written into the notes because it had no slot. */
  addedToNotes: string[]
}

const blank = (s: string | null | undefined): boolean => !s || !String(s).trim()
const digits = (s: string | null): string => String(s ?? '').replace(/\D/g, '')
const isDefaultTerms = (t: string | null): boolean => blank(t) || contactNormalizeName(t) === contactNormalizeName(CONTACT_DEFAULT_TERMS)
const sameAddress = (a: ContactAddress, b: ContactAddress): boolean => contactNormalizeName(contactAddressText(a)) === contactNormalizeName(contactAddressText(b))

/** One detail as a line of text, or null where the record has none. */
export function contactCombineValue(c: ContactFold, field: ContactCombineField): string | null {
  const t = (v: string | null): string | null => (blank(v) ? null : String(v).trim())
  switch (field) {
    case 'name':
      return t(c.name)
    case 'bill':
      return contactHasAddress(c.bill) ? contactAddressText(c.bill) : null
    case 'ship':
      return contactHasAddress(c.ship) ? contactAddressText(c.ship) : null
    case 'taxExempt':
      return c.taxExempt ? `Tax exempt${c.taxExemptId ? ` (${c.taxExemptId})` : ''}` : null
    default:
      return t(c[field])
  }
}

/**
 * What the combine window starts with: each detail from the first record that
 * has one, the kept record first. Default terms count as no terms, so a
 * record's agreed terms are not lost to them. Every note is kept.
 */
export function contactDefaultCombinePicks(ordered: ContactFold[], keepId: string | null): ContactCombinePicks {
  const keeper = ordered.find((c) => c.id === keepId) ?? ordered[0]
  const list = keeper ? [keeper, ...ordered.filter((c) => c.id !== keeper.id)] : ordered
  const fields: Partial<Record<ContactCombineField, string>> = {}
  for (const { key } of CONTACT_COMBINE_FIELDS) {
    if (key === 'name') continue
    const hit =
      key === 'terms'
        ? (list.find((c) => !isDefaultTerms(c.terms)) ?? list.find((c) => contactCombineValue(c, 'terms') !== null))
        : list.find((c) => contactCombineValue(c, key) !== null)
    if (hit) fields[key] = hit.id
  }
  if (keeper) fields.name = keeper.id
  return { fields, notes: 'all' }
}

/** A refusal in words, or null when the picks can be carried out. */
export function contactCombinePicksProblem(memberIds: string[], picks: ContactCombinePicks | null | undefined): string | null {
  if (!picks || typeof picks !== 'object' || !picks.fields || typeof picks.fields !== 'object') return 'Say which details to keep.'
  const ids = new Set(memberIds)
  if (!picks.fields.name || !ids.has(picks.fields.name)) return 'Pick which name the combined record keeps.'
  for (const [field, id] of Object.entries(picks.fields)) {
    if (!CONTACT_COMBINE_FIELDS.some((f) => f.key === field)) return `"${field}" is not a detail Combine knows.`
    if (id !== undefined && !ids.has(String(id))) return 'A detail was picked from a record that is not being combined.'
  }
  if (picks.notes !== 'all' && !ids.has(picks.notes)) return 'The notes were picked from a record that is not being combined.'
  return null
}

/** The combined record, from the picks. */
export function contactCombine(all: ContactFold[], picks: ContactCombinePicks, opts: { leftoversToNotes: boolean }): ContactCombineResult {
  const byId = new Map(all.map((c) => [c.id, c]))
  const from = (field: ContactCombineField): ContactFold | null => {
    const id = picks.fields[field]
    return id ? (byId.get(id) ?? null) : null
  }
  const text = (field: 'email' | 'phone' | 'mobile' | 'terms' | 'location' | 'className' | 'message' | 'filedUnder'): string | null => {
    const c = from(field)
    return c ? contactCombineValue(c, field) : null
  }
  const name = contactTidyName(from('name')?.name ?? '')
  const email = text('email')
  const phone = text('phone')
  const mobile = text('mobile')
  const terms = text('terms')
  const location = text('location')
  const className = text('className')
  const message = text('message')
  const filedUnder = text('filedUnder')
  const billFrom = from('bill')
  const shipFrom = from('ship')
  const bill = billFrom && contactHasAddress(billFrom.bill) ? billFrom.bill : null
  const ship = shipFrom && contactHasAddress(shipFrom.ship) ? shipFrom.ship : null
  const taxFrom = from('taxExempt')
  const taxExempt = !!taxFrom?.taxExempt
  const taxExemptId = taxExempt ? (taxFrom?.taxExemptId ?? null) : null

  const addedToNotes: string[] = []
  if (opts.leftoversToNotes) {
    const add = (line: string): void => {
      if (!addedToNotes.includes(line)) addedToNotes.push(line)
    }
    const differs = (kept: string | null, v: string | null): boolean => !blank(v) && contactNormalizeName(v) !== contactNormalizeName(kept ?? '')
    const keptNumbers = [phone, mobile].filter((n) => !blank(n)).map((n) => digits(n))
    const seenNumbers: string[] = []
    const keptAddresses = [bill, ship].filter(contactHasAddress)
    const seenAddresses: ContactAddress[] = []
    for (const c of all) {
      if (differs(email, c.email)) add(`Also emailed at ${c.email!.trim()}`)
      for (const n of [c.phone, c.mobile]) {
        if (blank(n)) continue
        const d = digits(n)
        if (keptNumbers.includes(d) || seenNumbers.includes(d)) continue
        seenNumbers.push(d)
        add(`Also reached on ${String(n).trim()}`)
      }
      for (const a of [c.bill, c.ship]) {
        if (!contactHasAddress(a)) continue
        if (keptAddresses.some((k) => sameAddress(a, k)) || seenAddresses.some((k) => sameAddress(a, k))) continue
        seenAddresses.push(a)
        add(`Another address on file: ${contactAddressText(a)}`)
      }
      if (!isDefaultTerms(c.terms) && differs(terms, c.terms)) add(`Was also on ${c.terms!.trim()} terms`)
      if (c.taxExempt && !taxExempt) add(`Was marked tax exempt${c.taxExemptId ? ` (${c.taxExemptId})` : ''}`)
      if (differs(location, c.location)) add(`Also sold from ${c.location!.trim()}`)
      if (differs(className, c.className)) add(`Also in the class ${c.className!.trim()}`)
      if (differs(message, c.message)) add(`Its other standing message: ${c.message!.trim()}`)
      if (differs(filedUnder, c.filedUnder)) add(`Also filed under ${c.filedUnder!.trim()}`)
    }
  }

  const noteParts: string[] = []
  const notesFrom = picks.notes === 'all' ? all : [byId.get(picks.notes)].filter((c): c is ContactFold => !!c)
  for (const c of notesFrom) if (!blank(c.notes) && !noteParts.includes(c.notes!.trim())) noteParts.push(c.notes!.trim())
  for (const line of addedToNotes) if (!noteParts.includes(line)) noteParts.push(line)

  const aliases: string[] = []
  const pushAlias = (n: string): void => {
    const t = contactTidyName(n)
    if (!t || contactNormalizeName(t) === contactNormalizeName(name)) return
    if (aliases.some((a) => contactNormalizeName(a) === contactNormalizeName(t))) return
    aliases.push(t)
  }
  for (const c of all) {
    pushAlias(c.name)
    for (const a of c.alsoKnownAs) pushAlias(a)
  }

  return {
    name,
    email,
    phone,
    mobile,
    terms,
    location,
    className,
    message,
    notes: noteParts.length ? noteParts.join('\n') : null,
    filedUnder,
    bill,
    ship,
    isCustomer: all.some((c) => c.isCustomer),
    isSupplier: all.some((c) => c.isSupplier),
    taxExempt,
    taxExemptId,
    alsoKnownAs: aliases,
    addedToNotes
  }
}
