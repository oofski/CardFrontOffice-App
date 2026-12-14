import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  CONTACT_DEFAULT_TERMS,
  contactCombine,
  contactCombinePicksProblem,
  contactDefaultCombinePicks,
  contactHasAddress,
  contactImportSummary,
  contactNormalizeName,
  contactParseGrid,
  contactParseSheet,
  contactPhoneDigits,
  type ContactCombinePicks,
  type ContactFold,
  type ContactImportResult
} from '@cfo/domain'
import { contactImports, contacts, type OrgTx } from '@cfo/db'
import type { OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { HttpError, badRequest } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import {
  countContactReferences,
  createContact,
  getContact,
  mergeContactRecords,
  searchContacts,
  setContactActive,
  toContact,
  updateContact,
  type Contact
} from './service'

/**
 * CONTACTS: one directory of customers and suppliers (a business can be both).
 * List and search, add and edit (addresses, ship-tos, terms, tax exempt,
 * notes), retire and restore, combine duplicates, import a spreadsheet.
 */

const FEATURE = 'contacts.directory' as const

const text = (max = 500) => z.string().trim().max(max).nullable().optional()
const address = z
  .object({ line1: text(200), line2: text(200), city: text(120), region: text(80), postalCode: text(40), country: text(80) })
  .partial()
const shipAddress = address.extend({ shipName: text(200) })

const contactBody = z.object({
  name: z.string().trim().min(1, 'Give the contact a name.').max(200),
  isCustomer: z.boolean().optional(),
  isSupplier: z.boolean().optional(),
  email: z.union([z.literal(''), z.email('That email address does not look right.')]).nullable().optional(),
  phone: text(60),
  mobile: text(60),
  terms: text(60),
  taxExempt: z.boolean().optional(),
  taxExemptId: text(80),
  className: text(120),
  location: text(120),
  message: text(1000),
  notes: text(5000),
  filedUnder: text(200),
  bill: address.nullable().optional(),
  ship: shipAddress.nullable().optional(),
  otherShipTos: z.array(shipAddress).max(50).nullable().optional()
})

const listQuery = z.object({
  q: z.string().max(200).optional(),
  role: z.enum(['customer', 'supplier', 'all']).optional(),
  status: z.enum(['active', 'retired', 'all']).optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional()
})

function auditView(c: Contact) {
  return {
    name: c.name,
    isCustomer: c.isCustomer,
    isSupplier: c.isSupplier,
    email: c.email,
    phone: c.phone,
    mobile: c.mobile,
    terms: c.terms,
    taxExempt: c.taxExempt,
    taxExemptId: c.taxExemptId,
    className: c.className,
    location: c.location,
    message: c.message,
    notes: c.notes,
    filedUnder: c.filedUnder,
    bill: c.bill,
    ship: c.ship,
    otherShipTos: c.otherShipTos,
    alsoKnownAs: c.alsoKnownAs,
    active: c.active
  }
}

function toFold(c: Contact): ContactFold {
  return {
    id: c.id,
    name: c.name,
    email: c.email,
    phone: c.phone,
    mobile: c.mobile,
    terms: c.terms,
    location: c.location,
    className: c.className,
    message: c.message,
    notes: c.notes,
    filedUnder: c.filedUnder,
    bill: contactHasAddress(c.bill) ? c.bill : null,
    ship: contactHasAddress(c.ship) ? c.ship : null,
    isCustomer: c.isCustomer,
    isSupplier: c.isSupplier,
    taxExempt: c.taxExempt,
    taxExemptId: c.taxExemptId,
    alsoKnownAs: c.alsoKnownAs
  }
}

const idList = (raw: string | undefined): string[] =>
  [...new Set(String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean))].map(uuidOrNil)

/** Load the records being combined, the one kept first: the one most records point at, else the oldest. */
async function loadCombine(ctx: { tx: OrgTx }, ids: string[], keepId?: string | null) {
  if (ids.length < 2) throw badRequest('Tick at least two contacts to combine.', 'need_two')
  if (ids.length > 20) throw badRequest('Combine at most 20 contacts at a time.', 'too_many')
  const members: Contact[] = []
  for (const id of ids) {
    const c = await getContact(ctx.tx, id, { followMerged: false })
    if (c.mergedInto) throw new HttpError(409, 'merged', `${c.name} was already combined into another contact.`)
    members.push(c)
  }
  const refs = await countContactReferences(ctx.tx, ids)
  const total = (id: string) => (refs.get(id) ?? []).reduce((n, r) => n + r.count, 0)
  const ordered = [...members].sort((a, b) => total(b.id) - total(a.id) || a.createdAt.localeCompare(b.createdAt))
  const keep = keepId && ids.includes(keepId) ? keepId : ordered[0]!.id
  return { members, refs, keep, ordered: [members.find((m) => m.id === keep)!, ...ordered.filter((m) => m.id !== keep)] }
}

