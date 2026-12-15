import type { FeatureKey, ModuleKey } from './features'
import type { Entitlements } from './resolve'
import { can } from './resolve'

/**
 * ROLES AND PERMISSIONS inside a workspace.
 *
 * The idea is RM's permissions.ts: every permission is a named string, defined
 * once here; roles are lists of them; the API checks them on every route and
 * the screens read the same list to hide what a person cannot use.
 *
 * WHAT IS NEW: a permission can name the FEATURE it belongs to. It only works
 * if the workspace's plan includes that feature, so a role can never unlock
 * something the customer has not paid for. A Manager on Break Desk holds
 * inventory.manage in principle and can use none of it.
 *
 * ROLE RANK decides who may hand out which role: you may assign roles at or
 * below your own rank, and only an Owner may make another Owner. Siblings at
 * the same rank (Sales, Packer, Bookkeeper) are different jobs, not more
 * authority.
 */

export const ROLE_KEYS = ['owner', 'admin', 'manager', 'sales', 'packer', 'bookkeeper'] as const
export type RoleKey = (typeof ROLE_KEYS)[number]

export interface RoleInfo {
  key: RoleKey
  label: string
  rank: number
  canDo: string
  cannotDo: string
}

export const ROLES: Record<RoleKey, RoleInfo> = {
  owner: { key: 'owner', label: 'Owner', rank: 4, canDo: 'Everything, including billing and deleting the workspace.', cannotDo: 'Nothing is withheld.' },
  admin: { key: 'admin', label: 'Admin', rank: 3, canDo: 'Everything except billing and deleting the workspace.', cannotDo: 'Change the plan or billing.' },
  manager: { key: 'manager', label: 'Manager', rank: 2, canDo: 'Runs day-to-day: orders, POs, inventory, shows, staff schedules.', cannotDo: 'Money screens unless granted.' },
  sales: { key: 'sales', label: 'Sales', rank: 1, canDo: 'Writes and edits their own sales orders, views stock.', cannotDo: 'See purchase costs or the P&L.' },
  packer: { key: 'packer', label: 'Packer', rank: 1, canDo: 'The packing bench, pick lists and receiving.', cannotDo: "See prices, costs or customers' money." },
  bookkeeper: { key: 'bookkeeper', label: 'Bookkeeper', rank: 1, canDo: 'Payments, invoices, the P&L, QuickBooks and exports.', cannotDo: 'Change stock or orders.' }
}

export function isRoleKey(value: unknown): value is RoleKey {
  return typeof value === 'string' && (ROLE_KEYS as readonly string[]).includes(value)
}

type Group = 'Workspace' | 'Streaming & shipping' | 'Stock & buying' | 'Selling & money' | 'People'

interface PermissionDef {
  label: string
  group: Group
  /** The feature this permission is useless without. */
  feature?: FeatureKey
}

