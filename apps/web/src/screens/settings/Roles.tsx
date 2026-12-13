import { Fragment } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card, CenterLoader } from '@cfo/ui'
import { api, orgApi } from '../../lib/api'
import { useEntitlements, useWorkspace } from '../../lib/session'

interface RolesResponse {
  roles: Array<{ key: string; label: string; canDo: string; cannotDo: string }>
  matrix: Array<{ permission: string; label: string; group: string; feature?: string; roles: string[] }>
}

/** What each role can do. Read-only in phase 1; the roles editor is an Enterprise feature for later. */
export function RolesSettings() {
  const ws = useWorkspace()
  const ent = useEntitlements()
  const q = useQuery({ queryKey: ['ws', ws.org.slug, 'roles'], queryFn: () => api.get<RolesResponse>(orgApi(ws.org.slug, '/settings/roles')) })
  if (q.isLoading || !q.data) return <CenterLoader />
  const { roles, matrix } = q.data
  const groups = [...new Set(matrix.map((m) => m.group))]
  return (
    <div className="stack">
      <div className="grid-3">
        {roles.map((r) => (
          <Card key={r.key} title={r.label}>
            <p>{r.canDo}</p>
            <p className="muted small">Cannot: {r.cannotDo}</p>
          </Card>
        ))}
      </div>
      <Card title="Permissions by role" flush>
        <div className="table-scroll">
          <table className="table roles-matrix">
            <thead>
              <tr>
                <th>Permission</th>
                {roles.map((r) => (
                  <th key={r.key} className="center">
                    {r.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g}>
                  <tr className="group-row">
                    <td colSpan={roles.length + 1}>{g}</td>
                  </tr>
                  {matrix
                    .filter((m) => m.group === g)
                    .map((m) => {
                      const off = m.feature ? !ent.can(m.feature) : false
                      return (
                        <tr key={m.permission} className={off ? 'dim' : ''}>
                          <td>
                            {m.label}
                            {off ? <span className="muted small"> · not on this plan</span> : null}
                          </td>
                          {roles.map((r) => (
                            <td key={r.key} className="center">
                              {m.roles.includes(r.key) ? '✓' : ''}
                            </td>
                          ))}
                        </tr>
                      )
                    })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
