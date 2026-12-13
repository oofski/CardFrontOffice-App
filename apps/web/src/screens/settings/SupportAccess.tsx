import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Card, Checkbox, Empty, Notice } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { usePermission, useWorkspace } from '../../lib/session'

interface Visit {
  id: string
  reason: string
  startedAt: string
  expiresAt: string
  endedAt: string | null
  endReason: string | null
  adminName: string
  targetName: string
}

/** The owner's switch for support access, and every visit there has been. */
export function SupportSettings() {
  const ws = useWorkspace()
  const canManage = usePermission('support.manage')
  const qc = useQueryClient()
  const profile = useQuery({ queryKey: ['ws', ws.org.slug, 'profile'], queryFn: () => api.get<{ allowSupportAccess: boolean }>(orgApi(ws.org.slug, '/settings/profile')) })
  const visits = useQuery({ queryKey: ['ws', ws.org.slug, 'support-sessions'], queryFn: () => api.get<Visit[]>(orgApi(ws.org.slug, '/settings/support-sessions')) })
  const toggle = useMutation({
    mutationFn: (allow: boolean) => api.patch(orgApi(ws.org.slug, '/settings/support-access'), { allowSupportAccess: allow }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['ws', ws.org.slug] })
  })
  const allowed = profile.data?.allowSupportAccess ?? false
  const now = Date.now()
  return (
    <div className="stack">
      <Card title="Support access">
        <div className="stack">
          <Checkbox
            checked={allowed}
            disabled={!canManage || toggle.isPending || !profile.data}
            onChange={(e) => toggle.mutate(e.target.checked)}
            label={<strong>Allow Card Front Office support to access this workspace</strong>}
            hint="When this is on, our support team can open the workspace as one of your members to fix a problem with you: for at most one hour, only after typing a reason, with an orange bar on screen the whole time. Everything they do is recorded under their name. They can never see or change passwords, two-step or billing. Turning this off ends any visit in progress."
          />
          {!canManage ? <p className="muted small">Only an owner can change this.</p> : null}
          {toggle.isError ? <Notice tone="error">{errorMessage(toggle.error)}</Notice> : null}
        </div>
      </Card>
      <Card title="Visits" flush>
        {!visits.data?.length ? (
          <Empty title="No support visits yet" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Started</th>
                <th>Who</th>
                <th>Opened as</th>
                <th>Reason</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {visits.data.map((v) => {
                const open = !v.endedAt && new Date(v.expiresAt).getTime() > now
                return (
                  <tr key={v.id}>
                    <td className="nowrap">{formatInstant(v.startedAt, ws.org.timeZone)}</td>
                    <td>{v.adminName}</td>
                    <td>{v.targetName}</td>
                    <td>{v.reason}</td>
                    <td className="nowrap">
                      {open ? <Badge tone="support">In progress</Badge> : <span className="muted">Ended {formatInstant(v.endedAt ?? v.expiresAt, ws.org.timeZone, { withYear: false })}</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}
