import { sql } from 'drizzle-orm'
import { bigint, boolean, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { idColumn, orgIdColumn, orgIsolation, timestampColumns } from '../business'
import { users } from '../platform'
import { inventoryProducts, stockLocations } from './inventory'

/**
 * STREAMING module tables. Every table: orgIdColumn(), an org_id index,
 * org_id in every unique key, orgIsolation('<table>'), money as bigint cents,
 * quantities as integers. List each table in STREAMING_TABLES.
 *
 * Shows (stream_sessions) own a window of time; the Whatnot ledger's rows are
 * filed to the show whose window holds them. See
 * apps/api/src/modules/streaming/LEDGER.md for what the ledger tables mean.
 */

const cents = (name: string) => bigint(name, { mode: 'number' })

/** A show: live (no end yet) or ended. Its business day is the workspace-zone date of its start. */
export const streamSessions = pgTable(
  'stream_sessions',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    title: text('title').notNull().default(''),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    streamDate: date('stream_date', { mode: 'string' }).notNull(),
    /** 'live' | 'ended' */
    status: text('status').notNull(),
    /** 'live' (started with Go live) | 'manual' (logged afterwards) */
    source: text('source').notNull().default('live'),
    hostUserId: uuid('host_user_id').references(() => users.id, { onDelete: 'set null' }),
    note: text('note').notNull().default(''),
    /** What Whatnot's show summary says the show grossed, when someone typed it in. */
    statedGrossCents: cents('stated_gross_cents'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('stream_sessions_org_id_idx').on(t.orgId),
    index('stream_sessions_org_date_idx').on(t.orgId, t.streamDate),
    index('stream_sessions_org_started_idx').on(t.orgId, t.startedAt),
    // One live show per workspace at a time.
    uniqueIndex('stream_sessions_one_live_uq').on(t.orgId).where(sql`status = 'live'`),
    orgIsolation('stream_sessions')
  ]
)

/** The crew on a show (Team plans and up). The first is the host. */
export const streamSessionHosts = pgTable(
  'stream_session_hosts',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => streamSessions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0)
  },
  (t) => [
    index('stream_session_hosts_org_id_idx').on(t.orgId),
    uniqueIndex('stream_session_hosts_uq').on(t.orgId, t.sessionId, t.userId),
    orgIsolation('stream_session_hosts')
  ]
)

/** A product broken or given away on a show. Leaves stock through the stock service; the transaction id undoes it. */
export const streamItems = pgTable(
  'stream_items',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => streamSessions.id, { onDelete: 'cascade' }),
    /** 'break' | 'giveaway' */
    kind: text('kind').notNull(),
    productId: uuid('product_id').references(() => inventoryProducts.id, { onDelete: 'set null' }),
    /** The product's name when it was entered (or a typed name on plans without the catalog). */
    productName: text('product_name').notNull(),
    breakNumber: integer('break_number'),
    recipient: text('recipient').notNull().default(''),
    /** Whole units: boxes of a case product that knows its boxes per case, else the product's unit. */
    quantity: integer('quantity').notNull(),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'set null' }),
    locationName: text('location_name').notNull().default(''),
    /** What the stock service charged (FIFO), or units x the price entered; null = no cost yet. */
    costCents: cents('cost_cents'),
    /** Set when the cost came from a typed price rather than from stock. Per stock unit. */
    enteredUnitPriceCents: cents('entered_unit_price_cents'),
    /** 'stock' (taken off the shelf) | 'price' (cost typed, no stock taken) | 'none' */
    costFrom: text('cost_from').notNull().default('stock'),
    /** The inventory transaction that took it off the shelf; reversed when the line is removed. */
    transactionId: uuid('transaction_id'),
    note: text('note').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('stream_items_org_id_idx').on(t.orgId),
    index('stream_items_org_session_idx').on(t.orgId, t.sessionId),
    index('stream_items_org_product_idx').on(t.orgId, t.productId),
    orgIsolation('stream_items')
  ]
)

/** The cost layers an item drew from, as the stock service reported them. */
export const streamItemLots = pgTable(
  'stream_item_lots',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => streamItems.id, { onDelete: 'cascade' }),
    lotId: uuid('lot_id').notNull(),
    quantity: integer('quantity').notNull(),
    unitCostCents: cents('unit_cost_cents'),
    costCents: cents('cost_cents')
  },
  (t) => [index('stream_item_lots_org_id_idx').on(t.orgId), index('stream_item_lots_org_item_idx').on(t.orgId, t.itemId), orgIsolation('stream_item_lots')]
)

