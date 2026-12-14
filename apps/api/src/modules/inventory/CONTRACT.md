# Stock and contacts: the services other modules call

Purchasing, sales orders, streaming breaks and the selling desk move stock and
name customers and suppliers through these functions only. Never write to the
inventory or contacts tables yourself: the services keep the cost layers, the
shelf counts, the ledger and the box numbers in step.

Every function takes the route's `ctx.tx` (or a worker job's `withOrg` tx) and
the workspace id (`ctx.org.id`). They run inside your transaction, so a throw
anywhere rolls the stock back with the rest of your write. **They do not write
the audit log: your route calls `ctx.audit(...)` as usual.** Call
`await stampActor(ctx.tx, ctx.user.name)` once at the top of a handler that
moves stock, so the history names the person (otherwise it says "Someone").

## Units and money

- A quantity is a whole number of **units**. For a case product with boxes per
  case set (`unitType: 'case'`, `boxesPerCase: 12`) a unit is a **box**, so one
  case is 12. For every other product a unit is its stock unit (a box, a pack,
  a single, or a case with no boxes per case). Show it with `qtyText` from the
  product, or `invDescribeQty(product, units, looseUnits)` from `@cfo/domain`.
- Costs and prices are integer cents. A cost layer holds its total cost, so a
  slice is costed exactly (`invSliceCost`): three units bought for $10.00 come
  out at 333 + 334 + 333 cents.
- People without the `costs.view` permission must never receive a cost.
  `forViewer(ctx, body)` from `inventory/view.ts` strips every cost field.

## `apps/api/src/modules/inventory/stock.ts`

```ts
receiveStock(tx, orgId, {
  productId, locationId?, quantity,
  unitCostCents? | totalCostCents?,   // omit both: valued at the product's average
  sourceKind, sourceId, sourceLabel?, // e.g. 'purchase_order', poLineId, 'PO-1001'
  vendor?, supplierId?, note?, looseUnits?, mintSerials? = true
}) -> { lotId, transactionId, locationId, costCents, serials }
```
A new FIFO cost layer on the shelf, a ledger row, and a number for each case
and box (`serials`, the case numbers). `locationId` defaults to the
workspace's default location (created as "Main" if there is none).

```ts
consumeStock(tx, orgId, {
  productId, locationId?, quantity, sourceKind, sourceId, reason,
  ifShort? = 'refuse' | 'take_available',
  picks?,                 // [{ lotId, quantity }] from the cost-layer picker; default oldest first
  type? = 'consume' | 'sale', unitPriceCents?, counterparty?, contactId?
}) -> { transactionId, locationId, costCents, quantity, short,
        lots: [{ lotId, quantity, unitCostCents, costCents }] }
```
Oldest layer first. Whole cases come off sealed cases; odd boxes come off loose
boxes first, then the oldest sealed case is opened (RM's rule). **Running short:**
RM refuses a movement the shelf cannot cover, and so does this by default: a
409 `not_enough_stock` ("Only 3 boxes of … at Main.", with `details.available`).
A sales order that takes what is there and waits for the rest passes
`ifShort: 'take_available'` and reads `short`; nothing on the shelf gives
`transactionId: null, quantity: 0`. `costCents` is your COGS: store it, and the
`lots`, on your own line.

```ts
reverseTransaction(tx, orgId, { transactionId, reason }) -> { transactionIds, reversedIds }
```
Undoes one movement exactly. A departure goes back onto the very layers it
came from, at the cost it left at; an arrival comes back off its own layer and
is refused (409 `already_used`) if any of it has left since. A move between
locations reverses as a pair. A movement can be reversed once (409
`already_reversed`); a reversal cannot be reversed (409 `not_reversible`).
Undo your sale or receipt by reversing the `transactionId` you stored.

```ts
adjustStock(tx, orgId, { productId, locationId?, change, reason, picks?, unitCostCents? })
transferStock(tx, orgId, { productId, fromLocationId, toLocationId, quantity, reason? })
onHand(tx, orgId, productId, locationId?) -> { quantity, looseUnits, costCents }
onHandByLocation(tx, productIds?) -> Map<productId, Map<locationId, { quantity, looseUnits }>>
listOpenLots(tx, productId, locationId) -> layers oldest first (for a cost-layer picker)
defaultLocationId(tx, orgId) -> string
getStockProduct(tx, productId) -> { id, name, unitType, boxesPerCase, packsPerBox, avgCostCents } (404 'That product')
```
An adjustment never takes a shelf below zero ("Adjustment would make stock
negative."). Found stock is valued at what that shelf already costs on average.

Stock errors are `StockError` (an `HttpError`, status 409) with a `code`:
`not_enough_stock`, `already_used`, `already_reversed`, `not_reversible`,
`bad_lot_picks`, `location_retired`, `invalid_quantity`, `invalid_cost`.

**Hooks.** `onStockLanded(fn)` runs `fn(tx, orgId, { productId, locationId,
sourceKind, sourceId })` after units land on a shelf (a receipt, found stock, a
transfer in, a reversed departure; not a stock count). A sales module uses it
to fill orders waiting for stock. A failing hook is rolled back on its own and
never stops the stock. `registerProductDeleteGuard(fn)` (in `products.ts`):
return a sentence to stop a product being deleted while your records use it.

## `apps/api/src/modules/contacts/service.ts`

```ts
getContact(tx, id) -> Contact        // follows a combined record to the one kept; 404 'That contact'
getContacts(tx, ids) -> Map<id, Contact>
searchContacts(tx, { q?, role?: 'customer' | 'supplier', includeRetired?, limit? }) -> ContactSummary[]
createContact(tx, orgId, { name, isCustomer?, isSupplier?, email?, phone?, terms?, taxExempt?, bill?, ship?, ... }) -> Contact
ensureContact(tx, orgId, name, role) -> { contact, created }   // the contact for a name typed on an order
findContactByName(tx, name, { includeAliases? }) -> Contact | null
```
`createContact` refuses a name an active contact already has: 409
`contact_exists` with `details.existingId`. A contact is a customer, a
supplier, or both; `terms` (default "Due on receipt"), `taxExempt` and
`taxExemptId` are on every record.

When two contacts are combined, the kept one inherits everything. Register how
your records point at contacts so they follow:

```ts
registerContactReferences({
  label: 'sales orders',
  count: async (tx, contactIds) => Map<contactId, number>,
  repoint: async (tx, fromIds, toId) => { /* update your rows */ }
})
```

## Web pickers

```tsx
import { ContactPicker, type ContactPick } from '../contacts/ContactPicker'
<ContactPicker role="customer" value={buyer} onChange={setBuyer} />

import { ProductPicker, type ProductPick } from '../inventory/ProductPicker'
<ProductPicker value={product} onChange={setProduct} locationId={shelfId} inStockOnly />
```
The contact picker searches as you type and offers "+ Add “name” as a new
customer" to people who may add contacts. The product picker searches name,
SKU and barcode, shows what is on hand, and picks straight away on Enter when
a scanned barcode or SKU matches exactly one product.

## HTTP routes you can call from screens

- `GET /api/o/:slug/contacts?q=&role=customer|supplier|all&limit=` -> `{ contacts }`
- `GET /api/o/:slug/contacts/:contactId`, `POST /api/o/:slug/contacts`
- `GET /api/o/:slug/inventory/products?q=&locationId=&stock=in|out|low&limit=` -> `{ products }`
- `GET /api/o/:slug/inventory/products/:productId`, `GET /api/o/:slug/inventory/locations`
- `GET /api/o/:slug/inventory/products/:productId/lots?locationId=` (the cost-layer picker)
