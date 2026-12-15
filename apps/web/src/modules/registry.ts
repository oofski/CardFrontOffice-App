import type { ComponentType } from 'react'
import type { ModuleKey } from '@cfo/entitlements'
import HomeModule, { ready as homeReady } from './home'
import StreamingModule, { ready as streamingReady } from './streaming'
import ShippingModule, { ready as shippingReady } from './shipping'
import ContactsModule, { ready as contactsReady } from './contacts'
import InventoryModule, { ready as inventoryReady } from './inventory'
import PurchasingModule, { ready as purchasingReady } from './purchasing'
import SalesModule, { ready as salesReady } from './sales'
import QuickbooksModule, { ready as quickbooksReady } from './quickbooks'
import FinanceModule, { ready as financeReady } from './finance'
import ReportsModule, { ready as reportsReady } from './reports'
import TeamModule, { ready as teamReady } from './team'
import PeopleModule, { ready as peopleReady } from './people'
import HistoryModule, { ready as historyReady } from './history'
import SupplierShopsModule, { ready as supplierShopsReady } from './supplierShops'
import CorrectionsModule, { ready as correctionsReady } from './corrections'
import WebsiteModule, { ready as websiteReady } from './website'
import PricingModule, { ready as pricingReady } from './pricing'

export interface ModuleScreen {
  Screen: ComponentType
  ready: boolean
}

/** Each module's root screen. Notes has its own route and is not listed. */
export const MODULE_SCREENS: Partial<Record<ModuleKey, ModuleScreen>> = {
  home: { Screen: HomeModule, ready: homeReady },
  streaming: { Screen: StreamingModule, ready: streamingReady },
  shipping: { Screen: ShippingModule, ready: shippingReady },
  contacts: { Screen: ContactsModule, ready: contactsReady },
  inventory: { Screen: InventoryModule, ready: inventoryReady },
  purchasing: { Screen: PurchasingModule, ready: purchasingReady },
  sales: { Screen: SalesModule, ready: salesReady },
  quickbooks: { Screen: QuickbooksModule, ready: quickbooksReady },
  finance: { Screen: FinanceModule, ready: financeReady },
  reports: { Screen: ReportsModule, ready: reportsReady },
  team: { Screen: TeamModule, ready: teamReady },
  people: { Screen: PeopleModule, ready: peopleReady },
  history: { Screen: HistoryModule, ready: historyReady },
  supplier_shops: { Screen: SupplierShopsModule, ready: supplierShopsReady },
  corrections: { Screen: CorrectionsModule, ready: correctionsReady },
  website: { Screen: WebsiteModule, ready: websiteReady },
  pricing: { Screen: PricingModule, ready: pricingReady }
}