/** A show planned ahead: a day and a local 'HH:MM', kept as the intention it is. */
export const streamSchedule = pgTable(
  'stream_schedule',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    title: text('title').notNull().default(''),
    streamDate: date('stream_date', { mode: 'string' }).notNull(),
    startTime: text('start_time').notNull(),
    /** The instant that wall clock meant in the workspace zone when it was saved (for sorting and countdowns). */
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    hostUserId: uuid('host_user_id').references(() => users.id, { onDelete: 'set null' }),
    note: text('note').notNull().default(''),
    /** 'planned' | 'started' | 'cancelled' */
    status: text('status').notNull().default('planned'),
    sessionId: uuid('session_id').references(() => streamSessions.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [index('stream_schedule_org_id_idx').on(t.orgId), index('stream_schedule_org_starts_idx').on(t.orgId, t.startsAt), orgIsolation('stream_schedule')]
)

/** A closed month: the figures as they stood, kept so later edits show as drift. */
export const streamMonthCloses = pgTable(
  'stream_month_closes',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    month: text('month').notNull(),
    /** 'closed' | 'reopened' */
    state: text('state').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    netProfitCents: cents('net_profit_cents').notNull(),
    revenueCents: cents('revenue_cents').notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull(),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    closedByName: text('closed_by_name').notNull().default(''),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }),
    reopenedByName: text('reopened_by_name'),
    reopenReason: text('reopen_reason'),
    /** Each close and reopen, oldest first: { action, at, by, netProfitCents, reason? }. */
    history: jsonb('history').notNull().default(sql`'[]'::jsonb`),
    ...timestampColumns()
  },
  (t) => [index('stream_month_closes_org_id_idx').on(t.orgId), uniqueIndex('stream_month_closes_org_month_uq').on(t.orgId, t.month), orgIsolation('stream_month_closes')]
)

/** One uploaded Whatnot ledger file. The file itself is in object storage at file_key. */
export const whatnotLedgerImports = pgTable(
  'whatnot_ledger_imports',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    filename: text('filename').notNull(),
    rowsParsed: integer('rows_parsed').notNull().default(0),
    rowsImported: integer('rows_imported').notNull().default(0),
    rowsDuplicate: integer('rows_duplicate').notNull().default(0),
    rowsRepaired: integer('rows_repaired').notNull().default(0),
    rowsQuarantined: integer('rows_quarantined').notNull().default(0),
    firstOccurredAt: timestamp('first_occurred_at', { withTimezone: true }),
    lastOccurredAt: timestamp('last_occurred_at', { withTimezone: true }),
    warnings: jsonb('warnings').notNull().default(sql`'[]'::jsonb`),
    fileKey: text('file_key'),
    fileBytes: integer('file_bytes').notNull().default(0),
    uploads: integer('uploads').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdByName: text('created_by_name').notNull().default(''),
    ...timestampColumns()
  },
  (t) => [index('whatnot_ledger_imports_org_id_idx').on(t.orgId, t.createdAt), orgIsolation('whatnot_ledger_imports')]
)

/** One money movement from a ledger file, filed to a show and a business day. */
export const whatnotLedgerRows = pgTable(
  'whatnot_ledger_rows',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    /** The upload that first brought this row in. */
    importId: uuid('import_id')
      .notNull()
      .references(() => whatnotLedgerImports.id, { onDelete: 'cascade' }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    amountCents: cents('amount_cents').notNull(),
    listingId: text('listing_id').notNull().default(''),
    orderId: text('order_id').notNull().default(''),
    message: text('message').notNull().default(''),
    txnType: text('txn_type').notNull().default(''),
    status: text('status').notNull().default(''),
    bucket: text('bucket').notNull(),
    sessionId: uuid('session_id').references(() => streamSessions.id, { onDelete: 'set null' }),
    /** The business day it counts on: its show's day, its own for a whole product, null while waiting for a show. */
    streamDate: date('stream_date', { mode: 'string' }),
    /** 'in_window' | 'carried_back' | 'own_day' | 'unattributed' */
    attribution: text('attribution').notNull(),
    breakNumber: integer('break_number'),
    productName: text('product_name').notNull().default(''),
    fingerprint: text('fingerprint').notNull(),
    repaired: boolean('repaired').notNull().default(false),
    classifierVersion: integer('classifier_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('whatnot_ledger_rows_org_id_idx').on(t.orgId),
    uniqueIndex('whatnot_ledger_rows_org_fingerprint_uq').on(t.orgId, t.fingerprint),
    index('whatnot_ledger_rows_org_date_idx').on(t.orgId, t.streamDate),
    index('whatnot_ledger_rows_org_session_idx').on(t.orgId, t.sessionId),
    index('whatnot_ledger_rows_org_occurred_idx').on(t.orgId, t.occurredAt),
    orgIsolation('whatnot_ledger_rows')
  ]
)

/** Which uploads contained a row (a row can be in several overlapping files). */
export const whatnotLedgerRowImports = pgTable(
  'whatnot_ledger_row_imports',
  {
    orgId: orgIdColumn(),
    rowId: uuid('row_id')
      .notNull()
      .references(() => whatnotLedgerRows.id, { onDelete: 'cascade' }),
    importId: uuid('import_id')
      .notNull()
      .references(() => whatnotLedgerImports.id, { onDelete: 'cascade' })
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.rowId, t.importId] }),
    index('whatnot_ledger_row_imports_org_id_idx').on(t.orgId, t.importId),
    orgIsolation('whatnot_ledger_row_imports')
  ]
)

