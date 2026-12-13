import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { PLANS, isPlanKey } from '@cfo/entitlements'
import { Badge, Card, CenterLoader, Empty, Input, PageHead } from '@cfo/ui'
import { api } from '../../lib/api'
import { formatDate, relativeDays } from '../../lib/format'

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
}

export const planLabel = (p: string | null | undefined) => (p && isPlanKey(p) ? PLANS[p].label : (p ?? '—'))

export function AdminWorkspaces() {
  const [q, setQ] = useState('')
  const navigate = useNavigate()
  const list = useQuery({ queryKey: ['admin', 'workspaces', q], queryFn: () => api.get<Row[]>(`/api/admin/workspaces?q=${encodeURIComponent(q)}`) })
  return (
    <div className="page wide">
      <PageHead
        title="Workspaces"
        sub="Every customer, its plan, and anything that needs a look."
        actions={
          <>
            <Input placeholder="Search name or short name" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} aria-label="Search workspaces" />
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
          <Empty title="No workspaces" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Workspace</th>
                <th>Plan</th>
                <th>Status</th>
                <th className="num">Members</th>
                <th>Last active</th>
                <th>Created</th>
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
                  <td>{planLabel(w.plan)}</td>
                  <td>
                    <Badge tone={w.status === 'active' ? 'success' : w.status === 'trialing' ? 'brand' : 'warning'}>{w.status ?? '—'}</Badge>
                  </td>
                  <td className="num">
                    {w.members}
                    {w.pendingInvites ? <span className="muted"> +{w.pendingInvites}</span> : null}
                  </td>
                  <td className="nowrap">{relativeDays(w.lastActiveAt)}</td>
                  <td className="nowrap muted">{formatDate(w.createdAt)}</td>
                  <td>
                    <div className="row wrap">
                      {w.flags.noLoginIn7Days ? <Badge tone="warning">No sign-in 7 days</Badge> : null}
                      {w.flags.paymentFailing ? <Badge tone="danger">Payment failing</Badge> : null}
                      {w.isInternal ? <Badge>Internal</Badge> : null}
                      {!w.allowSupportAccess ? <Badge>Support off</Badge> : null}
                      {w.activeOverrides ? <Badge tone="brand">{w.activeOverrides} override{w.activeOverrides > 1 ? 's' : ''}</Badge> : null}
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
