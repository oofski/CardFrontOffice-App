import type { OrgRouter } from '../platform/orgRoute'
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
import { registerTeamRoutes } from './team/routes'
import { registerPeopleRoutes } from './people/routes'
import { registerHistoryRoutes } from './history/routes'
import { registerSupplierShopsRoutes } from './supplierShops/routes'
import { registerCorrectionsRoutes } from './corrections/routes'
import { registerWebsiteRoutes } from './website/routes'
import { registerPricingRoutes } from './pricing/routes'

/** Every module's workspace routes. Order matters only for readability. */
export function registerModuleRoutes(r: OrgRouter): void {
  registerNotesRoutes(r)
  registerHomeRoutes(r)
  registerStreamingRoutes(r)
  registerShippingRoutes(r)
  registerContactsRoutes(r)
  registerInventoryRoutes(r)
  registerPurchasingRoutes(r)
  registerSalesRoutes(r)
  registerQuickbooksRoutes(r)
  registerFinanceRoutes(r)
  registerTeamRoutes(r)
  registerPeopleRoutes(r)
  registerHistoryRoutes(r)
  registerSupplierShopsRoutes(r)
  registerCorrectionsRoutes(r)
  registerWebsiteRoutes(r)
  registerPricingRoutes(r)
}
