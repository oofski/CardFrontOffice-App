import type { OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { registerMessageRoutes } from './messageRoutes'
import { registerPayRoutes } from './payRoutes'
import { registerScheduleRoutes } from './scheduleRoutes'
import { registerSignoffRoutes } from './signoffRoutes'
import { registerStaffRoutes } from './staffRoutes'
import { registerTimeRoutes } from './timeRoutes'

/**
 * PEOPLE: the team, the schedule, the time clock and hours, pay, payroll
 * sign-off and team messages. One file per area; the shared rules (who is on
 * the team, closed payroll periods, ranges) are in ./common.
 */
export function registerPeopleRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  registerStaffRoutes(r)
  registerScheduleRoutes(r)
  registerTimeRoutes(r)
  registerPayRoutes(r)
  registerSignoffRoutes(r)
  registerMessageRoutes(r)
}