export const PERMISSIONS = {
  // Workspace
  'settings.view': { label: 'Open Settings', group: 'Workspace' },
  'settings.manage': { label: 'Change workspace profile, logo and time zone', group: 'Workspace' },
  'members.view': { label: 'See who is in the workspace', group: 'Workspace' },
  'members.manage': { label: 'Invite, change roles and remove people', group: 'Workspace' },
  'roles.manage': { label: 'Adjust what each role can do', group: 'Workspace', feature: 'people.rolesEditor' },
  'support.manage': { label: 'Allow or refuse Card Front Office support access', group: 'Workspace' },
  'billing.manage': { label: 'Plan, payment method and invoices', group: 'Workspace' },
  'workspace.delete': { label: 'Delete the workspace', group: 'Workspace' },
  'history.view': { label: 'See who did what', group: 'Workspace', feature: 'history.whoDidWhat' },
  'home.inbox': { label: 'Read and clear the reminders people send', group: 'Workspace', feature: 'home.reminders' },
  'home.assign': { label: 'Put to-dos and repeating jobs on other people’s lists', group: 'Workspace', feature: 'home.reminders' },
  'notes.view': { label: 'Read notes', group: 'Workspace', feature: 'notes.basic' },
  'notes.write': { label: 'Write notes', group: 'Workspace', feature: 'notes.basic' },

  // Streaming & shipping
  'streaming.view': { label: 'See shows and breaks', group: 'Streaming & shipping', feature: 'streaming.breaks' },
  'streaming.manage': { label: 'Set up shows, breaks and giveaways', group: 'Streaming & shipping', feature: 'streaming.breaks' },
  'shipping.view': { label: 'See pick lists and packages', group: 'Streaming & shipping', feature: 'shipping.packingBench' },
  'shipping.pack': { label: 'Work the packing bench', group: 'Streaming & shipping', feature: 'shipping.packingBench' },
  'shipping.manage': { label: 'Upload packing slips and run shipping', group: 'Streaming & shipping', feature: 'shipping.packingSlips' },

  // Stock & buying
  'inventory.view': { label: 'See stock', group: 'Stock & buying', feature: 'inventory.catalog' },
  'inventory.manage': { label: 'Change stock', group: 'Stock & buying', feature: 'inventory.catalog' },
  'inventory.receive': { label: 'Receive deliveries', group: 'Stock & buying', feature: 'purchasing.receiving' },
  'purchasing.view': { label: 'See purchase orders', group: 'Stock & buying', feature: 'purchasing.orders' },
  'purchasing.manage': { label: 'Raise and edit purchase orders', group: 'Stock & buying', feature: 'purchasing.orders' },
  'costs.view': { label: 'See purchase costs', group: 'Stock & buying' },
  'contacts.view': { label: 'See customers and suppliers', group: 'Stock & buying', feature: 'contacts.directory' },
  'contacts.manage': { label: 'Add and edit customers and suppliers', group: 'Stock & buying', feature: 'contacts.directory' },
  'supplierShops.manage': { label: 'Buy from supplier shops on running tabs', group: 'Stock & buying', feature: 'supplierShops.buying' },

  // Selling & money
  'orders.view': { label: 'See all sales orders', group: 'Selling & money', feature: 'sales.orders' },
  'orders.write': { label: 'Write and edit any sales order', group: 'Selling & money', feature: 'sales.orders' },
  'orders.writeOwn': { label: 'Write and edit their own sales orders', group: 'Selling & money', feature: 'sales.orders' },
  'payments.manage': { label: 'Record payments and invoices', group: 'Selling & money', feature: 'sales.payments' },
  'finance.view': { label: 'See the P&L', group: 'Selling & money', feature: 'finance.streamingPnl' },
  'reports.view': { label: 'See sales, purchase and streaming reports', group: 'Selling & money', feature: 'reports.business' },
  'performance.view': { label: 'See staff performance', group: 'People', feature: 'reports.performance' },
  'finance.manage': { label: 'Close months and fix the books', group: 'Selling & money', feature: 'finance.streamingPnl' },
  'quickbooks.manage': { label: 'Connect and run QuickBooks', group: 'Selling & money', feature: 'quickbooks.sync' },
  'exports.run': { label: 'Export data to spreadsheets', group: 'Selling & money' },
  'sellingDesk.use': { label: 'Use the selling desk and holds', group: 'Selling & money', feature: 'team.sellingDesk' },
  'corrections.make': { label: 'Correct closed records (owner corrections)', group: 'Selling & money', feature: 'corrections.ownerCorrections' },
  'website.manage': { label: 'Run the website store and its orders', group: 'Selling & money', feature: 'website.store' },
  'pricing.use': { label: 'Look up eBay sold prices', group: 'Selling & money', feature: 'pricing.soldPrices' },
  'pricing.manage': { label: 'Apply prices and change pricing settings', group: 'Selling & money', feature: 'pricing.soldPrices' },

  // People
  'schedule.manage': { label: 'Build the staff schedule', group: 'People', feature: 'people.schedule' },
  'timeclock.use': { label: 'Clock in and out', group: 'People', feature: 'people.timeClock' },
  'payroll.export': { label: 'Export payroll', group: 'People', feature: 'people.payrollExport' },
  'messages.use': { label: 'Team messages', group: 'People', feature: 'people.messages' },
  'messages.broadcast': { label: 'Start conversations and message everyone', group: 'People', feature: 'people.messages' },
  // Owner only by default (left out of Admin below): what people are paid is granted on purpose, never by rank.
  'pay.manage': { label: 'See and set what people are paid', group: 'People', feature: 'people.payrollExport' }
} as const satisfies Record<string, PermissionDef>

