import { sql } from 'drizzle-orm'
import { index, integer, pgPolicy, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { newId } from '@cfo/domain'
import { organizations, users } from './platform'

/**
 * BUSINESS TABLES: one workspace's data. Every rule in CLAUDE.md applies:
 *
 *   1. org_id uuid NOT NULL, indexed, and in every unique key.
 *   2. Row-level security enabled AND forced, with the org_isolation policy.
 *   3. Read and written only inside withOrg().
 *
 * Use the helpers below for every new one: orgIdColumn() and orgIsolation().
 * tests/integration/schema.test.ts reads the live database and fails on any
 * table that is not in PLATFORM_TABLES and breaks one of those rules.
 */

/** The workspace a row belongs to. */
export const orgIdColumn = () =>
  uuid('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' })

/**
 * The policy every business table carries.
 *
 * nullif(..., '') matters: once a transaction has SET LOCAL app.org_id, the
 * setting lives on in that connection as an EMPTY STRING after the transaction
 * ends, and ''::uuid is an error rather than a null. With nullif, a query that
 * runs with no workspace set compares org_id to NULL and sees zero rows, which
 * is the answer we want and the one the isolation suite checks for.
 */
export const ORG_ISOLATION_SQL = sql`org_id = nullif(current_setting('app.org_id', true), '')::uuid`

export const orgIsolation = (table: string) =>
  pgPolicy(`${table}_org_isolation`, {
    as: 'permissive',
    for: 'all',
    to: 'public',
    using: ORG_ISOLATION_SQL,
    withCheck: ORG_ISOLATION_SQL
  })

/** A UUIDv7 primary key, minted by the app (newId). */
export const idColumn = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => newId())
const id = idColumn

/** created_at / updated_at, the second kept current by Drizzle on every update. */
export const timestampColumns = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())
})

/**
 * Per-workspace counters for human-readable numbers (SO-1042). One row per
 * workspace per series; see nextNumber() in withOrg.ts.
 */
export const counters = pgTable(
  'counters',
  {
    orgId: orgIdColumn(),
    series: text('series').notNull(),
    /** The number the next document gets. */
    nextValue: integer('next_value').notNull(),
    /** The highest number actually issued; a start can never go at or below it. */
    lastIssued: integer('last_issued').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [primaryKey({ name: 'counters_pk', columns: [t.orgId, t.series] }), index('counters_org_id_idx').on(t.orgId), orgIsolation('counters')]
)

/**
 * The example business table that proves the pattern end to end: a note has an
 * id, a per-workspace number (N-1001), and a body. Everything a real module
 * table needs, and nothing else.
 */
export const notes = pgTable(
  'notes',
  {
    id: id(),
    orgId: orgIdColumn(),
    number: integer('number').notNull(),
    body: text('body').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date())
  },
  (t) => [
    index('notes_org_id_idx').on(t.orgId),
    uniqueIndex('notes_org_number_uq').on(t.orgId, t.number),
    orgIsolation('notes')
  ]
)

/** The core business tables. Module tables are in ./modules; BUSINESS_TABLES (./index) joins both. */
export const CORE_BUSINESS_TABLES = ['counters', 'notes'] as const