export function registerContactsRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  r.route({
    method: 'GET',
    url: '/contacts',
    feature: FEATURE,
    permission: 'contacts.view',
    handler: async (ctx, req) => {
      const q = parse(listQuery, req.query)
      const status = q.status ?? 'active'
      const role = q.role === 'all' ? null : (q.role ?? null)
      let list = await searchContacts(ctx.tx, { q: q.q, role, includeRetired: status !== 'active', limit: q.limit ?? 5000 })
      if (status === 'retired') list = list.filter((c) => !c.active)
      const [counts] = await ctx.tx
        .select({
          customers: sql<number>`count(*) filter (where ${contacts.isCustomer} and ${contacts.active})::int`,
          suppliers: sql<number>`count(*) filter (where ${contacts.isSupplier} and ${contacts.active})::int`,
          active: sql<number>`count(*) filter (where ${contacts.active})::int`,
          retired: sql<number>`count(*) filter (where not ${contacts.active})::int`
        })
        .from(contacts)
        .where(isNull(contacts.mergedInto))
      return { contacts: list, counts: counts ?? { customers: 0, suppliers: 0, active: 0, retired: 0 } }
    }
  })

  r.route({
    method: 'GET',
    url: '/contacts/:contactId',
    feature: FEATURE,
    permission: 'contacts.view',
    handler: async (ctx, req) => {
      const { contactId } = req.params as { contactId: string }
      const c = await getContact(ctx.tx, contactId)
      const refs = await countContactReferences(ctx.tx, [c.id])
      const merged = await ctx.tx
        .select({ id: contacts.id, name: contacts.name })
        .from(contacts)
        .where(eq(contacts.mergedInto, c.id))
        .orderBy(asc(contacts.name))
      return { ...c, references: refs.get(c.id) ?? [], mergedFrom: merged, redirectedFrom: c.id !== uuidOrNil(contactId) ? contactId : null }
    }
  })

  r.route({
    method: 'POST',
    url: '/contacts',
    feature: FEATURE,
    permission: 'contacts.manage',
    handler: async (ctx, req) => {
      const body = parse(contactBody, req.body)
      const c = await createContact(ctx.tx, ctx.org.id, body)
      await ctx.audit({ action: 'contacts.contact.create', entity: 'contact', entityId: c.id, after: auditView(c) })
      return c
    }
  })

  r.route({
    method: 'PATCH',
    url: '/contacts/:contactId',
    feature: FEATURE,
    permission: 'contacts.manage',
    handler: async (ctx, req) => {
      const { contactId } = req.params as { contactId: string }
      const body = parse(contactBody.partial(), req.body)
      const { before, after } = await updateContact(ctx.tx, uuidOrNil(contactId), body)
      await ctx.audit({ action: 'contacts.contact.update', entity: 'contact', entityId: after.id, before: auditView(before), after: auditView(after) })
      return after
    }
  })

  for (const [verb, active] of [
    ['retire', false],
    ['restore', true]
  ] as const) {
    r.route({
      method: 'POST',
      url: `/contacts/:contactId/${verb}`,
      feature: FEATURE,
      permission: 'contacts.manage',
      handler: async (ctx, req) => {
        const { contactId } = req.params as { contactId: string }
        const { before, after } = await setContactActive(ctx.tx, uuidOrNil(contactId), active)
        await ctx.audit({ action: `contacts.contact.${verb}`, entity: 'contact', entityId: after.id, before: { active: before.active }, after: { active: after.active } })
        return after
      }
    })
  }

  /** What the Combine window shows for the ticked records. */
  r.route({
    method: 'GET',
    url: '/contacts-combine',
    feature: FEATURE,
    permission: 'contacts.manage',
    handler: async (ctx, req) => {
      const { ids, keepId } = req.query as { ids?: string; keepId?: string }
      const { members, refs, keep, ordered } = await loadCombine(ctx, idList(ids), keepId ? uuidOrNil(keepId) : null)
      const folds = ordered.map(toFold)
      return {
        keepId: keep,
        picks: contactDefaultCombinePicks(folds, keep),
        members: ordered.map((m) => ({
          id: m.id,
          name: m.name,
          active: m.active,
          isCustomer: m.isCustomer,
          isSupplier: m.isSupplier,
          updatedAt: m.updatedAt,
          references: refs.get(m.id) ?? [],
          notes: m.notes,
          fold: toFold(m)
        })),
        count: members.length
      }
    }
  })

  const combineBody = z.object({
    memberIds: z.array(z.string()).min(2).max(20),
    keepId: z.string(),
    picks: z.object({ fields: z.record(z.string(), z.string()), notes: z.string() }),
    leftoversToNotes: z.boolean().default(true),
    stamps: z.record(z.string(), z.string().nullable()).optional()
  })

  r.route({
    method: 'POST',
    url: '/contacts-combine',
    feature: FEATURE,
    permission: 'contacts.manage',
    handler: async (ctx, req) => {
      const body = parse(combineBody, req.body)
      const ids = [...new Set(body.memberIds.map(uuidOrNil))]
      const keepId = uuidOrNil(body.keepId)
      if (!ids.includes(keepId)) throw badRequest('The record kept must be one of those being combined.', 'bad_keep')
      const { members } = await loadCombine(ctx, ids, keepId)
      for (const m of members) {
        const stamp = body.stamps?.[m.id]
        if (stamp && stamp !== m.updatedAt) throw new HttpError(409, 'changed', `${m.name} was changed since this window opened. Close it and try again.`)
      }
      const picks = body.picks as ContactCombinePicks
      const problem = contactCombinePicksProblem(ids, picks)
      if (problem) throw badRequest(problem, 'bad_picks')
      const result = contactCombine(members.map(toFold), picks, { leftoversToNotes: body.leftoversToNotes })
      if (!result.name) throw badRequest('Pick which name the combined record keeps.', 'bad_picks')
      // The kept name must not clash with a contact outside this group.
      const clash = await ctx.tx
        .select({ id: contacts.id, name: contacts.name })
        .from(contacts)
        .where(and(eq(contacts.active, true), isNull(contacts.mergedInto)))
      const other = clash.find((c) => !ids.includes(c.id) && contactNormalizeName(c.name) === contactNormalizeName(result.name))
      if (other) throw new HttpError(409, 'contact_exists', `Another contact is already called "${result.name}". Include it in the combine, or pick another name.`, { existingId: other.id })
      const before = members.map(auditView)
      // Rename the others out of the way first, so the kept record can take any of their names.
      await mergeContactRecords(ctx.tx, ids.filter((id) => id !== keepId), keepId)
      const [row] = await ctx.tx
        .update(contacts)
        .set({
          name: result.name,
          email: result.email,
          phone: result.phone,
          mobile: result.mobile,
          terms: result.terms ?? CONTACT_DEFAULT_TERMS,
          location: result.location,
          className: result.className,
          message: result.message,
          notes: result.notes,
          filedUnder: result.filedUnder,
          isCustomer: result.isCustomer,
          isSupplier: result.isSupplier,
          taxExempt: result.taxExempt,
          taxExemptId: result.taxExemptId,
          alsoKnownAs: result.alsoKnownAs,
          billLine1: result.bill?.line1 ?? null,
          billLine2: result.bill?.line2 ?? null,
          billCity: result.bill?.city ?? null,
          billRegion: result.bill?.region ?? null,
          billPostalCode: result.bill?.postalCode ?? null,
          billCountry: result.bill?.country ?? null,
          shipName: members.find((m) => m.id === picks.fields.ship)?.ship.shipName ?? null,
          shipLine1: result.ship?.line1 ?? null,
          shipLine2: result.ship?.line2 ?? null,
          shipCity: result.ship?.city ?? null,
          shipRegion: result.ship?.region ?? null,
          shipPostalCode: result.ship?.postalCode ?? null,
          shipCountry: result.ship?.country ?? null,
          otherShipTos: members.flatMap((m) => m.otherShipTos).slice(0, 50),
          active: true,
          retiredAt: null,
          updatedAt: new Date()
        })
        .where(eq(contacts.id, keepId))
        .returning()
      const after = toContact(row!)
      await ctx.audit({ action: 'contacts.contact.combine', entity: 'contact', entityId: keepId, before: { members: before, ids }, after: { ...auditView(after), addedToNotes: result.addedToNotes } })
      return after
    }
  })

  const importBody = z.object({
    kind: z.enum(['customers', 'suppliers']),
    source: z.string().trim().max(200).default(''),
    text: z.string().min(1, 'The file is empty.').max(5_000_000)
  })

  /** Read a sheet without saving anything, so the person sees what will happen. */
  r.route({
    method: 'POST',
    url: '/contacts-import/preview',
    feature: FEATURE,
    permission: 'contacts.manage',
    noAuditBecause: 'Reads the uploaded sheet and changes nothing.',
    handler: async (ctx, req) => {
      const body = parse(importBody, req.body)
      const sheet = contactParseSheet(contactParseGrid(body.text), body.kind)
      if (sheet.error) throw badRequest(sheet.error, 'no_header')
      return { ...(await planImport(ctx.tx, sheet.contacts, body.kind)), skipped: sheet.skipped, rowsSeen: sheet.rowsSeen }
    }
  })

  r.route({
    method: 'POST',
    url: '/contacts-import',
    feature: FEATURE,
    permission: 'contacts.manage',
    handler: async (ctx, req) => {
      const body = parse(importBody, req.body)
      const sheet = contactParseSheet(contactParseGrid(body.text), body.kind)
      if (sheet.error) throw badRequest(sheet.error, 'no_header')
      const plan = await planImport(ctx.tx, sheet.contacts, body.kind)
      const result: ContactImportResult = { source: body.source, kind: body.kind, rowsSeen: sheet.rowsSeen, added: 0, updated: 0, unchanged: 0, skipped: sheet.skipped, notes: [] }
      const flag = body.kind === 'customers' ? { isCustomer: true } : { isSupplier: true }
      for (const line of plan.lines) {
        for (const note of line.row.warnings) result.notes.push({ row: line.row.row, name: line.row.name, note })
        if (line.action === 'add') {
          await createContact(ctx.tx, ctx.org.id, {
            name: line.row.name,
            isCustomer: body.kind === 'customers',
            isSupplier: body.kind === 'suppliers',
            email: line.row.email,
            phone: line.row.phone,
            mobile: line.row.mobile,
            terms: line.row.terms,
            notes: line.row.notes,
            filedUnder: line.row.filedUnder,
            bill: line.row.bill,
            ship: line.row.ship ? { ...line.row.ship, shipName: null } : undefined
          })
          result.added++
        } else if (line.action === 'update' && line.existingId) {
          const r0 = line.row
          const [ex] = await ctx.tx.select().from(contacts).where(eq(contacts.id, line.existingId))
          if (!ex) continue
          const bill = r0.bill && contactHasAddress(r0.bill) ? r0.bill : null
          await ctx.tx
            .update(contacts)
            .set({
              ...flag,
              email: r0.email ?? ex.email,
              phone: r0.phone ?? ex.phone,
              mobile: r0.mobile ?? ex.mobile,
              filedUnder: r0.filedUnder ?? ex.filedUnder,
              terms: r0.terms ?? ex.terms,
              ...(bill
                ? { billLine1: bill.line1, billLine2: bill.line2, billCity: bill.city, billRegion: bill.region, billPostalCode: bill.postalCode, billCountry: bill.country }
                : {}),
              updatedAt: new Date()
            })
            .where(eq(contacts.id, ex.id))
          result.updated++
        } else {
          if (line.note) result.notes.push({ row: line.row.row, name: line.row.name, note: line.note })
          result.unchanged++
        }
      }
      const [run] = await ctx.tx.insert(contactImports).values({ orgId: ctx.org.id, kind: body.kind, source: body.source, result, createdBy: ctx.user.id }).returning({ id: contactImports.id })
      await ctx.audit({ action: 'contacts.import.run', entity: 'contact_import', entityId: run!.id, after: { kind: body.kind, source: body.source, added: result.added, updated: result.updated, unchanged: result.unchanged, skipped: result.skipped.length } })
      return { ...result, summary: contactImportSummary(result), id: run!.id }
    }
  })

  r.route({
    method: 'GET',
    url: '/contacts-import',
    feature: FEATURE,
    permission: 'contacts.manage',
    handler: async (ctx) => {
      const rows = await ctx.tx.select().from(contactImports).orderBy(desc(contactImports.createdAt)).limit(20)
      return rows.map((r0) => {
        const res = r0.result as Partial<ContactImportResult>
        return {
          id: r0.id,
          kind: r0.kind,
          source: r0.source,
          createdAt: r0.createdAt.toISOString(),
          summary: contactImportSummary({ added: res.added ?? 0, updated: res.updated ?? 0, unchanged: res.unchanged ?? 0, skipped: res.skipped ?? [] })
        }
      })
    }
  })

  /** Every active contact as a CSV file (one row each). */
  r.route({
    method: 'GET',
    url: '/contacts-export',
    feature: FEATURE,
    permission: 'contacts.view',
    handler: async (ctx, _req, reply) => {
      const rows = await ctx.tx.select().from(contacts).where(and(eq(contacts.active, true), isNull(contacts.mergedInto))).orderBy(asc(sql`lower(${contacts.name})`))
      const head = ['Name', 'Customer', 'Supplier', 'Email', 'Phone', 'Mobile', 'Terms', 'Tax exempt', 'Exemption number', 'Street', 'Street 2', 'City', 'State', 'ZIP', 'Country', 'Filed under', 'Notes']
      const cell = (v: unknown) => {
        const s = v === null || v === undefined ? '' : String(v)
        return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s
      }
      const lines = [head.join(',')]
      for (const c of rows) {
        lines.push(
          [c.name, c.isCustomer ? 'Yes' : '', c.isSupplier ? 'Yes' : '', c.email, c.phone, c.mobile, c.terms, c.taxExempt ? 'Yes' : '', c.taxExemptId, c.billLine1, c.billLine2, c.billCity, c.billRegion, c.billPostalCode, c.billCountry, c.filedUnder, c.notes]
            .map(cell)
            .join(',')
        )
      }
      reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="contacts.csv"')
      return lines.join('\r\n') + '\r\n'
    }
  })
}

