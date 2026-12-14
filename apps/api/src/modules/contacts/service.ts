import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import {
  CONTACT_DEFAULT_TERMS,
  contactAliasesAfterRename,
  contactMatchRank,
  contactMatches,
  contactNameTakenMessage,
  contactNormalizeName,
  contactSameName,
  contactTidyName,
  type ContactAddress
} from '@cfo/domain'
import { contacts, type ContactShipTo, type OrgTx } from '@cfo/db'
import { HttpError, badRequest, notFound } from '../../platform/errors'
import { uuidOrNil } from '../../platform/validate'

/**
 * THE CONTACTS SERVICES: the one place other modules read and create
 * customers and suppliers. Each takes the route's (or job's) `tx`, already
 * scoped to one workspace. Callers do their own ctx.audit. See
 * modules/inventory/CONTRACT.md.
 */

export type ContactRole = 'customer' | 'supplier'

export interface ContactShipAddress extends ContactAddress {
  shipName: string | null
}

export interface Contact {
  id: string
  name: string
  isCustomer: boolean
  isSupplier: boolean
  email: string | null
  phone: string | null
  mobile: string | null
  terms: string
  taxExempt: boolean
  taxExemptId: string | null
  className: string | null
  location: string | null
  message: string | null
  notes: string | null
  filedUnder: string | null
  bill: ContactAddress
  ship: ContactShipAddress
  otherShipTos: ContactShipTo[]
  alsoKnownAs: string[]
  mergedInto: string | null
  active: boolean
  qboId: string | null
  createdAt: string
  updatedAt: string
}

/** What a picker or a list row needs. */
export interface ContactSummary {
  id: string
  name: string
  isCustomer: boolean
  isSupplier: boolean
  email: string | null
  phone: string | null
  terms: string
  taxExempt: boolean
  city: string | null
  region: string | null
  active: boolean
  alsoKnownAs: string[]
  filedUnder: string | null
}

type Row = typeof contacts.$inferSelect

export function toContact(r: Row): Contact {
  return {
    id: r.id,
    name: r.name,
    isCustomer: r.isCustomer,
    isSupplier: r.isSupplier,
    email: r.email,
    phone: r.phone,
    mobile: r.mobile,
    terms: r.terms,
    taxExempt: r.taxExempt,
    taxExemptId: r.taxExemptId,
    className: r.className,
    location: r.location,
    message: r.message,
    notes: r.notes,
    filedUnder: r.filedUnder,
    bill: { line1: r.billLine1, line2: r.billLine2, city: r.billCity, region: r.billRegion, postalCode: r.billPostalCode, country: r.billCountry },
    ship: { shipName: r.shipName, line1: r.shipLine1, line2: r.shipLine2, city: r.shipCity, region: r.shipRegion, postalCode: r.shipPostalCode, country: r.shipCountry },
    otherShipTos: r.otherShipTos ?? [],
    alsoKnownAs: r.alsoKnownAs ?? [],
    mergedInto: r.mergedInto,
    active: r.active,
    qboId: r.qboId,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString()
  }
}

export function toSummary(r: Pick<Row, 'id' | 'name' | 'isCustomer' | 'isSupplier' | 'email' | 'phone' | 'terms' | 'taxExempt' | 'billCity' | 'billRegion' | 'active' | 'alsoKnownAs' | 'filedUnder'>): ContactSummary {
  return {
    id: r.id,
    name: r.name,
    isCustomer: r.isCustomer,
    isSupplier: r.isSupplier,
    email: r.email,
    phone: r.phone,
    terms: r.terms,
    taxExempt: r.taxExempt,
    city: r.billCity,
    region: r.billRegion,
    active: r.active,
    alsoKnownAs: r.alsoKnownAs ?? [],
    filedUnder: r.filedUnder
  }
}

/**
 * One contact by id. A record merged into another answers with the record it
 * was merged into (followMerged, the default), so an id saved on an old order
 * still opens the right person. Throws 404 when there is none.
 */
export async function getContact(tx: OrgTx, id: string, opts: { followMerged?: boolean } = {}): Promise<Contact> {
  let current = uuidOrNil(id)
  for (let hop = 0; hop < 10; hop++) {
    const [row] = await tx.select().from(contacts).where(eq(contacts.id, current))
    if (!row) throw notFound('That contact')
    if (opts.followMerged === false || !row.mergedInto) return toContact(row)
    current = row.mergedInto
  }
  throw notFound('That contact')
}

