import { FEATURE_KEYS, FEATURES, MODULES, MODULE_KEYS, type FeatureKey, type ModuleKey } from './features'
import { LIMITS, LIMIT_KEYS, PLANS, type AddOnState, type LimitKey, type LimitValue, type PlanKey } from './plans'

/**
 * WHAT A WORKSPACE CAN USE, worked out in this order. The last one wins.
 *
 *   1. Plan: the features its plan includes, and its limits.
 *   2. Add-ons: Website, Pricing, extra users (read from Stripe's copy).
 *   3. Overrides: set by a platform admin for one workspace, each with a reason
 *      and an optional end date. A plan override (design partner on Team for
 *      60 days) replaces the plan before step 1; feature and limit overrides
 *      apply here, on top of plan and add-ons.
 *   4. Release switches: for an unfinished feature. A switch FORCES the answer,
 *      whatever the plan says:
 *        off        on for no one
 *        internal   on for our own test workspaces only
 *        allowlist  on for test workspaces and a named early-access list
 *        everyone   on for every workspace
 *      A feature with no switch follows steps 1-3. When it is finished, the
 *      switch is removed and the plan takes over.
 *
 * Pure: takes everything it needs as arguments, so the same function runs on
 * the server (the decision) and could run anywhere else (the explanation).
 */

export type ReleaseMode = 'off' | 'internal' | 'allowlist' | 'everyone'
export const RELEASE_MODES: readonly ReleaseMode[] = ['off', 'internal', 'allowlist', 'everyone']

export interface OverrideInput {
  kind: 'plan' | 'feature' | 'limit'
  /** Feature or limit key; ignored for plan overrides. */
  key?: string | null
  /** For feature overrides. */
  enabled?: boolean | null
  /** For limit overrides; null means unlimited. */
  limitValue?: number | null
  /** For plan overrides. */
  plan?: PlanKey | null
  expiresAt?: Date | string | null
  revokedAt?: Date | string | null
}

export interface ReleaseFlagInput {
  feature: FeatureKey
  mode: ReleaseMode
  /** Workspace ids on the early-access list. */
  allowlist?: readonly string[]
}

export interface EntitlementInputs {
  orgId: string
  /** The plan Stripe (or an admin, for Enterprise) says they are on. */
  plan: PlanKey
  addOns: AddOnState
  overrides: readonly OverrideInput[]
  releaseFlags: readonly ReleaseFlagInput[]
  /** Our own test workspace: sees 'internal' release switches. */
  isInternal: boolean
  now?: Date
}

export type FeatureSource = 'plan' | 'add_on' | 'override' | 'release' | 'none'

export interface FeatureDecision {
  enabled: boolean
  source: FeatureSource
}

export interface LimitDecision {
  value: LimitValue
  source: 'plan' | 'add_on' | 'override'
}

export interface Entitlements {
  orgId: string
  /** The plan in force after any plan override. */
  plan: PlanKey
  /** The plan they pay for, before overrides. */
  paidPlan: PlanKey
  addOns: AddOnState
  features: Record<FeatureKey, FeatureDecision>
  limits: Record<LimitKey, LimitDecision>
  /** Modules with at least one enabled feature, in sidebar order. */
  modules: ModuleKey[]
}

function isActive(o: OverrideInput, now: Date): boolean {
  if (o.revokedAt) return false
  if (!o.expiresAt) return true
  const t = new Date(o.expiresAt).getTime()
  return Number.isFinite(t) && t > now.getTime()
}