export type PermissionKey = keyof typeof PERMISSIONS
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[]

export function isPermissionKey(value: unknown): value is PermissionKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PERMISSIONS, value)
}

const ALL = PERMISSION_KEYS

const ROLE_PERMISSIONS: Record<RoleKey, readonly PermissionKey[]> = {
  owner: ALL,
  admin: ALL.filter((p) => p !== 'billing.manage' && p !== 'workspace.delete' && p !== 'support.manage' && p !== 'pay.manage'),
  manager: [
    'members.view',
    'home.inbox',
    'home.assign',
    'notes.view',
    'notes.write',
    'streaming.view',
    'streaming.manage',
    'shipping.view',
    'shipping.pack',
    'shipping.manage',
    'inventory.view',
    'inventory.manage',
    'inventory.receive',
    'purchasing.view',
    'purchasing.manage',
    'costs.view',
    'contacts.view',
    'contacts.manage',
    'orders.view',
    'orders.write',
    'orders.writeOwn',
    'sellingDesk.use',
    'pricing.use',
    'pricing.manage',
    'reports.view',
    'performance.view',
    'schedule.manage',
    'timeclock.use',
    'messages.use',
    'messages.broadcast'
  ],
  sales: ['notes.view', 'notes.write', 'inventory.view', 'contacts.view', 'orders.writeOwn', 'pricing.use', 'sellingDesk.use', 'timeclock.use', 'messages.use'],
  packer: ['notes.view', 'shipping.view', 'shipping.pack', 'inventory.receive', 'timeclock.use', 'messages.use'],
  bookkeeper: [
    'notes.view',
    'notes.write',
    'orders.view',
    'costs.view',
    'contacts.view',
    'payments.manage',
    'finance.view',
    'finance.manage',
    'reports.view',
    'quickbooks.manage',
    'exports.run',
    'payroll.export',
    'timeclock.use',
    'messages.use'
  ]
}

/** What a role grants, before the plan has its say. Unknown roles get nothing. */
export function permissionsForRole(role: string): PermissionKey[] {
  return isRoleKey(role) ? [...ROLE_PERMISSIONS[role]] : []
}

/**
 * One change a workspace has made to one of its roles with the roles editor:
 * the role has this permission here although the default list does not
 * (granted), or the default list has it and this workspace took it away.
 */
export interface RoleChange {
  role: string
  permission: string
  granted: boolean
}

/**
 * The feature behind the roles editor. Without it, a workspace's role changes
 * and per-person extras are kept but count for nothing, so going back to a
 * plan that has it switches them straight back on.
 */
export const ROLE_EDITOR_FEATURE: FeatureKey = 'people.rolesEditor'

/**
 * What a role grants in one workspace, before the plan has its say: the
 * default list with that workspace's changes applied. The Owner role is never
 * changed, whatever is stored. Unknown roles get nothing.
 */
export function rolePermissionsWith(role: string, changes: readonly RoleChange[] = []): PermissionKey[] {
  if (!isRoleKey(role)) return []
  if (role === 'owner') return [...ROLE_PERMISSIONS.owner]
  const set = new Set<PermissionKey>(ROLE_PERMISSIONS[role])
  for (const c of changes) {
    if (c.role !== role || !isPermissionKey(c.permission)) continue
    if (c.granted) set.add(c.permission)
    else set.delete(c.permission)
  }
  return PERMISSION_KEYS.filter((p) => set.has(p))
}

