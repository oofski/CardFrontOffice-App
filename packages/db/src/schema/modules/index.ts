/**
 * MODULE TABLES, one file per module. Each file exports its tables and a
 * <MODULE>_TABLES list; MODULE_TABLES below joins them for the isolation suite.
 * Use orgIdColumn(), idColumn() and orgIsolation() from ../business for every table.
 */
export * from './home'
import { HOME_TABLES } from './home'
export * from './streaming'
import { STREAMING_TABLES } from './streaming'
export * from './shipping'
import { SHIPPING_TABLES } from './shipping'
export * from './contacts'
import { CONTACTS_TABLES } from './contacts'
export * from './inventory'
import { INVENTORY_TABLES } from './inventory'
export * from './purchasing'
import { PURCHASING_TABLES } from './purchasing'
export * from './sales'
import { SALES_TABLES } from './sales'
export * from './quickbooks'
import { QUICKBOOKS_TABLES } from './quickbooks'
export * from './finance'
import { FINANCE_TABLES } from './finance'
export * from './reports'
import { REPORTS_TABLES } from './reports'
export * from './team'
import { TEAM_TABLES } from './team'
export * from './people'
import { PEOPLE_TABLES } from './people'
export * from './history'
import { HISTORY_TABLES } from './history'
export * from './supplierShops'
import { SUPPLIER_SHOPS_TABLES } from './supplierShops'
export * from './corrections'
import { CORRECTIONS_TABLES } from './corrections'
export * from './website'
import { WEBSITE_TABLES } from './website'
export * from './pricing'
import { PRICING_TABLES } from './pricing'

/** Every module table, in module order. */
export const MODULE_TABLES = [...HOME_TABLES, ...STREAMING_TABLES, ...SHIPPING_TABLES, ...CONTACTS_TABLES, ...INVENTORY_TABLES, ...PURCHASING_TABLES, ...SALES_TABLES, ...QUICKBOOKS_TABLES, ...FINANCE_TABLES, ...REPORTS_TABLES, ...TEAM_TABLES, ...PEOPLE_TABLES, ...HISTORY_TABLES, ...SUPPLIER_SHOPS_TABLES, ...CORRECTIONS_TABLES, ...WEBSITE_TABLES, ...PRICING_TABLES] as const
