import { sql } from 'drizzle-orm'
import { bigint, boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { idColumn, orgIdColumn, orgIsolation, timestampColumns } from '../business'
import { users } from '../platform'
import { contacts } from './contacts'
import { inventoryProducts, stockLocations } from './inventory'

/**
 * PURCHASING module tables: purchase orders (RM's buy side). Every table:
 * orgIdColumn(), an org_id index, org_id in every unique key,
 * orgIsolation('<table>'), money as bigint cents, quantities as integers.
 * List each table in PURCHASING_TABLES.
 *
 * QUANTITIES ARE UNITS, the same units the stock services count: boxes for a
 * case product with boxes per case, otherwise the product's own stock unit. A
 * UNIT PRICE is per STOCK unit (per case for a case product), as a person
 * types it; a line's money is that price shared over its units exactly
 * (poLineTotalCents in @cfo/domain).
 *
 * WHERE UNITS GO. A line (or a split of it) goes to a stock location, where it
 * is received into stock, or drop-ships to a customer and never touches the
 * shelf. Both columns null on a line or split means "same as the order". On
 * the order itself, a drop contact makes the whole order a drop-ship; a
 * location (or neither, meaning the default shelf) brings it in.
 */

const cents = (name: string) => bigint(name, { mode: 'number' })

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    /** PO-1001: the number part, from the purchase_order series. */
    number: integer('number').notNull(),
    supplierId: uuid('supplier_id').references(() => contacts.id, { onDelete: 'set null' }),
    /** Where the boxes go: a shelf … */
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
    /** … or straight to a customer (drop-ship). */
    dropContactId: uuid('drop_contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    notes: text('notes'),
    /** ordered | paid | received | cancelled (the stage; the board column is derived). */
    status: text('status').notNull().default('ordered'),
    /** Goods + freight + adjustments, restated on every change. */
    totalCents: cents('total_cents').notNull().default(0),
    /** What the supplier charged to bring the goods. Null: nobody has said (not zero). */
    shippingCostCents: cents('shipping_cost_cents'),
    /** front | delivery | null. */
    paymentTiming: text('payment_timing'),
    /** "Label provided by buyer": we send the supplier our own shipping label. */
    buyerLabelAt: timestamp('buyer_label_at', { withTimezone: true }),
    buyerLabelBy: text('buyer_label_by'),
    orderedAt: timestamp('ordered_at', { withTimezone: true }).notNull().defaultNow(),
    /** Stamped when the payments cover the total; cleared when they no longer do. */
    paidAt: timestamp('paid_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('purchase_orders_org_id_idx').on(t.orgId, t.status),
    uniqueIndex('purchase_orders_org_number_uq').on(t.orgId, t.number),
    index('purchase_orders_org_supplier_idx').on(t.orgId, t.supplierId),
    orgIsolation('purchase_orders')
  ]
)

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => inventoryProducts.id, { onDelete: 'restrict' }),
    position: integer('position').notNull().default(0),
    /** Units ordered. */
    quantity: integer('quantity').notNull(),
    /** Of those, how many were bought as loose boxes (case products); null: whole cases, odd boxes loose. */
    looseUnits: integer('loose_units'),
    /** Per stock unit (per case for a case product). */
    unitPriceCents: cents('unit_price_cents').notNull().default(0),
    /** No price yet: received at no cost and priced later. */
    pricePending: boolean('price_pending').notNull().default(false),
    /** Null: the order's. */
    supplierId: uuid('supplier_id').references(() => contacts.id, { onDelete: 'set null' }),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
    dropContactId: uuid('drop_contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    /** Units checked in so far (all splits). */
    qtyReceived: integer('qty_received').notNull().default(0),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('purchase_order_lines_org_id_idx').on(t.orgId, t.poId),
    index('purchase_order_lines_org_product_idx').on(t.orgId, t.productId),
    orgIsolation('purchase_order_lines')
  ]
)

/** A line divided between places (and suppliers). An unsplit line has none. */
export const purchaseOrderAllocations = pgTable(
  'purchase_order_allocations',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    supplierId: uuid('supplier_id').references(() => contacts.id, { onDelete: 'set null' }),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
    dropContactId: uuid('drop_contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    position: integer('position').notNull().default(0),
    qtyReceived: integer('qty_received').notNull().default(0),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('purchase_order_allocations_org_id_idx').on(t.orgId, t.poLineId), orgIsolation('purchase_order_allocations')]
)

/**
 * One row per receipt against a line: which stock movement it was, so undoing
 * it reverses exactly that movement (reverseTransaction).
 */
