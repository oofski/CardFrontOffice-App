import type { OrgRouter } from '../platform/orgRoute'
import type { Storage } from '../storage'
import { registerNotesRoutes } from './notes/routes'
import { registerHomeRoutes } from './home/routes'
import { registerStreamingRoutes } from './streaming/routes'
import { registerShippingRoutes } from './shipping/routes'
import { registerContactsRoutes } from './contacts/routes'
import { registerInventoryRoutes } from './inventory/routes'
import { registerPurchasingRoutes } from './purchasing/routes'
import { registerSalesRoutes } from './sales/routes'
import { registerQuickbooksRoutes } from './quickbooks/routes'
import { registerFinanceRoutes } from './finance/routes'
import { registerReportsRoutes } from './reports/routes'
import { registerTeamRoutes } from './team/routes'
import { registerPeopleRoutes } from './people/routes'
import { registerHistoryRoutes } from './history/routes'
import { registerSupplierShopsRoutes } from './supplierShops/routes'
import { registerCorrectionsRoutes } from './corrections/routes'
import { registerWebsiteRoutes } from './website/routes'
import { registerPricingRoutes } from './pricing/routes'

/**
 * What modules get besides the router. Files go through `storage` under
 * orgKey(ctx.org.id, '<module>', ...) and are served only by signed URLs.
 */
export interface ModuleDeps {
  storage: Storage
}

/** Every module's workspace routes. Order matters only for readability. */
export function registerModuleRoutes(r: OrgRouter, deps: ModuleDeps): void {
  registerNotesRoutes(r)
  registerHomeRoutes(r, deps)
  registerStreamingRoutes(r, deps)
  registerShippingRoutes(r, deps)
  registerContactsRoutes(r, deps)
  registerInventoryRoutes(r, deps)
  registerPurchasingRoutes(r, deps)
  registerSalesRoutes(r, deps)
  registerQuickbooksRoutes(r, deps)
  registerFinanceRoutes(r, deps)
  registerReportsRoutes(r, deps)
  registerTeamRoutes(r, deps)
  registerPeopleRoutes(r, deps)
  registerHistoryRoutes(r, deps)
  registerSupplierShopsRoutes(r, deps)
  registerCorrectionsRoutes(r, deps)
  registerWebsiteRoutes(r, deps)
  registerPricingRoutes(r, deps)
}
