import type { AddOnKey, PlanKey } from './plans'

/**
 * MODULES AND FEATURES.
 *
 * A module is a sidebar entry. A feature is one capability inside it, keyed
 * '<module>.<feature>'. A module shows in the sidebar when the workspace has at
 * least one of its features.
 *
 * TIER MATRIX (check = included). Encoded below; this comment is the spec it
 * was written from and must be kept in step with it.
 *
 *   Home show-night view ............................ all plans
 *   Home dashboard, reminders ....................... solo, team, enterprise
 *   Streaming (breaks at real cost, giveaways, Whatnot ledger upload,
 *     profit per break, break planner) .............. all plans
 *   Shipping (packing-slip upload, pick lists, packing bench,
 *     show reports) ................................. all plans
 *   Shipping crew handout, shared bench accounts .... team, enterprise
 *   Inventory, purchase orders, sales orders, payments, drop-ship,
 *     consignment tracking, QuickBooks, complete P&L,
 *     month close ................................... solo, team, enterprise
 *   Finance: streaming P&L .......................... all plans
 *   Selling desk with stock holds, handoffs, rep on orders, crew and host
 *     on shows, roles editor, schedule, time clock, payroll export,
 *     team messages, who-did-what history ........... team, enterprise
 *   Phone sign-in approval .......................... team, enterprise
 *   Supplier-shop buying, owner corrections ......... enterprise
 *   Website add-on .................................. solo/team add-on, included in enterprise
 *   Pricing add-on .................................. any plan, add-on only
 *
 *   Limits: users break_desk 2, solo 2 (both TODO-CONFIRM), team 5 + extra_users,
 *           enterprise unlimited. stock_locations solo 1, team 3, enterprise unlimited.
 */

export const MODULE_KEYS = [
  'home',
  'streaming',
  'shipping',
  'contacts',
  'inventory',
  'purchasing',
  'sales',
  'quickbooks',
  'finance',
  'reports',
  'team',
  'people',
  'history',
  'supplier_shops',
  'corrections',
  'website',
  'pricing',
  'notes'
] as const
export type ModuleKey = (typeof MODULE_KEYS)[number]

export interface ModuleInfo {
  key: ModuleKey
  label: string
  /** Path segment under /:orgSlug/. Empty for home. */
  path: string
  /** What it does, in a sentence, for the Upgrade panel. */
  description: string
  /** Sidebar order. */
  order: number
  /** Which build phase delivers the screens. Phase 1 ships the shell only. */
  phase: number
}

export const MODULES: Record<ModuleKey, ModuleInfo> = {
  home: { key: 'home', label: 'Home', path: '', order: 0, phase: 2, description: "Tonight's show, what still needs packing, and (from Solo) the business dashboard." },
  streaming: { key: 'streaming', label: 'Streaming', path: 'streaming', order: 10, phase: 2, description: 'Shows and breaks at real cost, giveaways, the Whatnot ledger, profit per break and the break planner.' },
  shipping: { key: 'shipping', label: 'Shipping', path: 'shipping', order: 20, phase: 2, description: 'Packing-slip upload, pick lists, the packing bench with photos, and show reports.' },
  contacts: { key: 'contacts', label: 'Contacts', path: 'contacts', order: 25, phase: 3, description: 'Customers and suppliers in one address book, with terms, notes and history.' },
  inventory: { key: 'inventory', label: 'Inventory', path: 'inventory', order: 30, phase: 3, description: 'Cases, boxes and part-cases at FIFO cost, scanning, labels and stock locations.' },
  purchasing: { key: 'purchasing', label: 'Purchase orders', path: 'purchasing', order: 40, phase: 3, description: 'Purchase orders, receiving at the right cost, suppliers and supplier payments.' },
  sales: { key: 'sales', label: 'Sales orders', path: 'sales', order: 50, phase: 4, description: 'Sales orders, invoices, payments and terms, drop-ship and consignment tracking.' },
  quickbooks: { key: 'quickbooks', label: 'QuickBooks', path: 'quickbooks', order: 60, phase: 6, description: 'Invoices and payments land in QuickBooks Online without retyping.' },
  finance: { key: 'finance', label: 'Finance', path: 'finance', order: 70, phase: 2, description: 'The streaming P&L on every plan; the complete P&L and month close from Solo.' },
  reports: { key: 'reports', label: 'Reports', path: 'reports', order: 75, phase: 7, description: 'What sold, what was bought and what streamed, by period, product and customer, and how the team performs.' },
  team: { key: 'team', label: 'Selling desk', path: 'team', order: 80, phase: 6, description: 'Stock holds, handoffs between reps, a rep on every order and crew on every show.' },
  people: { key: 'people', label: 'People', path: 'people', order: 90, phase: 6, description: 'Roles, the schedule, a time clock on the phone, payroll export and team messages.' },
  history: { key: 'history', label: 'History', path: 'history', order: 100, phase: 6, description: 'Who did what and when, across the whole workspace, and phone sign-in approval.' },
  supplier_shops: { key: 'supplier_shops', label: 'Supplier shops', path: 'supplier-shops', order: 110, phase: 7, description: 'Buying from any number of supplier shops on running tabs.' },
  corrections: { key: 'corrections', label: 'Corrections', path: 'corrections', order: 120, phase: 7, description: 'Owner corrections to closed records, each one with an audit trail.' },
  website: { key: 'website', label: 'Website', path: 'website', order: 130, phase: 7, description: 'A product feed and Stripe checkout that turns web orders into sales orders.' },
  pricing: { key: 'pricing', label: 'Pricing', path: 'pricing', order: 140, phase: 7, description: 'eBay sold prices next to your stock, so you price from the market.' },
  notes: { key: 'notes', label: 'Notes', path: 'notes', order: 150, phase: 1, description: 'Shared workspace notes. The example module that proves the platform pattern.' }
}

