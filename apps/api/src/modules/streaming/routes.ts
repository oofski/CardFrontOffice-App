import { eq, sql } from 'drizzle-orm'
import { streamItems, type OrgTx } from '@cfo/db'
import type { OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { registerProductDeleteGuard } from '../inventory/products'
import { registerItemRoutes } from './items'
import { registerLedgerRoutes } from './ledger'
import { registerProfitRoutes } from './profit'
import { registerShowRoutes } from './shows'

/**
 * STREAMING: shows (live, logged afterwards, planned), what was broken and
 * given away on each at real cost, the Whatnot ledger upload, profit per
 * break and per show, month close and the break planner.
 */

/** A product broken or given away on a show is part of that show's cost; it cannot be deleted from the catalog. */
async function productOnShows(tx: OrgTx, productId: string): Promise<string | null> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(streamItems).where(eq(streamItems.productId, productId))
  const n = row?.n ?? 0
  return n > 0 ? `It was broken or given away on a show (${n} line${n === 1 ? '' : 's'}). Its cost is part of that show.` : null
}

export function registerStreamingRoutes(r: OrgRouter, deps: ModuleDeps): void {
  registerProductDeleteGuard(productOnShows)
  registerShowRoutes(r)
  registerItemRoutes(r)
  registerLedgerRoutes(r, deps)
  registerProfitRoutes(r)
}
