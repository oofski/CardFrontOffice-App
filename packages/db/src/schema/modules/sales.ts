import { sql } from 'drizzle-orm'
import { bigint, boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { idColumn, orgIdColumn, orgIsolation, timestampColumns } from '../business'
import { users } from '../platform'
import { contacts } from './contacts'
import { inventoryProducts, stockLocations } from './inventory'

/**
 * SALES module tables: sales orders (RM's invoices), their lines, the stock
 * they took, payments, parcels, returns, the order's own history, and
 * consignment orders. Ported from RM's invoices, invoice_lines,
 * invoice_line_allocations, invoice_stock_moves, invoice_payments,
 * order_shipments, order_shipment_lines, order_documents, order_events,
 * sales_returns, sale_purchase_links, consignments and consignment_orders.
 *
 * Every table: org_id, an org_id index, org_id in every unique key, forced
 * row-level security. Money is integer cents; quantities are whole numbers.
 * Business days ('YYYY-MM-DD') are `date` columns in the workspace's zone.
 *
 * A LINE'S QUANTITY IS IN ITS SELL UNIT (cases, boxes, packs ...), because that
 * is what the buyer is billed for. `units_per` says how many stock units one
 * sell unit takes off the shelf (12 for a case of a 12-box product), so the
 * stock walk is always quantity × units_per whole units.
 */

const cents = (name: string) => bigint(name, { mode: 'number' })

/** One sale: who bought, what was agreed, how it is paid, and where it stands. */
export const salesOrders = pgTable(
  'sales_orders',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    /** SO-1001: the order's own number, from the sales_order series. */
    number: integer('number').notNull(),
    /** The invoice number, given when the invoice is issued (the invoice series). */
    invoiceNumber: integer('invoice_number'),
    customerId: uuid('customer_id').references(() => contacts.id, { onDelete: 'set null' }),
    /** A snapshot: renaming the buyer later does not rewrite a document already sent. */
    customerName: text('customer_name').notNull(),
    email: text('email'),
    billLine1: text('bill_line1'),
    billLine2: text('bill_line2'),
    billCity: text('bill_city'),
    billRegion: text('bill_region'),
    billPostalCode: text('bill_postal_code'),
    billCountry: text('bill_country'),
    /** Who the parcel is addressed to when that is not the buyer. */
    shipName: text('ship_name'),
    shipLine1: text('ship_line1'),
    shipLine2: text('ship_line2'),
    shipCity: text('ship_city'),
    shipRegion: text('ship_region'),
    shipPostalCode: text('ship_postal_code'),
    shipCountry: text('ship_country'),
    terms: text('terms').notNull().default('Due on receipt'),
    invoiceDate: date('invoice_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    /** The order's shelf: lines left on "same as order" come off it. Null = the workspace's default. */
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'set null' }),
    memo: text('memo'),
    message: text('message'),
    className: text('class_name'),
    /** draft | invoiced | ready | completed | void (the stored stage; the board derives its column). */
    status: text('status').notNull().default('draft'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    issuedBy: uuid('issued_by').references(() => users.id, { onDelete: 'set null' }),
    /** The goods total: the sum of the lines' agreed amounts. */
    totalCents: cents('total_cents').notNull().default(0),
    /** When the stored total last changed. */
    totalChangedAt: timestamp('total_changed_at', { withTimezone: true }),
    allowCard: boolean('allow_card').notNull().default(false),
    /** The card fee in basis points (300 = 3%), stamped when the order offers card payment. */
    cardFeeBp: integer('card_fee_bp'),
    /** 'front' | 'delivery' | null (nobody has said). */
    paymentTiming: text('payment_timing'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paidBy: uuid('paid_by').references(() => users.id, { onDelete: 'set null' }),
    paidUpFront: boolean('paid_up_front').notNull().default(false),
    paymentMethod: text('payment_method'),
    paymentReference: text('payment_reference'),
    readyToShipAt: timestamp('ready_to_ship_at', { withTimezone: true }),
    itemsInHandAt: timestamp('items_in_hand_at', { withTimezone: true }),
    itemsInHandBy: text('items_in_hand_by'),
    forceReadyAt: timestamp('force_ready_at', { withTimezone: true }),
    forceReadyBy: text('force_ready_by'),
    shippingDoneAt: timestamp('shipping_done_at', { withTimezone: true }),
    shippingDoneBy: text('shipping_done_by'),
    buyerLabelAt: timestamp('buyer_label_at', { withTimezone: true }),
    buyerLabelBy: text('buyer_label_by'),
    packReadyAt: timestamp('pack_ready_at', { withTimezone: true }),
    packReadyBy: text('pack_ready_by'),
    /** Set when marking Ready to pack moved the order on; taking the mark off moves it back. */
    packReadyMoved: boolean('pack_ready_moved').notNull().default(false),
    /** Kept for reference for whoever buys the label: whole ounces and inches. */
    weightOz: integer('weight_oz'),
    lengthIn: integer('length_in'),
    widthIn: integer('width_in'),
    heightIn: integer('height_in'),
    /** What postage cost us. Never billed, never on the invoice. Null = use the parcels' label costs. */
    shippingCostCents: cents('shipping_cost_cents'),
    /** The dropship purchase order this sale is tied to (the purchasing module's id; no key across modules). */
    sourcePoId: uuid('source_po_id'),
    lastRemindedAt: timestamp('last_reminded_at', { withTimezone: true }),
    /** For a later QuickBooks module; nothing writes these yet. */
    qboId: text('qbo_id'),
    qboSyncedAt: timestamp('qbo_synced_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdByName: text('created_by_name'),
    ...timestampColumns()
  },
  (t) => [
    index('sales_orders_org_id_idx').on(t.orgId),
    uniqueIndex('sales_orders_org_number_uq').on(t.orgId, t.number),
    uniqueIndex('sales_orders_org_invoice_number_uq').on(t.orgId, t.invoiceNumber),
    index('sales_orders_org_status_idx').on(t.orgId, t.status, t.invoiceDate),
    index('sales_orders_org_customer_idx').on(t.orgId, t.customerId),
    index('sales_orders_org_created_by_idx').on(t.orgId, t.createdBy),
    orgIsolation('sales_orders')
  ]
)

/**
 * One line. The agreed amount is the fact and may differ from quantity × rate:
 * a buyer talked down to a round number is a real deal, and recomputing it
 * would overcharge them.
 */
export const salesOrderLines = pgTable(
  'sales_order_lines',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
    productId: uuid('product_id').references(() => inventoryProducts.id, { onDelete: 'set null' }),
    /** The product's name as it stood (a snapshot), or what was typed for a freehand line. */
    item: text('item').notNull(),
    sku: text('sku'),
    description: text('description'),
    /** 'case' | 'box' | 'pack' | 'single' | 'unit': what the quantity counts. */
    sellUnit: text('sell_unit').notNull().default('unit'),
    /** Stock units one sell unit takes off the shelf. */
    unitsPer: integer('units_per').notNull().default(1),
    quantity: integer('quantity').notNull(),
    rateCents: cents('rate_cents').notNull().default(0),
    amountCents: cents('amount_cents').notNull().default(0),
    taxRate: text('tax_rate'),
    className: text('class_name'),
    /** 'stock' (off a shelf) | 'dropship' (a supplier ships it) | 'service' (no goods). */
    source: text('source').notNull().default('stock'),
    /** The shelf for a stock line; null = the order's shelf. */
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'set null' }),
    supplierName: text('supplier_name'),
    supplierId: uuid('supplier_id').references(() => contacts.id, { onDelete: 'set null' }),
    /** The purchase order whose cases this line sells, or which ships it direct (purchasing's id). */
    sourcePoId: uuid('source_po_id'),
    ...timestampColumns()
  },
  (t) => [
    index('sales_order_lines_org_id_idx').on(t.orgId),
    index('sales_order_lines_org_order_idx').on(t.orgId, t.orderId, t.position),
    index('sales_order_lines_org_product_idx').on(t.orgId, t.productId),
    orgIsolation('sales_order_lines')
  ]
)