export interface FeatureInfo {
  module: ModuleKey
  label: string
  /** Plans that include it outright. */
  plans: readonly PlanKey[]
  /** An add-on that switches it on, and the plans allowed to buy that add-on. */
  addOn?: { key: AddOnKey; plans: readonly PlanKey[] }
}

const ALL: readonly PlanKey[] = ['break_desk', 'solo', 'team', 'enterprise']
const SOLO_UP: readonly PlanKey[] = ['solo', 'team', 'enterprise']
const TEAM_UP: readonly PlanKey[] = ['team', 'enterprise']
const ENTERPRISE: readonly PlanKey[] = ['enterprise']

export const FEATURES = {
  // Home
  'home.showNight': { module: 'home', label: 'Show-night view', plans: ALL },
  'home.dashboard': { module: 'home', label: 'Business dashboard', plans: SOLO_UP },
  'home.reminders': { module: 'home', label: 'Reminders', plans: SOLO_UP },

  // Streaming
  'streaming.breaks': { module: 'streaming', label: 'Breaks at real cost', plans: ALL },
  'streaming.giveaways': { module: 'streaming', label: 'Giveaways', plans: ALL },
  'streaming.whatnotLedger': { module: 'streaming', label: 'Whatnot ledger upload', plans: ALL },
  'streaming.breakProfit': { module: 'streaming', label: 'Profit per break', plans: ALL },
  'streaming.planner': { module: 'streaming', label: 'Break planner', plans: ALL },

  // Shipping
  'shipping.packingSlips': { module: 'shipping', label: 'Packing-slip upload', plans: ALL },
  'shipping.pickLists': { module: 'shipping', label: 'Pick lists', plans: ALL },
  'shipping.packingBench': { module: 'shipping', label: 'Packing bench', plans: ALL },
  'shipping.showReports': { module: 'shipping', label: 'Show reports', plans: ALL },
  'shipping.crewHandout': { module: 'shipping', label: 'Crew handout', plans: TEAM_UP },
  'shipping.sharedBenchAccounts': { module: 'shipping', label: 'Shared bench accounts', plans: TEAM_UP },

  // Inventory
  'inventory.catalog': { module: 'inventory', label: 'Catalog, cases and boxes', plans: SOLO_UP },
  'inventory.fifo': { module: 'inventory', label: 'FIFO cost', plans: SOLO_UP },
  'inventory.scanning': { module: 'inventory', label: 'Scanning', plans: SOLO_UP },
  'inventory.labels': { module: 'inventory', label: 'Labels', plans: SOLO_UP },
  'inventory.locations': { module: 'inventory', label: 'Stock locations', plans: SOLO_UP },

  // Contacts
  'contacts.directory': { module: 'contacts', label: 'Customers and suppliers', plans: SOLO_UP },

  // Purchase orders
  'purchasing.orders': { module: 'purchasing', label: 'Purchase orders', plans: SOLO_UP },
  'purchasing.receiving': { module: 'purchasing', label: 'Receiving', plans: SOLO_UP },
  'purchasing.supplierPayments': { module: 'purchasing', label: 'Supplier payments', plans: SOLO_UP },

  // Sales orders and payments
  'sales.orders': { module: 'sales', label: 'Sales orders', plans: SOLO_UP },
  'sales.invoices': { module: 'sales', label: 'Invoices', plans: SOLO_UP },
  'sales.payments': { module: 'sales', label: 'Payments', plans: SOLO_UP },
  'sales.dropship': { module: 'sales', label: 'Drop-ship', plans: SOLO_UP },
  'sales.consignment': { module: 'sales', label: 'Consignment tracking', plans: SOLO_UP },

  // QuickBooks
  'quickbooks.sync': { module: 'quickbooks', label: 'QuickBooks Online', plans: SOLO_UP },

  // Finance
  'finance.streamingPnl': { module: 'finance', label: 'Streaming P&L', plans: ALL },
  'finance.completePnl': { module: 'finance', label: 'Complete P&L', plans: SOLO_UP },
  'finance.monthClose': { module: 'finance', label: 'Month close', plans: SOLO_UP },

  // Reports
  'reports.business': { module: 'reports', label: 'Sales, purchase and streaming reports', plans: SOLO_UP },
  'reports.performance': { module: 'reports', label: 'Staff performance', plans: TEAM_UP },

  // Team (selling desk)
  'team.sellingDesk': { module: 'team', label: 'Selling desk with stock holds', plans: TEAM_UP },
  'team.handoffs': { module: 'team', label: 'Handoffs', plans: TEAM_UP },
  'team.repOnOrders': { module: 'team', label: 'Rep on every order', plans: TEAM_UP },
  'team.crewOnShows': { module: 'team', label: 'Crew and host on shows', plans: TEAM_UP },

  // People
  'people.rolesEditor': { module: 'people', label: 'Roles editor', plans: TEAM_UP },
  'people.schedule': { module: 'people', label: 'Schedule', plans: TEAM_UP },
  'people.timeClock': { module: 'people', label: 'Time clock', plans: TEAM_UP },
  'people.payrollExport': { module: 'people', label: 'Payroll export', plans: TEAM_UP },
  'people.messages': { module: 'people', label: 'Team messages', plans: TEAM_UP },

  // History
  'history.whoDidWhat': { module: 'history', label: 'Who-did-what history', plans: TEAM_UP },
  'history.phoneSignInApproval': { module: 'history', label: 'Phone sign-in approval', plans: TEAM_UP },

  // Enterprise
  'supplierShops.buying': { module: 'supplier_shops', label: 'Supplier-shop buying', plans: ENTERPRISE },
  'corrections.ownerCorrections': { module: 'corrections', label: 'Owner corrections with audit trail', plans: ENTERPRISE },

  // Add-ons
  'website.store': { module: 'website', label: 'Website', plans: ENTERPRISE, addOn: { key: 'website', plans: ['solo', 'team'] } },
  'pricing.soldPrices': { module: 'pricing', label: 'eBay sold prices', plans: [], addOn: { key: 'pricing', plans: ALL } },

  // The phase-1 example module.
  'notes.basic': { module: 'notes', label: 'Notes', plans: ALL }
} as const satisfies Record<string, FeatureInfo>

export type FeatureKey = keyof typeof FEATURES

export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[]

export function isFeatureKey(value: unknown): value is FeatureKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FEATURES, value)
}

export function featureInfo(key: FeatureKey): FeatureInfo {
  return FEATURES[key]
}

export function featuresOfModule(module: ModuleKey): FeatureKey[] {
  return FEATURE_KEYS.filter((k) => FEATURES[k].module === module)
}

export function isModuleKey(value: unknown): value is ModuleKey {
  return typeof value === 'string' && (MODULE_KEYS as readonly string[]).includes(value)
}