/** Several contacts by id (merged ones followed), keyed by the id asked for. Missing ids are left out. */
export async function getContacts(tx: OrgTx, ids: string[]): Promise<Map<string, Contact>> {
  const out = new Map<string, Contact>()
  for (const id of [...new Set(ids)]) {
    try {
      out.set(id, await getContact(tx, id))
    } catch {
      /* left out */
    }
  }
  return out
}

export interface SearchContactsInput {
  /** What was typed: words in any order, an email, a phone number. Empty lists everybody. */
  q?: string | null
  /** Only customers, or only suppliers. Default both. */
  role?: ContactRole | null
  /** Retired contacts too (never merged-away ones). */
  includeRetired?: boolean
  limit?: number
}

/**
 * Find contacts the way the pickers and lists do: every word somewhere in the
 * name or a name it is also known by, or the email, filing label or phone.
 * Names that start with what was typed come first.
 */
export async function searchContacts(tx: OrgTx, input: SearchContactsInput = {}): Promise<ContactSummary[]> {
  const conds = [isNull(contacts.mergedInto)]
  if (!input.includeRetired) conds.push(eq(contacts.active, true))
  if (input.role === 'customer') conds.push(eq(contacts.isCustomer, true))
  if (input.role === 'supplier') conds.push(eq(contacts.isSupplier, true))
  const rows = await tx
    .select({
      id: contacts.id,
      name: contacts.name,
      isCustomer: contacts.isCustomer,
      isSupplier: contacts.isSupplier,
      email: contacts.email,
      phone: contacts.phone,
      mobile: contacts.mobile,
      terms: contacts.terms,
      taxExempt: contacts.taxExempt,
      billCity: contacts.billCity,
      billRegion: contacts.billRegion,
      active: contacts.active,
      alsoKnownAs: contacts.alsoKnownAs,
      filedUnder: contacts.filedUnder
    })
    .from(contacts)
    .where(and(...conds))
    .orderBy(asc(sql`lower(${contacts.name})`))
  const q = (input.q ?? '').trim()
  const limit = Math.max(1, Math.min(input.limit ?? 50, 5000))
  const hits = q ? rows.filter((r) => contactMatches(q, r)) : rows
  if (q) hits.sort((a, b) => contactMatchRank(q, a) - contactMatchRank(q, b) || a.name.localeCompare(b.name))
  return hits.slice(0, limit).map(toSummary)
}

/**
 * The active contact filed under this name (case, spacing, quotes and
 * apostrophes aside), if any. With `includeAliases`, also one that used to be
 * called that (a rename or a combine): how a name typed on an old order still
 * finds its record. Creating a contact checks names only, so a casual name
 * somebody was renamed away from can be given to somebody new.
 */
export async function findContactByName(tx: OrgTx, name: string, opts: { exceptId?: string; includeAliases?: boolean } = {}): Promise<Contact | null> {
  const n = contactNormalizeName(name)
  if (!n) return null
  const all = await tx
    .select({ id: contacts.id, name: contacts.name, alsoKnownAs: contacts.alsoKnownAs })
    .from(contacts)
    .where(and(eq(contacts.active, true), isNull(contacts.mergedInto)))
    .orderBy(asc(contacts.createdAt))
  const same = all.find((r) => r.id !== opts.exceptId && contactNormalizeName(r.name) === n)
  if (same) return getContact(tx, same.id)
  if (opts.includeAliases) {
    const alias = all.find((r) => r.id !== opts.exceptId && (r.alsoKnownAs ?? []).some((a) => contactNormalizeName(a) === n))
    if (alias) return getContact(tx, alias.id)
  }
  return null
}

export interface ContactInput {
  name: string
  isCustomer?: boolean
  isSupplier?: boolean
  email?: string | null
  phone?: string | null
  mobile?: string | null
  terms?: string | null
  taxExempt?: boolean
  taxExemptId?: string | null
  className?: string | null
  location?: string | null
  message?: string | null
  notes?: string | null
  filedUnder?: string | null
  bill?: Partial<ContactAddress> | null
  ship?: Partial<ContactShipAddress> | null
  otherShipTos?: Array<Partial<ContactShipTo>> | null
}

const clean = (v: string | null | undefined): string | null => {
  const t = String(v ?? '').trim()
  return t ? t : null
}

