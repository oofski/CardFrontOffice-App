/**
 * PLANS, ADD-ONS AND LIMITS: what each workspace pays for.
 *
 * This file and features.ts are the one source of truth for the tier matrix.
 * Changing what a plan includes is a one-line change here and a release, never
 * an edit across screens. Screens and API routes only ever ask can(...) and
 * limit(...); nothing outside this package names a plan.
 */

export const PLAN_KEYS = ['break_desk', 'solo', 'team', 'enterprise'] as const
export type PlanKey = (typeof PLAN_KEYS)[number]

export interface PlanInfo {
  key: PlanKey
  label: string
  blurb: string
}

export const PLANS: Record<PlanKey, PlanInfo> = {
  break_desk: {
    key: 'break_desk',
    label: 'Break Desk',
    blurb: 'For breakers: shows, breaks at real cost, the marketplace ledger, packing and shipping.'
  },
  solo: {
    key: 'solo',
    label: 'Solo',
    blurb: 'Adds inventory, purchase orders, sales orders, payments, QuickBooks and the complete P&L.'
  },
  team: {
    key: 'team',
    label: 'Team',
    blurb: 'Adds the selling desk, handoffs, crew on shows, roles, schedule, time clock and history.'
  },
  enterprise: {
    key: 'enterprise',
    label: 'Enterprise',
    blurb: 'Adds supplier-shop buying, owner corrections, unlimited users and locations.'
  }
}

export function isPlanKey(value: unknown): value is PlanKey {
  return typeof value === 'string' && (PLAN_KEYS as readonly string[]).includes(value)
}

/** Plans from smallest to largest, for "available from Solo" wording. */
export function planRank(plan: PlanKey): number {
  return PLAN_KEYS.indexOf(plan)
}

export const ADD_ON_KEYS = ['website', 'pricing', 'extra_users'] as const
export type AddOnKey = (typeof ADD_ON_KEYS)[number]

export interface AddOnInfo {
  key: AddOnKey
  label: string
  /** Monthly list price in cents. Display only: Stripe is the record of what is charged. */
  monthlyPriceCents: number
  /** A switch, or a quantity (extra users). */
  kind: 'toggle' | 'quantity'
  /** Plans that may buy it. A plan that INCLUDES the feature does not need it. */
  availableOn: readonly PlanKey[]
}

export const ADD_ONS: Record<AddOnKey, AddOnInfo> = {
  website: { key: 'website', label: 'Website', monthlyPriceCents: 4900, kind: 'toggle', availableOn: ['solo', 'team'] },
  pricing: {
    key: 'pricing',
    label: 'Pricing (eBay sold prices)',
    monthlyPriceCents: 2900,
    kind: 'toggle',
    availableOn: ['break_desk', 'solo', 'team', 'enterprise']
  },
  extra_users: { key: 'extra_users', label: 'Extra users', monthlyPriceCents: 1200, kind: 'quantity', availableOn: ['team'] }
}

/** What a workspace has bought on top of its plan. Read from Stripe's copy in `subscriptions`. */
export interface AddOnState {
  website?: boolean
  pricing?: boolean
  extra_users?: number
}

export const LIMIT_KEYS = ['users', 'stock_locations'] as const
export type LimitKey = (typeof LIMIT_KEYS)[number]

/** null means unlimited. */
export type LimitValue = number | null

export interface LimitInfo {
  key: LimitKey
  label: string
  byPlan: Record<PlanKey, LimitValue>
  /** Values not yet confirmed by the pricing plan. Shown as such in the admin console. */
  toConfirm: readonly PlanKey[]
}

export const LIMITS: Record<LimitKey, LimitInfo> = {
  users: {
    key: 'users',
    label: 'Users',
    // TODO-CONFIRM: Break Desk and Solo user counts are placeholders until the
    // pricing plan settles them. Team is 5 plus the extra_users quantity.
    byPlan: { break_desk: 2, solo: 2, team: 5, enterprise: null },
    toConfirm: ['break_desk', 'solo']
  },
  stock_locations: {
    key: 'stock_locations',
    label: 'Stock locations',
    byPlan: { break_desk: 0, solo: 1, team: 3, enterprise: null },
    toConfirm: []
  }
}

export function isLimitKey(value: unknown): value is LimitKey {
  return typeof value === 'string' && (LIMIT_KEYS as readonly string[]).includes(value)
}

export function isAddOnKey(value: unknown): value is AddOnKey {
  return typeof value === 'string' && (ADD_ON_KEYS as readonly string[]).includes(value)
}
