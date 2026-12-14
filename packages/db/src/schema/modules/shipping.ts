import { bigint, boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { idColumn, orgIdColumn, orgIsolation } from '../business'
import { users } from '../platform'

/**
 * SHIPPING: a streamer's marketplace packing slips become shows, breaks,
 * buyers, cards and packages; the floor works them through the bench and out
 * the door.
 *
 * Everything for one show hangs off ship_shows and goes with it (ON DELETE
 * CASCADE): finishing a show, or deleting the upload that brought it, takes
 * its breaks, buyers, cards, packages, claims and photos off the floor in one
 * delete. What must outlive a show (the import history, snapshots, the work
 * log, supplies) does not reference it.
 *
 * Money is bigint cents, a parcel's weight integer tenths of an ounce.
 */

const at = (name: string) => timestamp(name, { withTimezone: true })
const byUser = (name: string) => uuid(name).references(() => users.id, { onDelete: 'set null' })
const created = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

/** One upload of slip PDFs. Stays in the history after its shows are finished. */
export const shipImports = pgTable(
  'ship_imports',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    name: text('name').notNull(),
    filename: text('filename').notNull(),
    kind: text('kind').notNull().default('pdf'),
    /** What the upload held: buyers, breaks, cards, value in cents, warnings. */
    counts: jsonb('counts').notNull(),
    /** The import this one corrected, when it replaced a show already on the floor. */
    carriedFrom: uuid('carried_from'),
    createdBy: byUser('created_by'),
    createdAt: created()
  },
  (t) => [index('ship_imports_org_id_idx').on(t.orgId, t.createdAt), orgIsolation('ship_imports')]
)

/** A show on the floor: one slip PDF, one night (or one stream of it). */
export const shipShows = pgTable(
  'ship_shows',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    importId: uuid('import_id')
      .notNull()
      .references(() => shipImports.id, { onDelete: 'cascade' }),
    /** Typed by whoever uploaded it; blank reads as the event name. */
    name: text('name'),
    eventName: text('event_name').notNull().default(''),
    eventDate: date('event_date'),
    stream: integer('stream').notNull().default(1),
    streamsOnDate: integer('streams_on_date').notNull().default(1),
    filename: text('filename').notNull().default(''),
    /** The league the upload was read as. */
    sport: text('sport'),
    /** The Streaming module's show, once linked. Kept loose on purpose. */
    streamSessionId: uuid('stream_session_id'),
    finishedAt: at('finished_at'),
    finishedBy: byUser('finished_by'),
    createdAt: created()
  },
  (t) => [index('ship_shows_org_id_idx').on(t.orgId, t.eventDate), index('ship_shows_import_idx').on(t.orgId, t.importId), orgIsolation('ship_shows')]
)

/** The slip PDF itself, in object storage under org/{orgId}/shipping/slips/. */
export const shipDocuments = pgTable(
  'ship_documents',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shipShows.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    storageKey: text('storage_key').notNull(),
    pageCount: integer('page_count').notNull().default(0),
    byteSize: integer('byte_size').notNull().default(0),
    createdAt: created()
  },
  (t) => [index('ship_documents_org_id_idx').on(t.orgId, t.showId), orgIsolation('ship_documents')]
)

export const shipBreaks = pgTable(
  'ship_breaks',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shipShows.id, { onDelete: 'cascade' }),
    /** "11", "11A": as the slip printed it. */
    breakLabel: text('break_label').notNull(),
    breakNumber: integer('break_number').notNull(),
    /** Set when this break was read against another league than the show's. */
    sport: text('sport'),
    status: text('status').notNull().default('pending'),
    sleevedAt: at('sleeved_at'),
    sleevedBy: byUser('sleeved_by'),
    sortedAt: at('sorted_at'),
    sortedBy: byUser('sorted_by'),
    /** Teams covered against the full slate, and collisions. */
    audit: jsonb('audit'),
    createdAt: created()
  },
  (t) => [
    index('ship_breaks_org_id_idx').on(t.orgId, t.showId),
    uniqueIndex('ship_breaks_org_show_label_uq').on(t.orgId, t.showId, t.breakLabel),
    orgIsolation('ship_breaks')
  ]
)