type SheetRow = ReturnType<typeof contactParseSheet>['contacts'][number]

/** For each sheet row: add, update (fill in from the sheet), or leave alone. */
async function planImport(tx: OrgTx, rows: SheetRow[], kind: 'customers' | 'suppliers') {
  const all = await tx
    .select({ id: contacts.id, name: contacts.name, mergedInto: contacts.mergedInto, active: contacts.active, isCustomer: contacts.isCustomer, isSupplier: contacts.isSupplier, email: contacts.email, phone: contacts.phone, mobile: contacts.mobile, billLine1: contacts.billLine1, billCity: contacts.billCity, billPostalCode: contacts.billPostalCode, filedUnder: contacts.filedUnder })
    .from(contacts)
    .orderBy(asc(contacts.createdAt))
  const byName = new Map<string, (typeof all)[number]>()
  for (const c of all) {
    const k = contactNormalizeName(c.name)
    const prev = byName.get(k)
    // Prefer the live record over a merged or retired one with the same name.
    if (!prev || (prev.mergedInto && !c.mergedInto) || (!prev.active && c.active && !c.mergedInto)) byName.set(k, c)
  }
  const nameOf = new Map(all.map((c) => [c.id, c.name]))
  const lines: Array<{ row: SheetRow; action: 'add' | 'update' | 'unchanged'; existingId: string | null; existingName: string | null; note: string | null }> = []
  for (const row of rows) {
    const hit = byName.get(contactNormalizeName(row.name))
    if (!hit) {
      lines.push({ row, action: 'add', existingId: null, existingName: null, note: null })
      continue
    }
    if (hit.mergedInto) {
      lines.push({ row, action: 'unchanged', existingId: hit.mergedInto, existingName: nameOf.get(hit.mergedInto) ?? null, note: `combined into ${nameOf.get(hit.mergedInto) ?? 'another contact'}, so it was left as it is` })
      continue
    }
    const flagged = kind === 'customers' ? hit.isCustomer : hit.isSupplier
    const same = (a: string | null, b: string | null) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()
    const phoneSame = (a: string | null, b: string | null) => contactPhoneDigits(a) === contactPhoneDigits(b)
    const changed =
      !flagged ||
      (row.email !== null && !same(row.email, hit.email)) ||
      (row.phone !== null && !phoneSame(row.phone, hit.phone)) ||
      (row.mobile !== null && !phoneSame(row.mobile, hit.mobile)) ||
      (row.filedUnder !== null && !same(row.filedUnder, hit.filedUnder)) ||
      (row.bill !== null && contactHasAddress(row.bill) && (!same(row.bill.line1, hit.billLine1) || !same(row.bill.city, hit.billCity) || !same(row.bill.postalCode, hit.billPostalCode)))
    lines.push({ row, action: changed ? 'update' : 'unchanged', existingId: hit.id, existingName: hit.name, note: null })
  }
  return {
    lines,
    counts: { add: lines.filter((l) => l.action === 'add').length, update: lines.filter((l) => l.action === 'update').length, unchanged: lines.filter((l) => l.action === 'unchanged').length }
  }
}

