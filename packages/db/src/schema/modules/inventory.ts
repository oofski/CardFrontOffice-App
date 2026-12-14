import { sql } from 'drizzle-orm'
import { bigint, boolean, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { idColumn, orgIdColumn, orgIsolation, timestampColumns } from '../business'
import { users } from '../platform'
import { contacts } from './contacts'

/**
 * INVENTORY module tables. Every table: orgIdColumn(), an org_id index,
 * org_id in every unique key, orgIsolation('<table>'), money as bigint cents,
 * quantities as integers. List each table in INVENTORY_TABLES.
 *
 * QUANTITIES ARE UNITS: boxes for a case product with boxes per case set,
 * otherwise the product's own stock unit (see invCountUnit in @cfo/domain).
 * Prices a person types per case or per box (average cost, high bid, sale
 * price, reorder point) are per STOCK unit.
 */

const cents = (name: string) => bigint(name, { mode: 'number' })

/** Where stock can sit: shelves, a back room, a shop. Retired, never deleted. */
export const stockLocations = pgTable(
  'stock_locations',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    name: text('name').notNull(),
    pinned: boolean('pinned').notNull().default(false),
    retired: boolean('retired').notNull().default(false),
    position: integer('position').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [index('stock_locations_org_id_idx').on(t.orgId), uniqueIndex('stock_locations_org_name_uq').on(t.orgId, sql`lower(${t.name})`), orgIsolation('stock_locations')]
)

/** The catalog. SKU can repeat; a barcode belongs to one product (upc_norm unique per workspace). */
export const inventoryProducts = pgTable(
  'inventory_products',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    name: text('name').notNull(),
    sku: text('sku').notNull().default(''),
    upc: text('upc'),
    upcNorm: text('upc_norm'),
    category: text('category').notNull().default(''),
    brand: text('brand').notNull().default(''),
    setName: text('set_name').notNull().default(''),
    year: text('year').notNull().default(''),
    unitType: text('unit_type').notNull().default('case'),
    boxesPerCase: integer('boxes_per_case'),
    packsPerBox: integer('packs_per_box'),
    /** Weighted average cost of one stock unit across the layers on hand; display and fallback only. */
    avgCostCents: cents('avg_cost_cents').notNull().default(0),
    highBidCents: cents('high_bid_cents'),
    highBidAt: timestamp('high_bid_at', { withTimezone: true }),
    salePriceCents: cents('sale_price_cents'),
    reorderPoint: integer('reorder_point').notNull().default(0),
    notes: text('notes'),
    /** A number typed off the carton when this catalog entry IS one physical item. */
    serial: text('serial'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('inventory_products_org_id_idx').on(t.orgId),
    uniqueIndex('inventory_products_org_upc_uq').on(t.orgId, t.upcNorm),
    index('inventory_products_org_name_idx').on(t.orgId, t.name),
    orgIsolation('inventory_products')
  ]
)

/** On hand per product per location: a cache of the layers, kept in the same transaction, and the row a movement locks. */
export const inventoryStock = pgTable(
  'inventory_stock',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: uuid('product_id')
      .notNull()
      .references(() => inventoryProducts.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    quantity: integer('quantity').notNull().default(0),
    /** Of those units, how many are loose boxes (case products only). */
    looseUnits: integer('loose_units').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('inventory_stock_org_id_idx').on(t.orgId),
    uniqueIndex('inventory_stock_org_product_location_uq').on(t.orgId, t.productId, t.locationId),
    orgIsolation('inventory_stock')
  ]
)

/**
 * FIFO cost layers. Every arrival opens one; every departure takes from the
 * oldest. The layer carries its TOTAL cost, so a slice is an exact share and
 * the totals always add up to the cent.
 */
export const inventoryLots = pgTable(
  'inventory_lots',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: uuid('product_id')
      .notNull()
      .references(() => inventoryProducts.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    qtyReceived: integer('qty_received').notNull(),
    qtyRemaining: integer('qty_remaining').notNull(),
    costReceivedCents: cents('cost_received_cents').notNull(),
    costRemainingCents: cents('cost_remaining_cents').notNull(),
    /** Loose boxes among qty_remaining (case products); null when nobody has said. */
    looseUnits: integer('loose_units'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    source: text('source').notNull().default('receipt'),
    /** What brought it in, as the calling module names it ('purchase_order', 'incoming', 'manual' …). */
    sourceKind: text('source_kind'),
    sourceId: text('source_id'),
    sourceLabel: text('source_label'),
    vendor: text('vendor'),
    supplierId: uuid('supplier_id').references(() => contacts.id, { onDelete: 'set null' }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('inventory_lots_org_id_idx').on(t.orgId),
    index('inventory_lots_org_fifo_idx').on(t.orgId, t.productId, t.locationId, t.receivedAt, t.id),
    index('inventory_lots_org_source_idx').on(t.orgId, t.sourceKind, t.sourceId),
    orgIsolation('inventory_lots')
  ]
)

/** The stock ledger: every movement, append-only. A reversal is a new row pointing at the one it undoes. */
export const inventoryTransactions = pgTable(
  'inventory_transactions',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: uuid('product_id')
      .notNull()
      .references(() => inventoryProducts.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
    type: text('type').notNull(),
    quantityChange: integer('quantity_change').notNull(),
    looseChange: integer('loose_change'),
    /** Cost of what moved, summed from the layers (positive). */
    costCents: cents('cost_cents'),
    /** Price each, for a sale. */
    unitPriceCents: cents('unit_price_cents'),
    counterparty: text('counterparty'),
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    sourceKind: text('source_kind'),
    sourceId: text('source_id'),
    reason: text('reason'),
    /** Two halves of one move share a group. */
    groupId: uuid('group_id'),
    reversesId: uuid('reverses_id'),
    reversedById: uuid('reversed_by_id'),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    /** Who did it, as their name read then (module code never reads the platform's user table). */
    actorName: text('actor_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('inventory_transactions_org_id_idx').on(t.orgId, t.createdAt),
    index('inventory_transactions_org_product_idx').on(t.orgId, t.productId, t.createdAt),
    index('inventory_transactions_org_source_idx').on(t.orgId, t.sourceKind, t.sourceId),
    orgIsolation('inventory_transactions')
  ]
)

/** Exactly which layers a movement touched, and how much of each, so it can be put back exactly. */
export const inventoryTxnLots = pgTable(
  'inventory_txn_lots',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    txnId: uuid('txn_id')
      .notNull()
      .references(() => inventoryTransactions.id, { onDelete: 'cascade' }),
    lotId: uuid('lot_id').notNull(),
    /** Positive: units this movement took off the layer (or, on a receipt, put on it). */
    quantity: integer('quantity').notNull(),
    costCents: cents('cost_cents').notNull(),
    looseUnits: integer('loose_units'),
    /** Chosen by a person in the cost-layer picker, rather than oldest-first. */
    picked: boolean('picked').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('inventory_txn_lots_org_id_idx').on(t.orgId, t.txnId), index('inventory_txn_lots_org_lot_idx').on(t.orgId, t.lotId), orgIsolation('inventory_txn_lots')]
)

export const inventoryProductImages = pgTable(
  'inventory_product_images',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: uuid('product_id')
      .notNull()
      .references(() => inventoryProducts.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull(),
    contentType: text('content_type').notNull(),
    bytes: integer('bytes').notNull(),
    position: integer('position').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('inventory_product_images_org_id_idx').on(t.orgId, t.productId), orgIsolation('inventory_product_images')]
)

/** A shipment logged by hand, not on a purchase order: expected, then received or cancelled. */
export const inventoryIncoming = pgTable(
  'inventory_incoming',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: uuid('product_id')
      .notNull()
      .references(() => inventoryProducts.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    quantity: integer('quantity').notNull(),
    unitCostCents: cents('unit_cost_cents'),
    reference: text('reference'),
    expectedDate: date('expected_date', { mode: 'string' }),
    status: text('status').notNull().default('expected'),
    note: text('note'),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    receivedTxnId: uuid('received_txn_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [index('inventory_incoming_org_id_idx').on(t.orgId, t.status), orgIsolation('inventory_incoming')]
)

/** Every scan the station committed, with the exact layer and ledger row it wrote, so a scan-in can be undone exactly. */
export const inventoryScans = pgTable(
  'inventory_scans',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    rawCode: text('raw_code').notNull(),
    normalizedCode: text('normalized_code'),
    direction: text('direction').notNull(),
    outcome: text('outcome').notNull(),
    productId: uuid('product_id').references(() => inventoryProducts.id, { onDelete: 'set null' }),
    productName: text('product_name'),
    sku: text('sku'),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'set null' }),
    quantity: integer('quantity').notNull().default(0),
    unitCostCents: cents('unit_cost_cents'),
    lotId: uuid('lot_id'),
    txnId: uuid('txn_id'),
    sourceKind: text('source_kind'),
    sourceId: text('source_id'),
    sourceLabel: text('source_label'),
    /** 'no_order' when somebody pressed "Add it anyway" / "Take it out anyway". */
    overrideKind: text('override_kind'),
    clientToken: text('client_token'),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    undoneBy: uuid('undone_by').references(() => users.id, { onDelete: 'set null' })
  },
  (t) => [
    index('inventory_scans_org_id_idx').on(t.orgId, t.createdAt),
    uniqueIndex('inventory_scans_org_token_uq').on(t.orgId, t.clientToken),
    orgIsolation('inventory_scans')
  ]
)

/** A number for each case and box received. Where it went is its newest event. */
export const inventorySerials = pgTable(
  'inventory_serials',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    serial: text('serial').notNull(),
    kind: text('kind').notNull().default('box'),
    parentId: uuid('parent_id'),
    boxIndex: integer('box_index'),
    productId: uuid('product_id')
      .notNull()
      .references(() => inventoryProducts.id, { onDelete: 'cascade' }),
    lotId: uuid('lot_id'),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('on_hand'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    sourceLabel: text('source_label'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('inventory_serials_org_id_idx').on(t.orgId, t.lotId, t.status),
    uniqueIndex('inventory_serials_org_serial_uq').on(t.orgId, t.serial),
    index('inventory_serials_org_parent_idx').on(t.orgId, t.parentId),
    index('inventory_serials_org_product_idx').on(t.orgId, t.productId),
    orgIsolation('inventory_serials')
  ]
)

export const inventorySerialEvents = pgTable(
  'inventory_serial_events',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    serialId: uuid('serial_id')
      .notNull()
      .references(() => inventorySerials.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    refKind: text('ref_kind'),
    refId: text('ref_id'),
    refLabel: text('ref_label'),
    note: text('note'),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('inventory_serial_events_org_id_idx').on(t.orgId, t.serialId, t.at), orgIsolation('inventory_serial_events')]
)

/** One stock count from a sheet (RM's inventory reset): what it moved the warehouse from and to. */
export const inventoryResets = pgTable(
  'inventory_resets',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    source: text('source').notNull().default(''),
    rowsTotal: integer('rows_total').notNull().default(0),
    rowsApplied: integer('rows_applied').notNull().default(0),
    rowsSkipped: integer('rows_skipped').notNull().default(0),
    productsCreated: integer('products_created').notNull().default(0),
    shelvesZeroed: integer('shelves_zeroed').notNull().default(0),
    unitsBefore: integer('units_before').notNull().default(0),
    unitsAfter: integer('units_after').notNull().default(0),
    costBeforeCents: cents('cost_before_cents').notNull().default(0),
    costAfterCents: cents('cost_after_cents').notNull().default(0),
    options: jsonb('options').notNull().default(sql`'{}'::jsonb`),
    detail: jsonb('detail').notNull().default(sql`'[]'::jsonb`),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdByName: text('created_by_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('inventory_resets_org_id_idx').on(t.orgId, t.createdAt), orgIsolation('inventory_resets')]
)

/** Which case labels have been printed, how often and when. */
export const caseLabelPrints = pgTable(
  'case_label_prints',
  {
    orgId: orgIdColumn(),
    serial: text('serial').notNull(),
    firstPrintedAt: timestamp('first_printed_at', { withTimezone: true }).notNull().defaultNow(),
    printedAt: timestamp('printed_at', { withTimezone: true }).notNull().defaultNow(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name'),
    times: integer('times').notNull().default(1)
  },
  (t) => [primaryKey({ name: 'case_label_prints_pk', columns: [t.orgId, t.serial] }), index('case_label_prints_org_id_idx').on(t.orgId), orgIsolation('case_label_prints')]
)

export const INVENTORY_TABLES = [
  'stock_locations',
  'inventory_products',
  'inventory_stock',
  'inventory_lots',
  'inventory_transactions',
  'inventory_txn_lots',
  'inventory_product_images',
  'inventory_incoming',
  'inventory_scans',
  'inventory_serials',
  'inventory_serial_events',
  'inventory_resets',
  'case_label_prints'
] as const