/** A line of an upload that could not be read, kept verbatim with the reason. */
export const whatnotLedgerQuarantine = pgTable(
  'whatnot_ledger_quarantine',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    importId: uuid('import_id')
      .notNull()
      .references(() => whatnotLedgerImports.id, { onDelete: 'cascade' }),
    lineNumber: integer('line_number').notNull(),
    rawLine: text('raw_line').notNull(),
    reason: text('reason').notNull()
  },
  (t) => [index('whatnot_ledger_quarantine_org_id_idx').on(t.orgId, t.importId), orgIsolation('whatnot_ledger_quarantine')]
)

/** A deleted upload, kept whole so it can be restored. */
export const whatnotLedgerTrash = pgTable(
  'whatnot_ledger_trash',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    originalImportId: uuid('original_import_id').notNull(),
    filename: text('filename').notNull(),
    rowsRemoved: integer('rows_removed').notNull(),
    removedCents: cents('removed_cents').notNull(),
    rowsKept: integer('rows_kept').notNull(),
    firstOccurredAt: timestamp('first_occurred_at', { withTimezone: true }),
    lastOccurredAt: timestamp('last_occurred_at', { withTimezone: true }),
    /** The import record, its quarantine and the rows only it held, exactly as they were. */
    payload: jsonb('payload').notNull(),
    fileKey: text('file_key'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull().defaultNow(),
    deletedByName: text('deleted_by_name').notNull().default(''),
    restoredAt: timestamp('restored_at', { withTimezone: true }),
    restoredByName: text('restored_by_name')
  },
  (t) => [index('whatnot_ledger_trash_org_id_idx').on(t.orgId, t.deletedAt), orgIsolation('whatnot_ledger_trash')]
)

/** The fee rates in force over a range of days. Rates are integer parts per million (8% = 80000). */
export const whatnotFeePeriods = pgTable(
  'whatnot_fee_periods',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    fromDate: date('from_date', { mode: 'string' }).notNull(),
    toDate: date('to_date', { mode: 'string' }),
    commissionPpm: integer('commission_ppm').notNull(),
    taxPpm: integer('tax_ppm').notNull(),
    processingPpm: integer('processing_ppm').notNull(),
    processingFlatCents: integer('processing_flat_cents').notNull(),
    /** 'all' | 'break_spots' | 'whole_products' */
    scope: text('scope').notNull().default('all'),
    note: text('note').notNull().default(''),
    ...timestampColumns()
  },
  (t) => [index('whatnot_fee_periods_org_id_idx').on(t.orgId, t.fromDate), orgIsolation('whatnot_fee_periods')]
)

/** What one of Whatnot's own statements says for a period, typed in to check the ledger against. */
export const whatnotStatements = pgTable(
  'whatnot_statements',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    fromDate: date('from_date', { mode: 'string' }).notNull(),
    toDate: date('to_date', { mode: 'string' }).notNull(),
    grossSalesCents: cents('gross_sales_cents'),
    feesCents: cents('fees_cents'),
    tipsCents: cents('tips_cents'),
    shippingCents: cents('shipping_cents'),
    refundsCents: cents('refunds_cents'),
    payoutCents: cents('payout_cents'),
    note: text('note').notNull().default(''),
    ...timestampColumns()
  },
  (t) => [index('whatnot_statements_org_id_idx').on(t.orgId, t.fromDate), orgIsolation('whatnot_statements')]
)

export const STREAMING_TABLES = [
  'stream_sessions',
  'stream_session_hosts',
  'stream_items',
  'stream_item_lots',
  'stream_schedule',
  'stream_month_closes',
  'whatnot_ledger_imports',
  'whatnot_ledger_rows',
  'whatnot_ledger_row_imports',
  'whatnot_ledger_quarantine',
  'whatnot_ledger_trash',
  'whatnot_fee_periods',
  'whatnot_statements'
] as const