export const poLineReceipts = pgTable(
  'po_line_receipts',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id, { onDelete: 'cascade' }),
    allocationId: uuid('allocation_id'),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    quantity: integer('quantity').notNull(),
    looseUnits: integer('loose_units'),
    /** What these units were costed at on the shelf (the line's price, plus a case adjustment's share). */
    costCents: cents('cost_cents').notNull(),
    /** The case adjustment these units carry, if any. */
    adjustmentId: uuid('adjustment_id'),
    /** The inventory ledger row (receiveStock's transactionId) and the layer it opened. */
    transactionId: uuid('transaction_id').notNull(),
    lotId: uuid('lot_id').notNull(),
    /** Case (or box) numbers minted on arrival. */
    serials: text('serials').array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('po_line_receipts_org_id_idx').on(t.orgId, t.poId),
    index('po_line_receipts_org_line_idx').on(t.orgId, t.poLineId),
    orgIsolation('po_line_receipts')
  ]
)

/** Money paid against an order, one row per payment. Always positive. */
export const purchaseOrderPayments = pgTable(
  'purchase_order_payments',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    amountCents: cents('amount_cents').notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdByName: text('created_by_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('purchase_order_payments_org_id_idx').on(t.orgId, t.poId, t.createdAt), orgIsolation('purchase_order_payments')]
)

/**
 * Money on an order that bought no goods: a credit (negative) or a charge
 * (positive). On the whole order, or on some units of one line, which then
 * carry their share of it as cost on the shelf.
 */
export const purchaseOrderAdjustments = pgTable(
  'purchase_order_adjustments',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    amountCents: cents('amount_cents').notNull(),
    note: text('note'),
    poLineId: uuid('po_line_id').references(() => purchaseOrderLines.id, { onDelete: 'cascade' }),
    /** Units of that line it is on (a whole number of stock units). */
    quantity: integer('quantity'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('purchase_order_adjustments_org_id_idx').on(t.orgId, t.poId), orgIsolation('purchase_order_adjustments')]
)

/** Parcels on an order: tracking number, carrier, service, what the label cost. */
export const purchaseOrderParcels = pgTable(
  'purchase_order_parcels',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    trackingNumber: text('tracking_number'),
    carrier: text('carrier'),
    service: text('service'),
    labelCostCents: cents('label_cost_cents'),
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('purchase_order_parcels_org_id_idx').on(t.orgId, t.poId), orgIsolation('purchase_order_parcels')]
)

/**
 * The order's history: everything done to it and who did it. Not tied to the
 * order by a foreign key, so the line saying it was deleted outlives it.
 */
export const purchaseOrderEvents = pgTable(
  'purchase_order_events',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    poId: uuid('po_id').notNull(),
    poNumber: text('po_number').notNull(),
    /** created | stage | paid | unpaid | payment | payment_removed | received | line | price | freight | adjustment | routing | supplier | parcel | label | deleted | note */
    kind: text('kind').notNull(),
    fromStage: text('from_stage'),
    toStage: text('to_stage'),
    detail: text('detail'),
    amountCents: cents('amount_cents'),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('purchase_order_events_org_id_idx').on(t.orgId, t.poId, t.createdAt), index('purchase_order_events_org_kind_idx').on(t.orgId, t.kind, t.createdAt), orgIsolation('purchase_order_events')]
)

/** One press of "Get the sheet": a run of case labels printed. */
export const receivingLabelBatches = pgTable(
  'receiving_label_batches',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    labelCount: integer('label_count').notNull().default(0),
    printedBy: uuid('printed_by').references(() => users.id, { onDelete: 'set null' }),
    printedByName: text('printed_by_name'),
    printedAt: timestamp('printed_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('receiving_label_batches_org_id_idx').on(t.orgId, t.printedAt), orgIsolation('receiving_label_batches')]
)

/**
 * Each case label on a sheet, snapshotted: what the sticker said (the name
 * and SKU as they were), and which order brought the case in. A case number
 * with a row here has been printed.
 */
export const receivingLabelUnits = pgTable(
  'receiving_label_units',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => receivingLabelBatches.id, { onDelete: 'cascade' }),
    serial: text('serial').notNull(),
    kind: text('kind').notNull().default('case'),
    productId: uuid('product_id').references(() => inventoryProducts.id, { onDelete: 'set null' }),
    productName: text('product_name').notNull(),
    sku: text('sku').notNull().default(''),
    poId: uuid('po_id'),
    poNumber: text('po_number'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('receiving_label_units_org_id_idx').on(t.orgId, t.batchId),
    index('receiving_label_units_org_serial_idx').on(t.orgId, t.serial),
    index('receiving_label_units_org_po_idx').on(t.orgId, t.poId),
    orgIsolation('receiving_label_units')
  ]
)

export const PURCHASING_TABLES = [
  'purchase_orders',
  'purchase_order_lines',
  'purchase_order_allocations',
  'po_line_receipts',
  'purchase_order_payments',
  'purchase_order_adjustments',
  'purchase_order_parcels',
  'purchase_order_events',
  'receiving_label_batches',
  'receiving_label_units'
] as const