/**
 * A line split by quantity across shelves (or part shipped direct). No rows =
 * one implicit slice of the whole line at the line's own source.
 */
export const salesLineAllocations = pgTable(
  'sales_line_allocations',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    lineId: uuid('line_id')
      .notNull()
      .references(() => salesOrderLines.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
    /** In the line's sell unit. */
    quantity: integer('quantity').notNull(),
    source: text('source').notNull().default('stock'),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'set null' }),
    supplierName: text('supplier_name'),
    supplierId: uuid('supplier_id').references(() => contacts.id, { onDelete: 'set null' }),
    sourcePoId: uuid('source_po_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('sales_line_allocations_org_id_idx').on(t.orgId), index('sales_line_allocations_org_line_idx').on(t.orgId, t.lineId), orgIsolation('sales_line_allocations')]
)

/**
 * What the order took off a shelf: one row per stock movement, with the
 * inventory transaction it made, so releasing it is an exact reversal and COGS
 * is the cost of the very layers taken.
 */
export const salesStockMoves = pgTable(
  'sales_stock_moves',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    lineId: uuid('line_id').references(() => salesOrderLines.id, { onDelete: 'set null' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => inventoryProducts.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    /** Stock units taken. */
    quantity: integer('quantity').notNull(),
    costCents: cents('cost_cents').notNull().default(0),
    /** The inventory transaction (inventory_transactions.id). */
    transactionId: uuid('transaction_id'),
    lots: jsonb('lots').$type<Array<{ lotId: string; quantity: number; unitCostCents: number; costCents: number }>>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('sales_stock_moves_org_id_idx').on(t.orgId),
    index('sales_stock_moves_org_order_idx').on(t.orgId, t.orderId),
    index('sales_stock_moves_org_product_idx').on(t.orgId, t.productId, t.locationId),
    orgIsolation('sales_stock_moves')
  ]
)

/** Money that arrived against an order, as recorded here. */
export const salesPayments = pgTable(
  'sales_payments',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    amountCents: cents('amount_cents').notNull(),
    method: text('method'),
    reference: text('reference'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('sales_payments_org_id_idx').on(t.orgId), index('sales_payments_org_order_idx').on(t.orgId, t.orderId), orgIsolation('sales_payments')]
)

/**
 * An order's own history: stage moves, payments, in hand, parcels, notes.
 * Not tied to the order by a key, so a deleted order's "deleted" line stays.
 * order_kind is 'so' (sales order) or 'cons' (consignment order).
 */
export const salesOrderEvents = pgTable(
  'sales_order_events',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    orderKind: text('order_kind').notNull().default('so'),
    orderId: uuid('order_id').notNull(),
    kind: text('kind').notNull(),
    fromStage: text('from_stage'),
    toStage: text('to_stage'),
    detail: text('detail'),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('sales_order_events_org_id_idx').on(t.orgId), index('sales_order_events_org_order_idx').on(t.orgId, t.orderKind, t.orderId, t.createdAt), orgIsolation('sales_order_events')]
)

