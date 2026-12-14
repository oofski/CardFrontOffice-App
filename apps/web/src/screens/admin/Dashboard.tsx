import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { CLIENT_STAGE_LABELS, CLIENT_STAGES, formatCents } from '@cfo/domain'
import { Badge, Card, CenterLoader, Empty, Notice, PageHead } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDate, relativeDays } from '../../lib/format'
import { planLabel } from './Workspaces'

interface Ref {
  id: string
  name: string
  detail?: string
}

export interface Dashboard {
  today: string
  timeZone: string
  clients: {
    total: number
    byStage: Record<string, number>
    byStatus: Record<string, number>
    newLast7Days: number
    newLast30Days: number
    activeLast7Days: number
    newest: Array<Ref & { createdAt: string; plan: string | null }>
  }
  revenue: { monthlyCents: number; payingClients: number; trialClients: number; trialMonthlyCents: number; projectedMonthlyCents: number; unpriced: Ref[] }
  people: { total: number; activeLast7Days: number }
  attention: {
    followUpsDue: Array<{ id: string; title: string; dueDate: string; orgId: string | null; orgName: string | null; assigneeName: string | null; overdue: boolean }>
    openFollowUps: number
    trialsEnding: Array<Ref & { endsAt: string }>
    paymentProblems: Ref[]
    atRisk: Ref[]
    quiet: Array<Ref & { lastActiveAt: string | null }>
  }
  support: { visitsLast7Days: number; activeNow: number }
}

/** Whole dollars when the amount is round, cents when it is not: $1,250 / $149.50. */
const money = (cents: number) => formatCents(cents).replace(/\.00$/, '')
const longDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })

/**
 * /admin: the CEO view. One headline (monthly revenue), a row of the numbers
 * that run the business, and the list of what needs a look today. Test
 * workspaces marked internal are left out of every number.
 */
