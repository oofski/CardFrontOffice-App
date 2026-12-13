import { Link } from '@tanstack/react-router'
import { FEATURES, MODULES, PLANS, cheapestPlanFor, featuresOfModule, planRank, type ModuleKey, type PlanKey } from '@cfo/entitlements'
import { Badge } from '@cfo/ui'
import { useWorkspace } from '../../lib/session'

/** The cheapest plan that opens a module (via any of its features). */
export function planForModule(module: ModuleKey): PlanKey | null {
  const plans = featuresOfModule(module)
    .map((f) => cheapestPlanFor(f))
    .filter((p): p is PlanKey => p !== null)
  if (!plans.length) return null
  return plans.sort((a, b) => planRank(a) - planRank(b))[0] ?? null
}

/**
 * Shown in place of a module the plan does not include. Says what it does,
 * which plan has it, and who can change the plan. (Billing itself arrives with
 * Stripe in a later phase.)
 */
export function UpgradePanel({ module }: { module: ModuleKey }) {
  const ws = useWorkspace()
  const info = MODULES[module]
  const plan = planForModule(module)
  const addOn = featuresOfModule(module)
    .map((f) => FEATURES[f])
    .find((f) => 'addOn' in f && f.addOn)
  const isOwner = ws.permissions.includes('billing.manage')
  const current = PLANS[ws.entitlements.plan as PlanKey]?.label ?? ws.entitlements.plan
  return (
    <div className="page">
      <div className="upgrade card" data-testid="upgrade-panel">
        <div className="card-body stack">
          <div className="row">
            <span className="lock" aria-hidden>
              🔒
            </span>
            <h1>{info.label}</h1>
            {plan ? <Badge tone="brand">{addOn && 'addOn' in addOn && addOn.addOn ? 'Add-on' : `${PLANS[plan].label} plan`}</Badge> : null}
          </div>
          <p>{info.description}</p>
          <p className="muted">
            {plan ? (
              <>
                Included from the <strong>{PLANS[plan].label}</strong> plan{addOn && 'addOn' in addOn && addOn.addOn ? ', or as an add-on' : ''}. This workspace is on <strong>{current}</strong>.
              </>
            ) : (
              <>Not available on any plan yet.</>
            )}
          </p>
          <p className="muted small">
            {isOwner
              ? 'Plan changes open with online billing shortly. Until then, reply to your welcome email and we will switch it for you.'
              : 'Ask the workspace owner about changing the plan.'}
          </p>
          <div>
            <Link className="btn" to="/$orgSlug/upgrade" params={{ orgSlug: ws.org.slug }}>
              Compare what each plan adds
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

export function NoAccess({ what }: { what: string }) {
  const ws = useWorkspace()
  return (
    <div className="page">
      <div className="card" data-testid="no-access">
        <div className="empty">
          <h3>You don't have access to {what}</h3>
          <p>
            Your role here is {ws.member.roleLabel}. Ask an owner or admin if you need it.
          </p>
          <Link className="btn" to="/$orgSlug" params={{ orgSlug: ws.org.slug }}>
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  )
}
