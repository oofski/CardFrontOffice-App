import type { OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { registerBenchRoutes } from './bench'
import { registerBreakRoutes } from './breaks'
import { registerCrewRoutes } from './crew'
import { registerImportRoutes } from './imports'
import { registerOrderRoutes } from './orders'
import { registerPhotoRoutes } from './photos'
import { registerReportRoutes } from './reports'
import { registerShowRoutes } from './shows'
import { registerSupplyRoutes } from './supplies'

/**
 * Shipping: packing slips in, pick lists and a bench out. Every route is a
 * workspace route (ctx.tx is already scoped), and every file goes through
 * deps.storage under the workspace's own prefix.
 */
export function registerShippingRoutes(r: OrgRouter, deps: ModuleDeps): void {
  registerImportRoutes(r, deps.storage)
  registerShowRoutes(r, deps.storage)
  registerBreakRoutes(r)
  registerOrderRoutes(r, deps.storage)
  registerBenchRoutes(r)
  registerPhotoRoutes(r, deps.storage)
  registerCrewRoutes(r)
  registerReportRoutes(r)
  registerSupplyRoutes(r)
}
