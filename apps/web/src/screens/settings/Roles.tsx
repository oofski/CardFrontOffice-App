import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PLANS, type PlanKey } from '@cfo/entitlements'
import { Badge, Button, Card, CenterLoader, Notice, Select } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { useWorkspace } from '../../lib/session'
import './roles.css'

export interface RoleCard {
  key: string
  label: string
  rank: number
  canDo: string
  cannotDo: string
  /** Permissions in force for this role here (the plan's features only). */
  count: number
  /** Differs from the default list in this workspace. */
  changed: boolean
}

export interface MatrixRow {
  permission: string
  label: string
  group: string
  feature?: string
  inPlan: boolean
  /** Roles that have it in this workspace now. */
  roles: string[]
  /** Roles that have it by default. */
  defaultRoles: string[]
}

export interface RolesResponse {
  roles: RoleCard[]
  matrix: MatrixRow[]
  editor: {
    inPlan: boolean
    canEdit: boolean
    supportAccess: boolean
    editableRoles: string[]
    changeable: string[]
    savedChanges: number
    plan: string | null
  }
}

export const rolesQueryKey = (slug: string) => ['ws', slug, 'roles']

const cellKey = (role: string, permission: string) => `${role}|${permission}`

/**
 * Settings → Roles: what each role can do here. Read-only for most people;
 * with the roles editor (Team and up) someone holding "Adjust what each role
 * can do" ticks and unticks permissions for roles at or below their own, and
 * only permissions they hold themselves. The server checks every rule again.
 */
