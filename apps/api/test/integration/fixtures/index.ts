import type { ModuleFixture } from './types'
import { contactsFixture } from './contacts'
import { inventoryFixture } from './inventory'
import { purchasingFixture } from './purchasing'
import { salesFixture } from './sales'
import { streamingFixture } from './streaming'
import { shippingFixture } from './shipping'
import { financeFixture } from './finance'
import { reportsFixture } from './reports'
import { teamFixture } from './team'
import { peopleFixture } from './people'
import { historyFixture } from './history'
import { homeFixture } from './home'
import { supplierShopsFixture } from './supplierShops'
import { correctionsFixture } from './corrections'
import { quickbooksFixture } from './quickbooks'
import { websiteFixture } from './website'
import { pricingFixture } from './pricing'

/** Run in this order: core records first, so later modules can point at them. */
export const MODULE_FIXTURES: ModuleFixture[] = [
  contactsFixture,
  inventoryFixture,
  purchasingFixture,
  salesFixture,
  streamingFixture,
  shippingFixture,
  financeFixture,
  reportsFixture,
  teamFixture,
  peopleFixture,
  historyFixture,
  homeFixture,
  supplierShopsFixture,
  correctionsFixture,
  quickbooksFixture,
  websiteFixture,
  pricingFixture
]