/** A buyer in one show. The same handle in two shows is two buyers with two packages. */
export const shipCustomers = pgTable(
  'ship_customers',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shipShows.id, { onDelete: 'cascade' }),
    handle: text('handle').notNull(),
    realName: text('real_name').notNull().default(''),
    address: text('address').notNull().default(''),
    isNew: boolean('is_new').notNull().default(false),
    /** The slip pages that are this buyer's, 1-based. */
    pages: jsonb('pages').$type<number[]>().notNull().default([]),
    createdAt: created()
  },
  (t) => [
    index('ship_customers_org_id_idx').on(t.orgId, t.showId),
    uniqueIndex('ship_customers_org_show_handle_uq').on(t.orgId, t.showId, t.handle),
    orgIsolation('ship_customers')
  ]
)

/** One buyer's package for one show. */
export const shipShipments = pgTable(
  'ship_shipments',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shipShows.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => shipCustomers.id, { onDelete: 'cascade' }),
    trackingNumber: text('tracking_number'),
    carrier: text('carrier'),
    serviceType: text('service_type'),
    weightTenthsOz: integer('weight_tenths_oz'),
    statusCode: text('status_code').notNull().default('not_shipped'),
    statusSetAt: at('status_set_at'),
    statusSetBy: byUser('status_set_by'),
    /** 'manual' when a person set it, 'file' when a tracking file did. */
    statusSource: text('status_source'),
    notes: text('notes'),
    packedAt: at('packed_at'),
    packedBy: byUser('packed_by'),
    onHold: boolean('on_hold').notNull().default(false),
    heldReason: text('held_reason'),
    queueOrder: integer('queue_order').notNull().default(0),
    specialRequest: text('special_request'),
    specialRequestAt: at('special_request_at'),
    specialRequestBy: byUser('special_request_by'),
    /** Why the package was packed with a different number of photos than expected. */
    photoOverride: text('photo_override'),
    createdAt: created(),
    updatedAt: at('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date())
  },
  (t) => [
    index('ship_shipments_org_id_idx').on(t.orgId, t.showId),
    uniqueIndex('ship_shipments_org_customer_uq').on(t.orgId, t.customerId),
    index('ship_shipments_tracking_idx').on(t.orgId, t.trackingNumber),
    orgIsolation('ship_shipments')
  ]
)

/** One card a buyer bought: a team in a break, or a loose card with no break. */
export const shipTeamSlots = pgTable(
  'ship_team_slots',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shipShows.id, { onDelete: 'cascade' }),
    breakId: uuid('break_id').references(() => shipBreaks.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => shipCustomers.id, { onDelete: 'cascade' }),
    breakLabel: text('break_label'),
    breakNumber: integer('break_number'),
    /** 'giveaway' or 'nobreak' for a card with no break. */
    looseKind: text('loose_kind'),
    teamName: text('team_name').notNull(),
    /** The marketplace's order number, as printed. */
    orderRef: text('order_ref'),
    priceCents: bigint('price_cents', { mode: 'number' }).notNull().default(0),
    isGiveaway: boolean('is_giveaway').notNull().default(false),
    topSleevedAt: at('top_sleeved_at'),
    topSleevedBy: byUser('top_sleeved_by'),
    /** Step 3: stickered and team-bagged into the break box. */
    baggedAt: at('bagged_at'),
    baggedBy: byUser('bagged_by'),
    /** Step 4: gathered into the buyer's package. */
    pickedAt: at('picked_at'),
    pickedBy: byUser('picked_by'),
    slipPage: integer('slip_page'),
    slipPosition: integer('slip_position'),
    createdAt: created()
  },
  (t) => [
    index('ship_team_slots_org_id_idx').on(t.orgId, t.showId),
    index('ship_team_slots_break_idx').on(t.orgId, t.breakId),
    index('ship_team_slots_customer_idx').on(t.orgId, t.customerId),
    orgIsolation('ship_team_slots')
  ]
)

/** Teams nobody bought still get bagged (to the house); their ticks live here. */
export const shipBreakTeamBags = pgTable(
  'ship_break_team_bags',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    breakId: uuid('break_id')
      .notNull()
      .references(() => shipBreaks.id, { onDelete: 'cascade' }),
    teamName: text('team_name').notNull(),
    baggedAt: at('bagged_at'),
    baggedBy: byUser('bagged_by'),
    createdAt: created()
  },
  (t) => [
    index('ship_break_team_bags_org_id_idx').on(t.orgId, t.breakId),
    uniqueIndex('ship_break_team_bags_org_break_team_uq').on(t.orgId, t.breakId, t.teamName),
    orgIsolation('ship_break_team_bags')
  ]
)

