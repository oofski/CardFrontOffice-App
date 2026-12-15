# Streaming ledger: what the finance module can read

The streaming module owns the Whatnot ledger. Finance reads these tables (through
`ctx.tx`, never with a hand-written `org_id` filter) and should reuse the pure
functions in `@cfo/domain` (`packages/domain/src/streaming/`) rather than redo the
sums. All money is integer cents (`bigint`), all rates are integer parts per
million (ppm: 80000 = 8%).

## Tables

| Table | One row is | Notes |
| --- | --- | --- |
| `whatnot_ledger_imports` | one uploaded CSV (same filename uploaded again folds into it, `uploads` counts) | `file_key` is the original under `org/{orgId}/streaming/ledger/{importId}.csv`; `warnings` jsonb |
| `whatnot_ledger_rows` | one ledger line, stored once | unique `(org_id, fingerprint)`; see below |
| `whatnot_ledger_row_imports` | "this upload also contained this row" | PK `(org_id, row_id, import_id)`; a row lives while any import holds it |
| `whatnot_ledger_quarantine` | a CSV line that could not be read even after repair | `raw_line`, `reason`; never counted |
| `whatnot_ledger_trash` | a deleted upload | `payload` jsonb holds the import, its quarantine, the removed rows and `keptRowIds`; restore puts them back |
| `whatnot_fee_periods` | the fee rates in force from a date | `commission_ppm`, `tax_ppm`, `processing_ppm`, `processing_flat_cents`, `scope` (`all`, `break_spots` or `whole_products`); no period = `STREAM_DEFAULT_FEE_RATES` |
| `whatnot_statements` | totals typed in from a Whatnot statement | compared against the ledger with `streamLedgerStatementFigures` |
| `stream_sessions` / `stream_items` | the shows and what was broken or given away on them | `stream_items.cost_cents` is the exact FIFO cost taken by `consumeStock` (or a typed cost when `cost_from = 'price'`) |
| `stream_month_closes` | a closed streaming month | `snapshot` jsonb of the figures at close; `history` jsonb of closes and reopens |

## `whatnot_ledger_rows`

- `amount_cents`: what the line paid the seller, signed (charges are negative).
  For sale rows this is the payout after Whatnot's fees; gross and fees are
  derived with `streamComputeFees` / `streamDayFigures` using the fee period
  covering the row's day.
- `bucket`: what the line is. One of `STREAM_LEDGER_BUCKETS`
  (`sale`, `product_sale`, `shipping_subsidy`, `tip`, `seller_bonus`: revenue;
  `sale_reversal`: contra revenue; `giveaway_shipping`, `shipping_charge`,
  `refund_shipping`, `show_boost`: expense; `payout`: money moving to the bank,
  **never** in a P&L; `unclassified`: counted at face value and flagged).
  `classifier_version` says which `streamClassifyLedgerRow` version sorted it;
  `POST /streaming/ledger/reattribute` files every row against the current shows again.
- `session_id` / `stream_date` / `attribution`: the show the line belongs to.
  `in_window` (inside the show's times), `own_day` (same business day, outside
  the times), `carried_back` (a tip, postage, bonus or reversal up to 36 hours after a
  show ended), `unattributed` (no show yet: "waiting for a show"). `stream_date` is the
  show's business date in the workspace zone, so a 1 AM sale after a 7 PM show
  counts on the show's day. Payout rows are never attributed. Logging or moving
  a show re-files the rows it covers.
- `break_number` and `product_name` are read off the listing title, for profit
  per break (`streamSplitByBreak`).

## The streaming P&L

`streamDayFigures(rows, items)` gives one day's statement; `streamSumFigures`
adds days. Revenue + fees always equals the sum of the non-payout rows, and
net = revenue + fees - cost of goods (the `cost_cents` of items broken and given
away that day). The lines and their labels are `STREAM_STATEMENT_LINES`.
`GET /streaming/profit` returns exactly this per day, with the breaks.

People without `costs.view` never receive cost or profit fields
(`costsFor` in `common.ts`); finance must apply the same rule.