/** One parcel. Tracking is a number typed by hand; the carrier is guessed from its shape. */
export const salesShipments = pgTable(
  'sales_shipments',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
    /** fedex | ups | usps | dhl | local (pickup or hand delivery) */
    carrier: text('carrier'),
    service: text('service'),
    trackingNumber: text('tracking_number'),
    /** What the label cost. Null = nobody has said (not the same as free). */
    labelCostCents: cents('label_cost_cents'),
    /** Which place the box left from: null = our shelf; otherwise a supplier's place key. */
    shipsFrom: text('ships_from'),
    /** The purchase order the box came from, when a supplier sent it (purchasing's id). */
    sourcePoId: uuid('source_po_id'),
    shippedAt: timestamp('shipped_at', { withTimezone: true }),
    /** Set once a person edits what is in the parcel; after that nothing refills it. */
    linesTouched: boolean('lines_touched').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [index('sales_shipments_org_id_idx').on(t.orgId), index('sales_shipments_org_order_idx').on(t.orgId, t.orderId, t.position), orgIsolation('sales_shipments')]
)

/** Which lines (and how many of each, in the line's sell unit) are in a parcel. Optional. */
export const salesShipmentLines = pgTable(
  'sales_shipment_lines',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    shipmentId: uuid('shipment_id')
      .notNull()
      .references(() => salesShipments.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    lineId: uuid('line_id')
      .notNull()
      .references(() => salesOrderLines.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull()
  },
  (t) => [
    index('sales_shipment_lines_org_id_idx').on(t.orgId),
    uniqueIndex('sales_shipment_lines_org_shipment_line_uq').on(t.orgId, t.shipmentId, t.lineId),
    orgIsolation('sales_shipment_lines')
  ]
)

/** A file kept with an order: a shipping label, mostly. The bytes are in object storage. */
export const salesDocuments = pgTable(
  'sales_documents',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    shipmentId: uuid('shipment_id').references(() => salesShipments.id, { onDelete: 'set null' }),
    kind: text('kind').notNull().default('label'),
    name: text('name').notNull(),
    contentType: text('content_type').notNull(),
    bytes: integer('bytes').notNull().default(0),
    storageKey: text('storage_key').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    uploadedByName: text('uploaded_by_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('sales_documents_org_id_idx').on(t.orgId), index('sales_documents_org_order_idx').on(t.orgId, t.orderId), orgIsolation('sales_documents')]
)

/**
 * A return or refund. The sale itself is corrected (five cases becomes four)
 * through the same stock walk an edit uses, so cost_cents is exactly what the
 * returned units cost.
 */
export const salesReturns = pgTable(
  'sales_returns',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    /** Not a key: a return that brings the whole line back takes the line off the order. */
    lineId: uuid('line_id').notNull(),
    productId: uuid('product_id').references(() => inventoryProducts.id, { onDelete: 'set null' }),
    item: text('item').notNull(),
    sellUnit: text('sell_unit').notNull().default('unit'),
    quantity: integer('quantity').notNull(),
    refundCents: cents('refund_cents').notNull(),
    restocked: boolean('restocked').notNull().default(false),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'set null' }),
    costCents: cents('cost_cents'),
    reason: text('reason'),
    returnDay: date('return_day', { mode: 'string' }).notNull(),
    /** For a later QuickBooks credit memo; nothing writes these yet. */
    qboCreditMemoId: text('qbo_credit_memo_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('sales_returns_org_id_idx').on(t.orgId), index('sales_returns_org_order_idx').on(t.orgId, t.orderId), orgIsolation('sales_returns')]
)

/** A sale and a purchase order that are one deal (a dropship). Purchasing's id; no key across modules. */
export const salesPurchaseLinks = pgTable(
  'sales_purchase_links',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    poId: uuid('po_id').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('sales_purchase_links_org_id_idx').on(t.orgId),
    uniqueIndex('sales_purchase_links_org_order_po_uq').on(t.orgId, t.orderId, t.poId),
    orgIsolation('sales_purchase_links')
  ]
)

