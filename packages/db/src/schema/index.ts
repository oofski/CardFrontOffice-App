import { CORE_BUSINESS_TABLES } from './business'
import { MODULE_TABLES } from './modules'

export * from './platform'
export * from './business'
export * from './modules'

/** Every business table, for the isolation suite: core plus every module's list. */
export const BUSINESS_TABLES = [...CORE_BUSINESS_TABLES, ...MODULE_TABLES] as const
