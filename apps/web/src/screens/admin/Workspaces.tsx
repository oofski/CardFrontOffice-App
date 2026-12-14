import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { PLANS, isPlanKey } from '@cfo/entitlements'
import { CLIENT_STAGE_LABELS, formatCents, isClientStage } from '@cfo/domain'
import { Badge, Card, CenterLoader, Empty, Input, PageHead } from '@cfo/ui'
import { api } from '../../lib/api'
import { formatDay, relativeDays } from '../../lib/format'

interface Row {
  id: string
  name: string
  slug: string
  createdAt: string
  lastActiveAt: string | null
  isInternal: boolean
  allowSupportAccess: boolean
  plan: string | null
  status: string | null
  currentPeriodEnd: string | null
  members: number
  pendingInvites: number
  activeOverrides: number
  flags: { noLoginIn7Days: boolean; paymentFailing: boolean }
  stage: string
  monthlyPriceCents: number | null
  tags: string[]
  ownerName: string | null
  openTasks: number
  nextDue: string | null
}

export const stageLabel = (s: string) => (isClientStage(s) ? CLIENT_STAGE_LABELS[s] : s)
const STAGE_TONE: Record<string, 'brand' | 'success' | 'warning' | 'neutral'> = { onboarding: 'brand', active: 'success', at_risk: 'warning', paused: 'neutral', churned: 'neutral' }

export const planLabel = (p: string | null | undefined) => (p && isPlanKey(p) ? PLANS[p].label : (p ?? '—'))

export function AdminWorkspaces() {
  const [q, setQ] = useState('')
  const navigate = useNavigate()
  const list = useQuery({ queryKey: ['admin', 'workspaces', q], queryFn: () => api.get<Row[]>(`/api/admin/workspaces?q=${encodeURIComponent(q)}`) })
  return (
    <div className="page wide">
      <PageHead
        title="Clients"
        sub="Every business on Card Front Office: where the relationship stands, what they pay, who uses it."
        actions={
          <>
            <Input placeholder="Search name or short name" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} aria-label="Search clients" />
            <Link className="btn btn-primary" to="/admin/new">
              New workspace
            </Link>
          </>
        }
      />
      <Card flush>
        {list.isLoading ? (
          <CenterLoader />
        ) : !list.data?.length ? (
          <Empty title="No clients yet" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Client</th>
                <th>Stage</th>
                <th>Plan</th>
                <th className="num">Monthly price</th>
                <th className="num">People</th>
                <th>Last active</th>
                <th>Looked after by</th>
                <th>Next follow-up</th>
                <th>Flags</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((w) => (
                <tr key={w.id} className="clickable" onClick={() => void navigate({ to: '/admin/workspaces/$orgId', params: { orgId: w.id } })}>
                  <td>
                    <Link to="/admin/workspaces/$orgId" params={{ orgId: w.id }} onClick={(e) => e.stopPropagation()}>
                      <strong>{w.name}</strong>
                    </Link>
                    <div className="muted small">/{w.slug}</div>
                  </td>
                  <td>
                    <Badge tone={STAGE_TONE[w.stage] ?? 'neutral'}>{stageLabel(w.stage)}</Badge>
                  </td>
                  <td>
                    {planLabel(w.plan)}
                    <div className="muted small">{w.status ?? 'no subscription'}</div>
                  </td>
                  <td className="num nowrap">{w.monthlyPriceCents === null ? <span className="muted">—</span> : formatCents(w.monthlyPriceCents)}</td>
                  <td className="num" title={w.pendingInvites ? `${w.pendingInvites} invitation(s) not yet accepted` : undefined}>
                    {w.members}
                    {w.pendingInvites ? <span className="muted"> +{w.pendingInvites}</span> : null}
                  </td>
                  <td className="nowrap">{relativeDays(w.lastActiveAt)}</td>
                  <td>{w.ownerName ?? <span className="muted">Nobody yet</span>}</td>
                  <td className="nowrap">
                    {w.nextDue ? formatDay(w.nextDue) : w.openTasks ? 'No date' : <span className="muted">—</span>}
                    {w.openTasks > 1 ? <div className="muted small">{w.openTasks} open</div> : null}
                  </td>
                  <td>
                    <div className="row wrap">
                      {w.flags.noLoginIn7Days ? <Badge tone="warning">No sign-in 7 days</Badge> : null}
                      {w.flags.paymentFailing ? <Badge tone="danger">Payment failing</Badge> : null}
                      {w.isInternal ? <Badge>Internal</Badge> : null}
                      {!w.allowSupportAccess ? <Badge>Support off</Badge> : null}
                      {w.activeOverrides ? <Badge tone="brand">{w.activeOverrides} override{w.activeOverrides > 1 ? 's' : ''}</Badge> : null}
                      {w.tags.map((t) => (
                        <Badge key={t}>#{t}</Badge>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}
