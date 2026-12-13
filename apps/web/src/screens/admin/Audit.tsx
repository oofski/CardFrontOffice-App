import { useEffect, useState } from 'react'
import { useSearch } from '@tanstack/react-router'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Badge, Button, Card, CenterLoader, Empty, Input, PageHead, Select } from '@cfo/ui'
import { api } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import type { AuditRow } from '../../lib/types'

/** Every write, across every workspace: who, as whom (support access), what, before and after. */
export function AdminAudit() {
  const search = useSearch({ strict: false }) as { orgId?: string }
  const [orgId, setOrgId] = useState(search.orgId ?? '')
  const [action, setAction] = useState('')
  const [debounced, setDebounced] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(action.trim()), 300)
    return () => clearTimeout(t)
  }, [action])
  const workspaces = useQuery({ queryKey: ['admin', 'workspaces', ''], queryFn: () => api.get<Array<{ id: string; name: string }>>('/api/admin/workspaces?q=') })
  const rows = useInfiniteQuery({
    queryKey: ['admin', 'audit', orgId, debounced],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '100' })
      if (orgId) p.set('orgId', orgId)
      if (debounced) p.set('action', debounced)
      if (pageParam) p.set('before', pageParam)
      return api.get<AuditRow[]>(`/api/admin/audit?${p.toString()}`)
    },
    getNextPageParam: (last) => (last.length === 100 ? last[last.length - 1]?.createdAt : undefined)
  })
  const all = rows.data?.pages.flat() ?? []
  return (
    <div className="page wide">
      <PageHead
        title="Audit log"
        sub="Every change anyone made, including support-access visits."
        actions={
          <>
            <Select aria-label="Workspace" value={orgId} onChange={(e) => setOrgId(e.target.value)} style={{ width: 220 }}>
              <option value="">All workspaces</option>
              {(workspaces.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
            <Input aria-label="Action contains" placeholder="Action contains…" value={action} onChange={(e) => setAction(e.target.value)} style={{ width: 200 }} />
          </>
        }
      />
      <Card flush>
        {rows.isLoading ? (
          <CenterLoader />
        ) : !all.length ? (
          <Empty title="Nothing recorded" />
        ) : (
          <table className="table audit-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Workspace</th>
                <th>Who</th>
                <th>Action</th>
                <th>Record</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {all.map((r) => (
                <AuditLine key={r.id} r={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {rows.hasNextPage ? (
        <div style={{ marginTop: 12 }}>
          <Button onClick={() => void rows.fetchNextPage()} loading={rows.isFetchingNextPage}>
            Load older
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function AuditLine({ r, open, onToggle }: { r: AuditRow; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr data-testid="audit-row" data-action={r.action}>
        <td className="nowrap">{formatInstant(r.createdAt)}</td>
        <td>{r.orgName ?? <span className="muted">platform</span>}</td>
        <td>
          {r.userName ?? <span className="muted">system</span>}
          {r.impersonatorId ? (
            <div>
              <Badge tone="support">via support: {r.impersonatorName ?? 'admin'}</Badge>
            </div>
          ) : null}
        </td>
        <td className="mono">{r.action}</td>
        <td className="muted small">
          {r.entity}
          {r.entityId ? <span className="mono"> {r.entityId.slice(0, 8)}…</span> : null}
        </td>
        <td style={{ textAlign: 'right' }}>
          {r.before || r.after ? (
            <Button size="sm" variant="ghost" onClick={onToggle}>
              {open ? 'Hide' : 'Details'}
            </Button>
          ) : null}
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={6}>
            <div className="grid-2">
              <div>
                <div className="muted small">Before</div>
                <pre className="json">{JSON.stringify(r.before, null, 2) ?? '—'}</pre>
              </div>
              <div>
                <div className="muted small">After</div>
                <pre className="json">{JSON.stringify(r.after, null, 2) ?? '—'}</pre>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}