/** Something the slip reader could not read cleanly. Never blocks work. */
export const shipWarnings = pgTable(
  'ship_warnings',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shipShows.id, { onDelete: 'cascade' }),
    page: integer('page'),
    message: text('message').notNull(),
    rawText: text('raw_text'),
    status: text('status').notNull().default('open'),
    note: text('note'),
    handledAt: at('handled_at'),
    handledBy: byUser('handled_by'),
    createdAt: created()
  },
  (t) => [index('ship_warnings_org_id_idx').on(t.orgId, t.showId), orgIsolation('ship_warnings')]
)

/** Crew handout: who is sorting which break. */
export const shipBreakAssignments = pgTable(
  'ship_break_assignments',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    breakId: uuid('break_id')
      .notNull()
      .references(() => shipBreaks.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    note: text('note'),
    assignedBy: byUser('assigned_by'),
    assignedAt: created()
  },
  (t) => [
    index('ship_break_assignments_org_id_idx').on(t.orgId, t.breakId),
    uniqueIndex('ship_break_assignments_org_break_user_uq').on(t.orgId, t.breakId, t.userId),
    orgIsolation('ship_break_assignments')
  ]
)

/** A station holding a package for picking or packing. See stations.ts in the domain. */
export const shipWorkClaims = pgTable(
  'ship_work_claims',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    shipmentId: uuid('shipment_id')
      .notNull()
      .references(() => shipShipments.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    stationId: text('station_id').notNull(),
    /** The person at the bench; on a shared bench account, not the one signed in. */
    operatorId: byUser('operator_id'),
    loginUserId: byUser('login_user_id'),
    claimedAt: at('claimed_at').notNull().defaultNow(),
    heartbeatAt: at('heartbeat_at').notNull().defaultNow(),
    finishedAt: at('finished_at'),
    releasedAt: at('released_at'),
    supersedes: uuid('supersedes'),
    note: text('note')
  },
  (t) => [
    index('ship_work_claims_org_id_idx').on(t.orgId, t.shipmentId),
    index('ship_work_claims_station_idx').on(t.orgId, t.stationId),
    orgIsolation('ship_work_claims')
  ]
)

/** Who is standing at a bench and which job they are doing. */
export const shipStationSessions = pgTable(
  'ship_station_sessions',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    stationId: text('station_id').notNull(),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    loginUserId: byUser('login_user_id'),
    startedAt: at('started_at').notNull().defaultNow(),
    seenAt: at('seen_at').notNull().defaultNow(),
    endedAt: at('ended_at')
  },
  (t) => [
    index('ship_station_sessions_org_id_idx').on(t.orgId),
    uniqueIndex('ship_station_sessions_org_station_uq').on(t.orgId, t.stationId),
    orgIsolation('ship_station_sessions')
  ]
)

/** Timed bench work (sleeve, sort, bag, pick, pack, ship). Outlives the show it was about. */
export const shipWorkLog = pgTable(
  'ship_work_log',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    kind: text('kind').notNull(),
    subjectId: uuid('subject_id').notNull(),
    showId: uuid('show_id'),
    breakLabel: text('break_label'),
    userId: byUser('user_id'),
    finishedAt: at('finished_at').notNull(),
    units: integer('units').notNull().default(1),
    createdAt: created()
  },
  (t) => [index('ship_work_log_org_id_idx').on(t.orgId, t.finishedAt), orgIsolation('ship_work_log')]
)

/** A dated capture of a show's report. Survives the show leaving the floor. */
export const shipSnapshots = pgTable(
  'ship_snapshots',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    name: text('name').notNull(),
    showId: uuid('show_id'),
    eventDate: date('event_date'),
    payload: jsonb('payload').notNull(),
    createdBy: byUser('created_by'),
    createdAt: created()
  },
  (t) => [index('ship_snapshots_org_id_idx').on(t.orgId, t.createdAt), orgIsolation('ship_snapshots')]
)

/** Floor-wide choices, such as which show everyone is on. */
export const shipSettings = pgTable(
  'ship_settings',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    key: text('key').notNull(),
    value: jsonb('value'),
    updatedAt: at('updated_at').notNull().defaultNow()
  },
  (t) => [index('ship_settings_org_id_idx').on(t.orgId), uniqueIndex('ship_settings_org_key_uq').on(t.orgId, t.key), orgIsolation('ship_settings')]
)