/** The workspace's sales settings: how to pay (printed on invoices and reminders) and the card fee. */
export const salesSettings = pgTable(
  'sales_settings',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    paymentInstructions: text('payment_instructions'),
    /** Basis points: 300 = 3%. */
    cardFeeBp: integer('card_fee_bp').notNull().default(300),
    ...timestampColumns()
  },
  (t) => [index('sales_settings_org_id_idx').on(t.orgId), uniqueIndex('sales_settings_org_uq').on(t.orgId), orgIsolation('sales_settings')]
)

/**
 * A consignment order (CONS-0001): goods still ours, out with a shop that sells
 * them for us. Never on the sales board, never invoiced.
 */
export const consignmentOrders = pgTable(
  'consignment_orders',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    number: integer('number').notNull(),
    consignee: text('consignee').notNull(),
    consigneeId: uuid('consignee_id').references(() => contacts.id, { onDelete: 'set null' }),
    note: text('note'),
    shippingCostCents: cents('shipping_cost_cents'),
    /** They pay the shipping, so it is not ours. */
    shippingByThem: boolean('shipping_by_them').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdByName: text('created_by_name'),
    ...timestampColumns()
  },
  (t) => [index('consignment_orders_org_id_idx').on(t.orgId), uniqueIndex('consignment_orders_org_number_uq').on(t.orgId, t.number), orgIsolation('consignment_orders')]
)

/**
 * One item out on consignment: one product off one shelf. Sending it takes the
 * units off the shelf at their FIFO cost (so no sale or break can draw them);
 * it comes back by reversing that movement exactly.
 */
export const consignmentItems = pgTable(
  'consignment_items',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    consignmentId: uuid('consignment_id')
      .notNull()
      .references(() => consignmentOrders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => inventoryProducts.id, { onDelete: 'set null' }),
    productName: text('product_name').notNull(),
    sku: text('sku').notNull().default(''),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'set null' }),
    locationName: text('location_name').notNull().default(''),
    /** Stock units. */
    quantity: integer('quantity').notNull(),
    costCents: cents('cost_cents').notNull().default(0),
    /** out | returned | sold */
    status: text('status').notNull().default('out'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    settledDay: date('settled_day', { mode: 'string' }),
    proceedsCents: cents('proceeds_cents'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    transactionId: uuid('transaction_id'),
    lots: jsonb('lots').$type<Array<{ lotId: string; quantity: number; unitCostCents: number; costCents: number }>>().notNull().default(sql`'[]'::jsonb`),
    note: text('note'),
    ...timestampColumns()
  },
  (t) => [
    index('consignment_items_org_id_idx').on(t.orgId),
    index('consignment_items_org_order_idx').on(t.orgId, t.consignmentId),
    index('consignment_items_org_product_idx').on(t.orgId, t.productId),
    orgIsolation('consignment_items')
  ]
)

export const SALES_TABLES = [
  'sales_orders',
  'sales_order_lines',
  'sales_line_allocations',
  'sales_stock_moves',
  'sales_payments',
  'sales_order_events',
  'sales_shipments',
  'sales_shipment_lines',
  'sales_documents',
  'sales_returns',
  'sales_purchase_links',
  'sales_settings',
  'consignment_orders',
  'consignment_items'
] as const