export function RolesSettings() {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: rolesQueryKey(ws.org.slug), queryFn: () => api.get<RolesResponse>(orgApi(ws.org.slug, '/settings/roles')) })
  // Ticks not yet saved: role|permission -> wanted.
  const [draft, setDraft] = useState<Record<string, boolean>>({})
  const [only, setOnly] = useState('')
  const [saved, setSaved] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: (changes: Array<{ role: string; permission: string; granted: boolean }>) =>
      api.patch<{ changed: Array<{ role: string; added: string[]; removed: string[] }> }>(orgApi(ws.org.slug, '/settings/roles'), { changes }),
    onSuccess: async (r) => {
      // The person's own permissions may have changed too, so the whole workspace is read again.
      await qc.invalidateQueries({ queryKey: ['ws', ws.org.slug] })
      setDraft({})
      const n = r.changed.reduce((s, c) => s + c.added.length + c.removed.length, 0)
      setSaved(n ? `Saved ${n} change${n === 1 ? '' : 's'}.` : 'Nothing needed saving.')
    }
  })

  // The "Saved" line goes away on its own after a few seconds.
  useEffect(() => {
    if (!saved) return
    const t = setTimeout(() => setSaved(null), 4000)
    return () => clearTimeout(t)
  }, [saved])

  const data = q.data
  const rows = useMemo(() => data?.matrix ?? [], [data])
  const pending = useMemo(() => {
    const out: Array<{ role: string; permission: string; granted: boolean }> = []
    for (const row of rows) {
      for (const role of data?.roles ?? []) {
        const k = cellKey(role.key, row.permission)
        if (k in draft && draft[k] !== row.roles.includes(role.key)) out.push({ role: role.key, permission: row.permission, granted: draft[k]! })
      }
    }
    return out
  }, [rows, data, draft])

  if (q.isLoading || !data) return <CenterLoader />

  const { roles, editor } = data
  const groups = [...new Set(rows.map((m) => m.group))]
  const shown = only ? roles.filter((r) => r.key === only) : roles
  const planLabel = PLANS[ws.entitlements.plan as PlanKey]?.label ?? ws.entitlements.plan
  const needPlan = editor.plan ? (PLANS[editor.plan as PlanKey]?.label ?? editor.plan) : 'Team'

  const has = (row: MatrixRow, role: string): boolean => {
    const k = cellKey(role, row.permission)
    return k in draft ? draft[k]! : row.roles.includes(role)
  }
  const editable = (row: MatrixRow, role: string): boolean =>
    editor.canEdit && role !== 'owner' && row.inPlan && editor.editableRoles.includes(role) && editor.changeable.includes(row.permission)
  const toggle = (row: MatrixRow, role: string): void => {
    setSaved(null)
    const k = cellKey(role, row.permission)
    setDraft((d) => ({ ...d, [k]: !has(row, role) }))
  }
  const putBack = (role: string): void => {
    setSaved(null)
    setDraft((d) => {
      const next = { ...d }
      for (const row of rows) if (editable(row, role)) next[cellKey(role, row.permission)] = row.defaultRoles.includes(role)
      return next
    })
  }
  const differsFromDefault = (role: string): boolean => rows.some((row) => has(row, role) !== row.defaultRoles.includes(role))

  return (
    <div className="stack roles-page">
      {!editor.inPlan ? (
        <Notice tone="info">
          <div className="stack tight" data-testid="roles-upgrade">
            <span>
              Changing what each role can do, and giving one person extra permissions, comes with the <strong>{needPlan}</strong> plan. This workspace is on{' '}
              <strong>{planLabel}</strong>, so the roles below are the standard ones.
            </span>
            {editor.savedChanges ? (
              <span>
                The {editor.savedChanges} change{editor.savedChanges === 1 ? '' : 's'} made here before {editor.savedChanges === 1 ? 'is' : 'are'} kept, switched off, and
                come back with the {needPlan} plan.
              </span>
            ) : null}
            <span>
              <Link to="/$orgSlug/upgrade" params={{ orgSlug: ws.org.slug }}>
                Compare what each plan adds
              </Link>
            </span>
          </div>
        </Notice>
      ) : editor.supportAccess ? (
        <Notice tone="warning">Support access cannot change roles or anyone’s permissions. The workspace’s owner or an admin can.</Notice>
      ) : editor.canEdit ? (
        <p className="muted small roles-help">
          Tick a box to give a role a permission; untick it to take it away. The Owner role always has everything. You can change roles at or below your own, and only
          permissions you have yourself. Changes reach everyone with that role the moment you save.
        </p>
      ) : (
        <p className="muted small roles-help">These are the roles in this workspace. Only someone who may adjust roles can change them; ask an owner.</p>
      )}

      <div className="grid-3">
        {roles.map((r) => {
          const changed = differsFromDefault(r.key)
          const canReset = editor.canEdit && r.key !== 'owner' && editor.editableRoles.includes(r.key) && changed
          return (
            <Card key={r.key} title={r.label} actions={changed ? <Badge tone="brand">Changed here</Badge> : null}>
              <p>{r.canDo}</p>
              <p className="muted small">Cannot: {r.cannotDo}</p>
              <div className="role-card-foot">
                <span className="muted small nowrap" data-testid={`role-count-${r.key}`}>
                  {r.count} permission{r.count === 1 ? '' : 's'}
                </span>
                {canReset ? (
                  <Button size="sm" variant="ghost" onClick={() => putBack(r.key)}>
                    Put back defaults
                  </Button>
                ) : null}
              </div>
            </Card>
          )
        })}
      </div>

      <Card
        title="Permissions by role"
        flush
        actions={
          <Select aria-label="Show roles" value={only} onChange={(e) => setOnly(e.target.value)} className="roles-only">
            <option value="">All roles</option>
            {roles.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label} only
              </option>
            ))}
          </Select>
        }
      >
        <div className="table-scroll">
          <table className="table roles-matrix">
            <thead>
              <tr>
                <th className="perm-col">Permission</th>
                {shown.map((r) => (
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
                    <td className="perm-col">{g}</td>
                    <td colSpan={shown.length} />
                  </tr>
                  {rows
                    .filter((m) => m.group === g)
                    .map((m) => (
                      <tr key={m.permission} className={m.inPlan ? '' : 'dim'} data-permission={m.permission}>
                        <td className="perm-col">
                          {m.label}
                          {m.inPlan ? null : <span className="muted small"> · not on this plan</span>}
                        </td>
                        {shown.map((r) => {
                          const on = has(m, r.key)
                          const changed = on !== m.defaultRoles.includes(r.key)
                          const unsaved = cellKey(r.key, m.permission) in draft && draft[cellKey(r.key, m.permission)] !== m.roles.includes(r.key)
                          const cls = ['center', changed ? 'changed' : '', unsaved ? 'unsaved' : ''].filter(Boolean).join(' ')
                          return (
                            <td key={r.key} className={cls}>
                              {editable(m, r.key) ? (
                                <input type="checkbox" className="role-tick" aria-label={`${m.label}: ${r.label}`} checked={on} onChange={() => toggle(m, r.key)} />
                              ) : on ? (
                                <span aria-label={`${r.label} has this`}>✓</span>
                              ) : (
                                <span className="perm-dash" aria-hidden>
                                  —
                                </span>
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small roles-legend">
          <span className="legend-swatch changed" aria-hidden /> Different from the standard role{editor.canEdit ? '. Greyed rows and plain ticks cannot be changed by you.' : '.'}
        </p>
      </Card>

      {pending.length || saved || save.isError ? (
        <div className="roles-savebar" role="region" aria-label="Unsaved role changes">
          {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
          {pending.length ? (
            <div className="row wrap">
              <span className="grow">
                {pending.length} change{pending.length === 1 ? '' : 's'} not saved
              </span>
              <Button
                onClick={() => {
                  setDraft({})
                  save.reset()
                }}
              >
                Discard
              </Button>
              <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(pending)}>
                Save changes
              </Button>
            </div>
          ) : saved ? (
            <Notice tone="success">{saved}</Notice>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