export function resolveEntitlements(input: EntitlementInputs): Entitlements {
  const now = input.now ?? new Date()
  const active = input.overrides.filter((o) => isActive(o, now))

  // A plan override replaces the plan for everything below it. If two are
  // active, the one listed last wins, like every other step here.
  let plan: PlanKey = input.plan
  for (const o of active) if (o.kind === 'plan' && o.plan && PLANS[o.plan]) plan = o.plan

  const addOns = input.addOns ?? {}
  const features = {} as Record<FeatureKey, FeatureDecision>

  for (const key of FEATURE_KEYS) {
    const info: { plans: readonly PlanKey[]; addOn?: { key: string; plans: readonly PlanKey[] } } = FEATURES[key]
    // 1. Plan
    let decision: FeatureDecision = info.plans.includes(plan)
      ? { enabled: true, source: 'plan' }
      : { enabled: false, source: 'none' }
    // 2. Add-ons: only count where the plan may buy it.
    if (!decision.enabled && info.addOn && info.addOn.plans.includes(plan)) {
      const bought = (addOns as Record<string, unknown>)[info.addOn.key]
      if (bought === true || (typeof bought === 'number' && bought > 0)) decision = { enabled: true, source: 'add_on' }
    }
    features[key] = decision
  }

  // 3. Feature overrides.
  for (const o of active) {
    if (o.kind !== 'feature' || !o.key || !(o.key in features) || typeof o.enabled !== 'boolean') continue
    features[o.key as FeatureKey] = { enabled: o.enabled, source: 'override' }
  }

  // 4. Release switches force the answer.
  for (const flag of input.releaseFlags) {
    if (!(flag.feature in features)) continue
    let on: boolean
    switch (flag.mode) {
      case 'off':
        on = false
        break
      case 'internal':
        on = input.isInternal
        break
      case 'allowlist':
        on = input.isInternal || (flag.allowlist ?? []).includes(input.orgId)
        break
      case 'everyone':
        on = true
        break
      default:
        on = false
    }
    features[flag.feature] = { enabled: on, source: 'release' }
  }

  // Limits: plan, then add-ons, then overrides.
  const limits = {} as Record<LimitKey, LimitDecision>
  for (const key of LIMIT_KEYS) {
    const base = LIMITS[key].byPlan[plan]
    limits[key] = { value: base, source: 'plan' }
  }
  const extra = Math.max(0, Math.trunc(Number(addOns.extra_users ?? 0)) || 0)
  if (extra > 0 && limits.users.value !== null && (['team'] as PlanKey[]).includes(plan)) {
    limits.users = { value: limits.users.value + extra, source: 'add_on' }
  }
  for (const o of active) {
    if (o.kind !== 'limit' || !o.key || !(o.key in limits)) continue
    const v = o.limitValue
    if (v === null || v === undefined) limits[o.key as LimitKey] = { value: null, source: 'override' }
    else if (Number.isInteger(v) && v >= 0) limits[o.key as LimitKey] = { value: v, source: 'override' }
  }

  const modules = MODULE_KEYS.filter((m) => FEATURE_KEYS.some((f) => FEATURES[f].module === m && features[f].enabled)).sort(
    (a, b) => MODULES[a].order - MODULES[b].order
  )

  return { orgId: input.orgId, plan, paidPlan: input.plan, addOns, features, limits, modules }
}

/** Can this workspace use this feature? The one call every check makes. */
export function can(ent: Pick<Entitlements, 'features'>, feature: FeatureKey): boolean {
  return ent.features[feature]?.enabled === true
}

/** Does this workspace have this module (any of its features)? */
export function hasModule(ent: Pick<Entitlements, 'modules'>, module: ModuleKey): boolean {
  return ent.modules.includes(module)
}

/** This workspace's limit. null means unlimited. */
export function limit(ent: Pick<Entitlements, 'limits'>, key: LimitKey): LimitValue {
  const d = ent.limits[key]
  // A missing decision is "none allowed", never "unlimited": failing closed.
  return d ? d.value : 0
}

/** Would `count` items still be within the limit? (count is the total AFTER adding.) */
export function withinLimit(ent: Pick<Entitlements, 'limits'>, key: LimitKey, count: number): boolean {
  const l = limit(ent, key)
  return l === null || count <= l
}

/** The cheapest plan that includes a feature outright, for "Available on Solo" wording. */
export function cheapestPlanFor(feature: FeatureKey): PlanKey | null {
  const plans: readonly PlanKey[] = FEATURES[feature].plans
  const order: PlanKey[] = ['break_desk', 'solo', 'team', 'enterprise']
  return order.find((p) => plans.includes(p)) ?? null
}
