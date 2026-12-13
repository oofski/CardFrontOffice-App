import { and, eq, isNull } from 'drizzle-orm'
import { entitlementOverrides, releaseFlags, subscriptions } from '@cfo/db'
import type { OrgTx } from '@cfo/db'
import {
  isFeatureKey,
  isPlanKey,
  RELEASE_MODES,
  resolveEntitlements,
  type AddOnState,
  type Entitlements,
  type OverrideInput,
  type ReleaseFlagInput,
  type ReleaseMode
} from '@cfo/entitlements'

type Reader = Pick<OrgTx, 'select'>

/** Load what a workspace can use: its subscription, overrides and the release switches. */
export async function loadEntitlements(db: Reader, org: { id: string; isInternal: boolean }, now = new Date()): Promise<Entitlements> {
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.orgId, org.id)).limit(1)
  const overrides = await db
    .select()
    .from(entitlementOverrides)
    .where(and(eq(entitlementOverrides.orgId, org.id), isNull(entitlementOverrides.revokedAt)))
    .orderBy(entitlementOverrides.createdAt)
  const flags = await db.select().from(releaseFlags)

  const plan = sub && isPlanKey(sub.plan) ? sub.plan : 'break_desk'
  const overrideInputs: OverrideInput[] = overrides.map((o) => ({
    kind: o.kind as OverrideInput['kind'],
    key: o.key,
    enabled: o.enabled,
    limitValue: o.limitValue,
    plan: isPlanKey(o.plan) ? o.plan : null,
    expiresAt: o.expiresAt,
    revokedAt: o.revokedAt
  }))
  const flagInputs: ReleaseFlagInput[] = flags
    .filter((f) => isFeatureKey(f.feature) && (RELEASE_MODES as readonly string[]).includes(f.mode))
    .map((f) => ({ feature: f.feature as ReleaseFlagInput['feature'], mode: f.mode as ReleaseMode, allowlist: f.allowlist }))

  return resolveEntitlements({
    orgId: org.id,
    plan,
    addOns: (sub?.addOns ?? {}) as AddOnState,
    overrides: overrideInputs,
    releaseFlags: flagInputs,
    isInternal: org.isInternal,
    now
  })
}

/** The compact form sent to the browser. */
export function entitlementsForClient(e: Entitlements) {
  const features: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(e.features)) features[k] = v.enabled
  const limits: Record<string, number | null> = {}
  for (const [k, v] of Object.entries(e.limits)) limits[k] = v.value
  return { plan: e.plan, paidPlan: e.paidPlan, modules: e.modules, features, limits }
}