function addressColumns(input: ContactInput): Partial<typeof contacts.$inferInsert> {
  const out: Partial<typeof contacts.$inferInsert> = {}
  if (input.bill !== undefined) {
    const b = input.bill ?? {}
    Object.assign(out, {
      billLine1: clean(b.line1),
      billLine2: clean(b.line2),
      billCity: clean(b.city),
      billRegion: clean(b.region),
      billPostalCode: clean(b.postalCode),
      billCountry: clean(b.country)
    })
  }
  if (input.ship !== undefined) {
    const s = input.ship ?? {}
    Object.assign(out, {
      shipName: clean(s.shipName),
      shipLine1: clean(s.line1),
      shipLine2: clean(s.line2),
      shipCity: clean(s.city),
      shipRegion: clean(s.region),
      shipPostalCode: clean(s.postalCode),
      shipCountry: clean(s.country)
    })
  }
  if (input.otherShipTos !== undefined) {
    out.otherShipTos = (input.otherShipTos ?? [])
      .map((a) => ({
        shipName: clean(a.shipName),
        line1: clean(a.line1),
        line2: clean(a.line2),
        city: clean(a.city),
        region: clean(a.region),
        postalCode: clean(a.postalCode),
        country: clean(a.country)
      }))
      .filter((a) => Object.values(a).some((v) => v !== null))
  }
  return out
}

/** A name, tidied, or a 400 saying why it cannot be used. */
export function contactName(raw: string): string {
  const name = contactTidyName(raw)
  if (!name) throw badRequest('Give the contact a name.', 'name_required')
  if (name.length > 200) throw badRequest('That name is longer than 200 characters.', 'name_too_long')
  return name
}

/**
 * Create a customer and/or supplier. Refuses a name an active contact already
 * has (409 `contact_exists`, with `details.existingId`) so a picker can offer
 * the existing one instead of filing the same business twice.
 */
export async function createContact(tx: OrgTx, orgId: string, input: ContactInput): Promise<Contact> {
  const name = contactName(input.name)
  const existing = await findContactByName(tx, name)
  if (existing) throw new HttpError(409, 'contact_exists', contactNameTakenMessage(name), { existingId: existing.id, existingName: existing.name })
  const isCustomer = input.isCustomer ?? !input.isSupplier
  const isSupplier = input.isSupplier ?? false
  if (!isCustomer && !isSupplier) throw badRequest('A contact is a customer, a supplier, or both.', 'role_required')
  const [row] = await tx
    .insert(contacts)
    .values({
      orgId,
      name,
      isCustomer,
      isSupplier,
      email: clean(input.email),
      phone: clean(input.phone),
      mobile: clean(input.mobile),
      terms: clean(input.terms) ?? CONTACT_DEFAULT_TERMS,
      taxExempt: !!input.taxExempt,
      taxExemptId: input.taxExempt ? clean(input.taxExemptId) : null,
      className: clean(input.className),
      location: clean(input.location),
      message: clean(input.message),
      notes: clean(input.notes),
      filedUnder: clean(input.filedUnder),
      createdBy: sql`nullif(current_setting('app.user_id', true), '')::uuid`,
      ...addressColumns(input)
    })
    .returning()
  return toContact(row!)
}

/**
 * The contact for a name typed on an order: the one filed under it (or also
 * known by it), made a customer or supplier as asked; otherwise a new one.
 */
export async function ensureContact(tx: OrgTx, orgId: string, name: string, role: ContactRole): Promise<{ contact: Contact; created: boolean }> {
  const existing = await findContactByName(tx, name, { includeAliases: true })
  if (existing) {
    const flag = role === 'customer' ? { isCustomer: true } : { isSupplier: true }
    if ((role === 'customer' && !existing.isCustomer) || (role === 'supplier' && !existing.isSupplier)) {
      await tx.update(contacts).set({ ...flag, updatedAt: new Date() }).where(eq(contacts.id, existing.id))
      return { contact: { ...existing, ...flag }, created: false }
    }
    return { contact: existing, created: false }
  }
  return { contact: await createContact(tx, orgId, { name, isCustomer: role === 'customer', isSupplier: role === 'supplier' }), created: true }
}

