import { Link } from '@tanstack/react-router'
import { MODULES, PLAN_KEYS, PLANS, planRank, type ModuleKey, type PlanKey } from '@cfo/entitlements'
import { Badge, Card, PageHead } from '@cfo/ui'
import { moduleState, useWorkspace } from '../../lib/session'
import { planForModule } from './Gates'

/** "More on other plans": every module this workspace's plan leaves out, grouped by the plan that adds it. */
export function Upgrades() {
  const ws = useWorkspace()
  const current = ws.entitlements.plan as PlanKey
  const locked = (Object.keys(MODULES) as ModuleKey[]).filter((m) => moduleState(ws, m) === 'locked')
  const byPlan = PLAN_KEYS.filter((p) => planRank(p) > planRank(current)).map((p) => ({ plan: p, modules: locked.filter((m) => planForModule(m) === p) }))
  return (
    <div className="page">
      <PageHead title="More on other plans" sub={<>This workspace is on <strong>{PLANS[current]?.label ?? current}</strong>.</>} />
      <div className="stack">
        {byPlan
          .filter((g) => g.modules.length)
          .map((g) => (
            <Card key={g.plan} title={<div className="row"><h2>{PLANS[g.plan].label}</h2><Badge tone="brand">adds {g.modules.length}</Badge></div>}>
              <p className="muted">{PLANS[g.plan].blurb}</p>
              <ul className="plain-list">
                {g.modules.map((m) => (
                  <li key={m}>
                    <Link to="/$orgSlug/$module" params={{ orgSlug: ws.org.slug, module: MODULES[m].path }}>
                      {MODULES[m].label}
                    </Link>{' '}
                    <span className="muted">· {MODULES[m].description}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        {locked.filter((m) => !planForModule(m) || planRank(planForModule(m)!) <= planRank(current)).length ? (
          <Card title="Add-ons">
            <ul className="plain-list">
              {locked
                .filter((m) => !planForModule(m) || planRank(planForModule(m)!) <= planRank(current))
                .map((m) => (
                  <li key={m}>
                    <Link to="/$orgSlug/$module" params={{ orgSlug: ws.org.slug, module: MODULES[m].path }}>
                      {MODULES[m].label}
                    </Link>{' '}
                    <span className="muted">· {MODULES[m].description}</span>
                  </li>
                ))}
            </ul>
          </Card>
        ) : null}
        {!locked.length ? <Card><p>This workspace has every module.</p></Card> : null}
      </div>
    </div>
  )
}
