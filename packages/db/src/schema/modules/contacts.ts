import { sql } from 'drizzle-orm'
import { boolean, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { idColumn, orgIdColumn, orgIsolation, timestampColumns } from '../business'
import { users } from '../platform'

/**
 * CONTACTS module tables. Every table: orgIdColumn(), an org_id index,
 * org_id in every unique key, orgIsolation('<table>'), money as bigint cents,
 * quantities as integers. List each table in CONTACTS_TABLES.
 */

/** One ship-to address on a customer, with the name the parcel is addressed to. */
export interface ContactShipTo {
  shipName: string | null
  line1: string | null
  line2: string | null
  city: string | null
  region: string | null
  postalCode: string | null
  country: string | null
}

/**
 * Customers and suppliers in ONE table (RM's invoice_customers): a business
 * that buys from you and sells to you is one record on both lists, so the
 * flags are two booleans rather than a kind. A merged-away record is retired
 * (active = false) and points at the record kept (merged_into), never deleted,
 * so a name typed later still finds its way to the kept record.
 */
export const contacts = pgTable(
  'contacts',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    name: text('name').notNull(),
    isCustomer: boolean('is_customer').notNull().default(true),
    isSupplier: boolean('is_supplier').notNull().default(false),
    email: text('email'),
    phone: text('phone'),
    mobile: text('mobile'),
    terms: text('terms').notNull().default('Due on receipt'),
    taxExempt: boolean('tax_exempt').notNull().default(false),
    /** A resale certificate or exemption number, when tax exempt. */
    taxExemptId: text('tax_exempt_id'),
    /** Accounting class (QuickBooks' "class"), carried onto their invoices. */
    className: text('class_name'),
    /** QuickBooks location. */
    location: text('location'),
    /** A standing message printed on their invoices. */
    message: text('message'),
    /** Internal only; never printed. */
    notes: text('notes'),
    /** What the supplier list files them under (RM's vendor_label). */
    filedUnder: text('filed_under'),
    billLine1: text('bill_line1'),
    billLine2: text('bill_line2'),
    billCity: text('bill_city'),
    billRegion: text('bill_region'),
    billPostalCode: text('bill_postal_code'),
    billCountry: text('bill_country'),
    /** The default ship-to; blank means "ship to the billing address". */
    shipName: text('ship_name'),
    shipLine1: text('ship_line1'),
    shipLine2: text('ship_line2'),
    shipCity: text('ship_city'),
    shipRegion: text('ship_region'),
    shipPostalCode: text('ship_postal_code'),
    shipCountry: text('ship_country'),
    /** Every other ship-to they use, each with its ship name. */
    otherShipTos: jsonb('other_ship_tos').$type<ContactShipTo[]>().notNull().default(sql`'[]'::jsonb`),
    /** Every name this record has been filed under (renames and merges), so an old name still finds it. */
    alsoKnownAs: jsonb('also_known_as').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    mergedInto: uuid('merged_into'),
    active: boolean('active').notNull().default(true),
    qboId: text('qbo_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    ...timestampColumns()
  },
  (t) => [
    index('contacts_org_id_idx').on(t.orgId),
    index('contacts_org_name_idx').on(t.orgId, sql`lower(${t.name})`),
    index('contacts_org_merged_idx').on(t.orgId, t.mergedInto),
    orgIsolation('contacts')
  ]
)

/** A contact import run (the QuickBooks contact list or a supplier sheet): what it added, matched and could not read. */
export const contactImports = pgTable(
  'contact_imports',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    kind: text('kind').notNull(),
    source: text('source').notNull().default(''),
    result: jsonb('result').notNull().default(sql`'{}'::jsonb`),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('contact_imports_org_id_idx').on(t.orgId, t.createdAt), orgIsolation('contact_imports')]
)

export const CONTACTS_TABLES = ['contacts', 'contact_imports'] as const