/** Pack photos: the cards laid out, then the sealed box. Files under org/{orgId}/shipping/photos/. */
export const shipPackPhotos = pgTable(
  'ship_pack_photos',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    shipmentId: uuid('shipment_id')
      .notNull()
      .references(() => shipShipments.id, { onDelete: 'cascade' }),
    /** 'products' or 'box'. */
    kind: text('kind').notNull(),
    storageKey: text('storage_key').notNull(),
    contentType: text('content_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    fileName: text('file_name').notNull(),
    createdBy: byUser('created_by'),
    createdAt: created()
  },
  (t) => [index('ship_pack_photos_org_id_idx').on(t.orgId, t.shipmentId), orgIsolation('ship_pack_photos')]
)

/** Packing supplies on the shelf: mailers, sleeves, labels. */
export const shipSupplies = pgTable(
  'ship_supplies',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    name: text('name').notNull(),
    unit: text('unit').notNull().default('each'),
    quantity: integer('quantity').notNull().default(0),
    /** What one item costs, in cents. */
    unitCostCents: bigint('unit_cost_cents', { mode: 'number' }).notNull().default(0),
    itemsPerUnit: integer('items_per_unit').notNull().default(1),
    reorderPoint: integer('reorder_point').notNull().default(0),
    recurring: boolean('recurring').notNull().default(false),
    reorderUrl: text('reorder_url'),
    notes: text('notes'),
    /** Which line of the supply plan this supply answers, if any. */
    shipRole: text('ship_role'),
    createdAt: created(),
    updatedAt: at('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date())
  },
  (t) => [
    index('ship_supplies_org_id_idx').on(t.orgId),
    uniqueIndex('ship_supplies_org_role_uq').on(t.orgId, t.shipRole),
    orgIsolation('ship_supplies')
  ]
)

/** Every change to a supply's count: bought, used, counted. */
export const shipSupplyTransactions = pgTable(
  'ship_supply_transactions',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    supplyId: uuid('supply_id')
      .notNull()
      .references(() => shipSupplies.id, { onDelete: 'cascade' }),
    /** 'purchase', 'use' or 'adjust'. */
    type: text('type').notNull(),
    quantityChange: integer('quantity_change').notNull(),
    units: integer('units'),
    itemsPerUnit: integer('items_per_unit'),
    unitCostCents: bigint('unit_cost_cents', { mode: 'number' }),
    totalCents: bigint('total_cents', { mode: 'number' }),
    note: text('note'),
    actorId: byUser('actor_id'),
    createdAt: created()
  },
  (t) => [index('ship_supply_transactions_org_id_idx').on(t.orgId, t.supplyId), orgIsolation('ship_supply_transactions')]
)

/** A supply order on its way: ordered, in transit, delivered (which stocks the shelf) or cancelled. */
export const shipSupplyOrders = pgTable(
  'ship_supply_orders',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    supplyId: uuid('supply_id')
      .notNull()
      .references(() => shipSupplies.id, { onDelete: 'cascade' }),
    units: integer('units').notNull(),
    itemsPerUnit: integer('items_per_unit').notNull(),
    totalCents: bigint('total_cents', { mode: 'number' }).notNull().default(0),
    status: text('status').notNull().default('ordered'),
    note: text('note'),
    actorId: byUser('actor_id'),
    orderedAt: at('ordered_at'),
    inTransitAt: at('in_transit_at'),
    deliveredAt: at('delivered_at'),
    cancelledAt: at('cancelled_at'),
    createdAt: created()
  },
  (t) => [index('ship_supply_orders_org_id_idx').on(t.orgId, t.supplyId), orgIsolation('ship_supply_orders')]
)

/**
 * SHIPPING module tables. Every table: orgIdColumn(), an org_id index,
 * org_id in every unique key, orgIsolation('<table>'), money as bigint cents,
 * quantities as integers. List each table in SHIPPING_TABLES.
 */
export const SHIPPING_TABLES = [
  'ship_imports',
  'ship_shows',
  'ship_documents',
  'ship_breaks',
  'ship_customers',
  'ship_shipments',
  'ship_team_slots',
  'ship_break_team_bags',
  'ship_warnings',
  'ship_break_assignments',
  'ship_work_claims',
  'ship_station_sessions',
  'ship_work_log',
  'ship_snapshots',
  'ship_settings',
  'ship_pack_photos',
  'ship_supplies',
  'ship_supply_transactions',
  'ship_supply_orders'
] as const