export function AdminDashboard() {
  const q = useQuery({ queryKey: ['admin', 'dashboard'], queryFn: () => api.get<Dashboard>('/api/admin/dashboard'), refetchInterval: 60_000 })
  if (q.isLoading) return <CenterLoader />
  if (q.isError || !q.data) return <div className="page"><Notice tone="error">{errorMessage(q.error)}</Notice></div>
  const d = q.data
  const a = d.attention
  const due = a.followUpsDue
  const needsLook = due.length + a.trialsEnding.length + a.paymentProblems.length + a.atRisk.length + a.quiet.length + d.revenue.unpriced.length

  return (
    <div className="page wide">
      <PageHead title="Dashboard" sub={`${longDate(d.today)} · ${d.timeZone.replace(/_/g, ' ')}`} />
      <div className="stack">
        <div className="card">
          <div className="card-body">
            <div className="hero-figure" data-testid="mrr">
              <span className="label">Monthly revenue</span>
              <span className="value">{money(d.revenue.monthlyCents)}</span>
              <span className="sub">
                from {d.revenue.payingClients} paying client{d.revenue.payingClients === 1 ? '' : 's'}
                {d.revenue.unpriced.length ? ` · ${d.revenue.unpriced.length} with no price recorded` : ''}
              </span>
            </div>
          </div>
        </div>

        <div className="kpi-row">
          <Tile label="Projected monthly revenue" value={money(d.revenue.projectedMonthlyCents)} sub={`incl. ${d.revenue.trialClients} on trial (${money(d.revenue.trialMonthlyCents)})`} />
          <Tile label="Clients" value={d.clients.total} sub={`${d.clients.activeLast7Days} active in the last 7 days`} />
          <Tile label="New clients, 30 days" value={d.clients.newLast30Days} sub={`${d.clients.newLast7Days} in the last 7 days`} />
          <Tile label="People using it, 7 days" value={d.people.activeLast7Days} sub={`of ${d.people.total} with an account`} />
          <Tile label="Follow-ups due" value={due.length} sub={`${a.openFollowUps} open in all`} testId="followups-due" />
          <Tile label="Support visits, 7 days" value={d.support.visitsLast7Days} sub={d.support.activeNow ? `${d.support.activeNow} open right now` : 'none open now'} />
        </div>

        <div className="dash-grid">
          <Card title="Needs a look" flush>
            {needsLook === 0 ? (
              <Empty title="Nothing needs a look today" />
            ) : (
              <div data-testid="needs-a-look">
                {due.length ? (
                  <Group title="Follow-ups due">
                    {due.map((t) => (
                      <li key={t.id}>
                        <span>
                          {t.orgId ? <Link to="/admin/workspaces/$orgId" params={{ orgId: t.orgId }}>{t.orgName}</Link> : <span className="muted">Internal</span>}
                          {' · '}
                          {t.title}
                        </span>
                        <span className="row nowrap">
                          {t.overdue ? <Badge tone="danger">Overdue</Badge> : <Badge tone="warning">Today</Badge>}
                          <span className="muted small">{t.assigneeName ?? 'Unassigned'}</span>
                        </span>
                      </li>
                    ))}
                  </Group>
                ) : null}
                <ClientGroup title="Payment problems" list={a.paymentProblems} right={(c) => <Badge tone="danger">{c.detail?.replace('_', ' ')}</Badge>} />
                <ClientGroup title="Trials ending in 14 days" list={a.trialsEnding} right={(c) => <span className="muted small">ends {formatDate(c.endsAt)}</span>} />
                <ClientGroup title="At risk" list={a.atRisk} right={() => <Badge tone="warning">At risk</Badge>} />
                <ClientGroup title="Quiet for 14 days or more" list={a.quiet} right={(c) => <span className="muted small">last active {relativeDays(c.lastActiveAt)}</span>} />
                <ClientGroup title="Paying, but no price recorded" list={d.revenue.unpriced} right={() => <span className="muted small">add it on their page</span>} />
              </div>
            )}
          </Card>

          <div className="stack">
            <Card title="Clients by stage">
              <div className="meter-list">
                {CLIENT_STAGES.map((s) => {
                  const n = d.clients.byStage[s] ?? 0
                  const share = d.clients.total ? n / d.clients.total : 0
                  return (
                    <div className="meter-row" key={s}>
                      <span className="name">{CLIENT_STAGE_LABELS[s]}</span>
                      <div className="meter-track" role="img" aria-label={`${CLIENT_STAGE_LABELS[s]}: ${n} of ${d.clients.total} clients`} title={`${n} of ${d.clients.total}`}>
                        {n ? <div className="meter-fill" style={{ width: `${Math.max(share * 100, 3)}%` }} /> : null}
                      </div>
                      <span className="figure">{n}</span>
                    </div>
                  )
                })}
              </div>
            </Card>
            <Card title="Newest clients" flush>
              {d.clients.newest.length ? (
                <ul className="attention-list">
                  {d.clients.newest.map((c) => (
                    <li key={c.id}>
                      <Link to="/admin/workspaces/$orgId" params={{ orgId: c.id }}>
                        {c.name}
                      </Link>
                      <span className="muted small nowrap">
                        {planLabel(c.plan)} · {formatDate(c.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty title="No clients yet" />
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}

function Tile({ label, value, sub, testId }: { label: string; value: string | number; sub?: string; testId?: string }) {
  return (
    <div className="stat-tile" data-testid={testId}>
      <span className="label">{label}</span>
      <span className="value">{typeof value === 'number' ? value.toLocaleString('en-US') : value}</span>
      {sub ? <span className="sub">{sub}</span> : null}
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <div className="attention-group">{title}</div>
      <ul className="attention-list">{children}</ul>
    </>
  )
}

function ClientGroup<T extends Ref>({ title, list, right }: { title: string; list: T[]; right: (c: T) => ReactNode }) {
  if (!list.length) return null
  return (
    <Group title={title}>
      {list.map((c) => (
        <li key={c.id}>
          <Link to="/admin/workspaces/$orgId" params={{ orgId: c.id }}>
            {c.name}
          </Link>
          <span className="row nowrap">{right(c)}</span>
        </li>
      ))}
    </Group>
  )
}