/** Change a contact. A rename keeps the old name as a name it is also known by. */
export async function updateContact(tx: OrgTx, id: string, input: Partial<ContactInput>): Promise<{ before: Contact; after: Contact }> {
  const before = await getContact(tx, id, { followMerged: false })
  if (before.mergedInto) throw new HttpError(409, 'merged', 'That contact was combined into another. Open that one instead.')
  const set: Partial<typeof contacts.$inferInsert> = { updatedAt: new Date() }
  if (input.name !== undefined) {
    const name = contactName(input.name)
    if (!contactSameName(name, before.name)) {
      const clash = await findContactByName(tx, name, { exceptId: id })
      if (clash) throw new HttpError(409, 'contact_exists', contactNameTakenMessage(name), { existingId: clash.id, existingName: clash.name })
    }
    set.name = name
    set.alsoKnownAs = contactAliasesAfterRename(before.name, name, before.alsoKnownAs)
  }
  if (input.isCustomer !== undefined) set.isCustomer = input.isCustomer
  if (input.isSupplier !== undefined) set.isSupplier = input.isSupplier
  const isCustomer = input.isCustomer ?? before.isCustomer
  const isSupplier = input.isSupplier ?? before.isSupplier
  if (!isCustomer && !isSupplier) throw badRequest('A contact is a customer, a supplier, or both.', 'role_required')
  for (const k of ['email', 'phone', 'mobile', 'className', 'location', 'message', 'notes', 'filedUnder'] as const) {
    if (input[k] !== undefined) set[k] = clean(input[k])
  }
  if (input.terms !== undefined) set.terms = clean(input.terms) ?? CONTACT_DEFAULT_TERMS
  if (input.taxExempt !== undefined) set.taxExempt = !!input.taxExempt
  if (input.taxExemptId !== undefined) set.taxExemptId = clean(input.taxExemptId)
  if ((input.taxExempt ?? before.taxExempt) === false) set.taxExemptId = null
  Object.assign(set, addressColumns(input as ContactInput))
  const [row] = await tx.update(contacts).set(set).where(eq(contacts.id, id)).returning()
  return { before, after: toContact(row!) }
}

/** Take a contact off the lists (or bring one back). Its history stays. */
export async function setContactActive(tx: OrgTx, id: string, active: boolean): Promise<{ before: Contact; after: Contact }> {
  const before = await getContact(tx, id, { followMerged: false })
  if (before.mergedInto) throw new HttpError(409, 'merged', 'That contact was combined into another.')
  if (active) {
    const clash = await findContactByName(tx, before.name, { exceptId: id })
    if (clash) throw new HttpError(409, 'contact_exists', contactNameTakenMessage(before.name), { existingId: clash.id, existingName: clash.name })
  }
  const [row] = await tx
    .update(contacts)
    .set({ active, retiredAt: active ? null : new Date(), updatedAt: new Date() })
    .where(eq(contacts.id, id))
    .returning()
  return { before, after: toContact(row!) }
}

// ---------------------------------------------------------------------------
// Other modules' references to contacts (for Combine)
// ---------------------------------------------------------------------------

/**
 * How another module counts and moves its references to contacts. Register
 * one from the module's routes file: Combine shows the counts ("3 sales
 * orders") and calls `repoint` so every reference follows the kept record.
 */
export interface ContactReferences {
  /** Plural words for the screen: "sales orders". */
  label: string
  count: (tx: OrgTx, contactIds: string[]) => Promise<Map<string, number>>
  repoint: (tx: OrgTx, fromIds: string[], toId: string) => Promise<void>
}

const references: ContactReferences[] = []

export function registerContactReferences(ref: ContactReferences): void {
  if (!references.some((r) => r.label === ref.label)) references.push(ref)
}

export function contactReferences(): readonly ContactReferences[] {
  return references
}

/** Per contact, how many of each kind of record point at it. */
export async function countContactReferences(tx: OrgTx, ids: string[]): Promise<Map<string, Array<{ label: string; count: number }>>> {
  const out = new Map<string, Array<{ label: string; count: number }>>()
  for (const id of ids) out.set(id, [])
  for (const ref of references) {
    const counts = await ref.count(tx, ids)
    for (const id of ids) {
      const n = counts.get(id) ?? 0
      if (n) out.get(id)!.push({ label: ref.label, count: n })
    }
  }
  return out
}

/** Mark `fromIds` as merged into `toId` and move every registered reference across. */
export async function mergeContactRecords(tx: OrgTx, fromIds: string[], toId: string): Promise<void> {
  const ids = fromIds.filter((id) => id !== toId)
  if (!ids.length) return
  for (const ref of references) await ref.repoint(tx, ids, toId)
  await tx.update(contacts).set({ mergedInto: toId, active: false, retiredAt: new Date(), updatedAt: new Date() }).where(inArray(contacts.id, ids))
  // Anything merged into one of these earlier now points straight at the kept record.
  await tx.update(contacts).set({ mergedInto: toId }).where(inArray(contacts.mergedInto, ids))
}
