# Pricing: what other modules can read and register

Pricing reads products from the inventory catalog and never writes inventory
tables. The prices people (or daily pricing) apply are kept in Pricing's own
tables, for the modules that sell to read through their own `ctx.tx`:

- `pricing_web_prices`: one row per product, `price_cents` is what the website
  should sell it for, `source` the market figure it came from
  (`dacardworld` | `steelcity` | `burbank` | `ebay`), `applied_at`.
- `pricing_ebay_prices`: one row per product, `price_cents` is what the eBay
  listing should carry. No row means "use the usual eBay price".

The catalog's own `sale_price_cents` is not changed by Pricing; the daily
pricing tab saves high bids through `PATCH /inventory/products/:productId`
from the browser, with the person's own `inventory.manage` permission.

## Hooks (`apps/api/src/modules/pricing/hooks.ts`)

```ts
registerPricingSupply(async (tx) => PricingSupplyLine[])
// { productId, units, unitCostCents (per counted unit) | null, expectedDate, since (ISO) }
```
Purchasing registers its open purchase-order lines still to arrive. Pricing
counts them as "Pending in", prices products that are only on their way, and
takes the oldest line's cost as our cost when nothing is on a shelf. With
nothing registered it reads the inventory module's `inventory_incoming` rows
that are still `expected`.

```ts
registerPricingBuyerLines(async (tx, { from, to }) => PricingBuyerLine[])
// { productId, productName, category, unitType, boxesPerCase, orderId, day,
//   customerKey, customerName, units, spendCents }
```
Sales registers its sold lines (business dates `from`..`to`, both counted) for
the "Top buyer" column. Shown only to people with `orders.view`.

## eBay keys

`EBAY_CLIENT_ID` and `EBAY_CLIENT_SECRET` (the Production keyset) are a
platform-wide setting from the environment. Without them the screens say
pricing lookups are not connected yet; store prices and everything else work.
