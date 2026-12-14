/**
 * Contact names and searching. A contact is one record for a customer, a
 * supplier, or both. Names compare with case, spacing, accents, quotes and
 * apostrophes folded away, so "O'Brien  Cards" and "obrien cards" are one name.
 */

/** One spelling for comparing names. */
export function contactNormalizeName(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘`´']/g, '')
    .replace(/["“”«»]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** A name as typed, tidied: outer quotes and stray spaces gone. */
export function contactTidyName(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/["“”«»]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Two names the lists treat as the same (case and spacing aside). */
export function contactSameName(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (s: string | null | undefined): string => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
  return norm(a) === norm(b)
}

/**
 * The names a record is also known by after a rename: the old name added once,
 * the new name taken out. A change of capitals only is not a rename.
 */
export function contactAliasesAfterRename(oldName: string, newName: string, aliases: readonly string[]): string[] {
  const kept = aliases.filter((a) => a.trim() !== '' && !contactSameName(a, newName))
  if (contactSameName(oldName, newName) || !oldName.trim()) return kept
  if (kept.some((a) => contactSameName(a, oldName))) return kept
  return [...kept, oldName.trim()]
}

export function contactNameTakenMessage(name: string): string {
  return `Another contact is already called "${name.trim()}". To make them one, tick both on the list and press Combine.`
}

/** Lower case, every run of punctuation or spacing one space, apostrophes dropped. */
export function contactFoldText(s: string | null | undefined): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9@.]+/g, ' ')
    .trim()
}

export function contactSearchWords(query: string): string[] {
  return contactFoldText(query)
    .split(' ')
    .map((w) => w.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean)
}

export interface ContactSearchable {
  name: string
  email?: string | null
  phone?: string | null
  mobile?: string | null
  alsoKnownAs?: readonly string[] | null
  filedUnder?: string | null
}

/**
 * Does this contact match what was typed? Every typed word appears somewhere in
 * the name (any order, punctuation ignored), or in a name it is also known by,
 * or the whole query is in the email or filing label, or the digits typed are
 * in a phone number. An empty query matches everybody.
 */
export function contactMatches(query: string, c: ContactSearchable): boolean {
  const raw = (query ?? '').trim().toLowerCase()
  if (!raw) return true
  const names = [c.name, ...(c.alsoKnownAs ?? [])]
  for (const n of names) if (String(n ?? '').toLowerCase().includes(raw)) return true
  for (const v of [c.email, c.filedUnder]) if (v && v.toLowerCase().includes(raw)) return true
  const digits = raw.replace(/\D/g, '')
  if (digits.length >= 4 && /^[\d\s().+-]+$/.test(raw)) {
    for (const p of [c.phone, c.mobile]) if (p && p.replace(/\D/g, '').includes(digits)) return true
  }
  const words = contactSearchWords(raw)
  if (!words.length) return false
  return names.some((n) => {
    const folded = contactFoldText(n)
    return words.every((w) => folded.includes(w))
  })
}

/** A rank for sorting matches: names that start with the query first. */
export function contactMatchRank(query: string, c: ContactSearchable): number {
  const q = contactFoldText(query)
  if (!q) return 0
  const n = contactFoldText(c.name)
  if (n === q) return 0
  if (n.startsWith(q)) return 1
  if (n.split(' ').some((w) => w.startsWith(q))) return 2
  return 3
}

/** Payment terms a contact can be on. The first is the default. */
export const CONTACT_TERMS = ['Due on receipt', 'Net 2', 'Net 15', 'Net 30', 'Net 60'] as const
export const CONTACT_DEFAULT_TERMS = CONTACT_TERMS[0]

/** Days until an invoice on these terms is due (0 for due on receipt, null when not recognised). */
export function contactTermsDays(terms: string | null | undefined): number | null {
  const t = String(terms ?? '').trim().toLowerCase()
  if (!t || t === 'due on receipt') return 0
  const m = /^net\s*(\d{1,3})$/.exec(t)
  return m ? Number(m[1]) : null
}

/** "Customer", "Supplier", "Customer and supplier", or "Contact". */
export function contactRoleWords(c: { isCustomer: boolean; isSupplier: boolean }): string {
  if (c.isCustomer && c.isSupplier) return 'Customer and supplier'
  if (c.isCustomer) return 'Customer'
  if (c.isSupplier) return 'Supplier'
  return 'Contact'
}

export interface ContactAddress {
  line1: string | null
  line2: string | null
  city: string | null
  region: string | null
  postalCode: string | null
  country: string | null
}

export function contactHasAddress(a: Partial<ContactAddress> | null | undefined): a is ContactAddress {
  return !!a && [a.line1, a.line2, a.city, a.region, a.postalCode, a.country].some((v) => !!v && String(v).trim() !== '')
}

/** One line: "12 Elm St, Suite 4, Springfield, IL 62701, United States". */
export function contactAddressText(a: Partial<ContactAddress> | null | undefined): string {
  if (!a) return ''
  const cityLine = [a.city, [a.region, a.postalCode].filter((v) => v && String(v).trim()).join(' ')].filter((v) => v && String(v).trim()).join(', ')
  return [a.line1, a.line2, cityLine, a.country]
    .map((v) => String(v ?? '').trim())
    .filter((v) => v !== '')
    .join(', ')
}

/** The address as printed lines (for a label or an invoice). */
export function contactAddressLines(a: Partial<ContactAddress> | null | undefined): string[] {
  if (!a) return []
  const cityLine = [a.city, [a.region, a.postalCode].filter((v) => v && String(v).trim()).join(' ')].filter((v) => v && String(v).trim()).join(', ')
  return [a.line1, a.line2, cityLine, a.country].map((v) => String(v ?? '').trim()).filter((v) => v !== '')
}