export interface PermissionContext {
  role: string
  /** Extra permissions given to this one person (roles editor, Team and up). Additive only. */
  extras?: readonly string[]
  /** This workspace's changes to its roles (roles editor, Team and up). */
  roleChanges?: readonly RoleChange[]
  entitlements: Pick<Entitlements, 'features'>
  /** Set while a platform admin is in the workspace through support access. */
  supportAccess?: boolean
}

/**
 * Permissions no one may use through support access, whatever role they
 * borrow. Changing roles is an account-changing action, like billing.
 */
export const NEVER_DURING_SUPPORT: readonly PermissionKey[] = ['billing.manage', 'workspace.delete', 'support.manage', 'roles.manage']

/**
 * The permissions a person actually has in this workspace right now: their
 * role as this workspace has adjusted it, plus their extras, minus anything
 * whose feature the plan does not include, minus what support access
 * withholds. Role changes and extras only count while the plan includes the
 * roles editor.
 */
export function effectivePermissions(ctx: PermissionContext): PermissionKey[] {
  const edits = can(ctx.entitlements, ROLE_EDITOR_FEATURE)
  const set = new Set<PermissionKey>(edits ? rolePermissionsWith(ctx.role, ctx.roleChanges) : permissionsForRole(ctx.role))
  if (edits) for (const p of ctx.extras ?? []) if (isPermissionKey(p)) set.add(p)
  const out: PermissionKey[] = []
  for (const p of set) {
    const def: PermissionDef = PERMISSIONS[p]
    if (def.feature && !can(ctx.entitlements, def.feature)) continue
    if (ctx.supportAccess && NEVER_DURING_SUPPORT.includes(p)) continue
    out.push(p)
  }
  return out.sort()
}

export function hasPermission(ctx: PermissionContext, permission: PermissionKey): boolean {
  return effectivePermissions(ctx).includes(permission)
}

/** Which roles an actor may hand out. Only an Owner may make another Owner. */
export function assignableRoles(actorRole: string): RoleKey[] {
  if (!isRoleKey(actorRole)) return []
  const rank = ROLES[actorRole].rank
  return ROLE_KEYS.filter((r) => (r === 'owner' ? actorRole === 'owner' : ROLES[r].rank <= rank))
}

/** The permission list for the read-only roles screen. */
export function roleMatrix(): Array<{ permission: PermissionKey; label: string; group: string; feature?: FeatureKey; roles: RoleKey[] }> {
  return PERMISSION_KEYS.map((p) => {
    const def: PermissionDef = PERMISSIONS[p]
    return {
      permission: p,
      label: def.label,
      group: def.group,
      ...(def.feature ? { feature: def.feature } : {}),
      roles: ROLE_KEYS.filter((r) => ROLE_PERMISSIONS[r].includes(p))
    }
  })
}


/**
 * Which permissions open each module's screen: any one of them is enough. null
 * means everyone in the workspace. The sidebar shows a module only when the
 * plan includes it (entitlements.modules) AND the person holds one of these,
 * which is how a Packer on the Team plan never sees Finance.
 */
export const MODULE_PERMISSIONS: Record<ModuleKey, readonly PermissionKey[] | null> = {
  home: null,
  streaming: ['streaming.view'],
  shipping: ['shipping.view'],
  contacts: ['contacts.view'],
  inventory: ['inventory.view'],
  purchasing: ['purchasing.view', 'inventory.receive'],
  sales: ['orders.view', 'orders.writeOwn'],
  quickbooks: ['quickbooks.manage'],
  finance: ['finance.view'],
  reports: ['reports.view', 'performance.view'],
  team: ['sellingDesk.use'],
  people: ['schedule.manage', 'timeclock.use', 'payroll.export', 'messages.use'],
  history: ['history.view'],
  supplier_shops: ['supplierShops.manage'],
  corrections: ['corrections.make'],
  website: ['website.manage'],
  pricing: ['pricing.use', 'pricing.manage'],
  notes: ['notes.view']
}

/** May this person open this module, given the permissions they hold here? (The plan is checked separately.) */
export function roleOpensModule(module: ModuleKey, held: readonly string[]): boolean {
  const need = MODULE_PERMISSIONS[module]
  return need === null || need.some((p) => held.includes(p))
}
