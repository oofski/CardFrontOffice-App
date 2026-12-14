import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ROLES, isRoleKey } from '@cfo/entitlements'
import { Badge, Button, Card, CenterLoader, CopyButton, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { useEntitlements, useMe, usePermission, useWorkspace } from '../../lib/session'
import type { Invitation, Member } from '../../lib/types'
import { NoAccess } from '../workspace/Gates'
import { rolesQueryKey, type MatrixRow, type RolesResponse } from './Roles'
import './roles.css'

interface MembersResponse {
  members: Member[]
  seats: { used: number; limit: number | null }
  assignableRoles: string[]
}

const roleLabel = (r: string) => (isRoleKey(r) ? ROLES[r].label : r)

/** Who is in the workspace, their roles, and invitations still open. */
export function MembersSettings() {
  const ws = useWorkspace()
  const me = useMe()
  const canView = usePermission('members.view')
  const canManage = usePermission('members.manage')
  const canAccess = usePermission('roles.manage')
  const editsOn = useEntitlements().can('people.rolesEditor')
  const qc = useQueryClient()
  const base = ['ws', ws.org.slug]
  const members = useQuery({ queryKey: [...base, 'members'], queryFn: () => api.get<MembersResponse>(orgApi(ws.org.slug, '/members')), enabled: canView })
  // The role lists, for "Via role" in Individual access. Only needed by someone who may give extras.
  const roles = useQuery({ queryKey: rolesQueryKey(ws.org.slug), queryFn: () => api.get<RolesResponse>(orgApi(ws.org.slug, '/settings/roles')), enabled: canView && canAccess })
  const [accessFor, setAccessFor] = useState('')
  const accessRef = useRef<HTMLDivElement>(null)
  const invites = useQuery({ queryKey: [...base, 'invitations'], queryFn: () => api.get<Invitation[]>(orgApi(ws.org.slug, '/invitations')), enabled: canView })
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('packer')
  const [lastInvite, setLastInvite] = useState<{ email: string; url: string } | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: base })

  const invite = useMutation({
    mutationFn: () => api.post<{ id: string; url: string }>(orgApi(ws.org.slug, '/invitations'), { email: email.trim(), role }),
    onSuccess: (r) => {
      setLastInvite({ email: email.trim(), url: r.url })
      setEmail('')
      void refresh()
    }
  })
  const changeRole = useMutation({ mutationFn: (v: { id: string; role: string }) => api.patch(orgApi(ws.org.slug, `/members/${v.id}`), { role: v.role }), onSettled: refresh })
  const remove = useMutation({ mutationFn: (id: string) => api.del(orgApi(ws.org.slug, `/members/${id}`)), onSuccess: () => { setRemoving(null); void refresh() } })
  const cancel = useMutation({ mutationFn: (id: string) => api.del(orgApi(ws.org.slug, `/invitations/${id}`)), onSettled: refresh })

  if (!canView) return <NoAccess what="Members" />
  if (members.isLoading || !members.data) return <CenterLoader />

  const { seats, assignableRoles } = members.data
  // People whose extras this person may change: anyone whose role they could give, never an owner, never themselves.
  const accessEditable = (m: Member): boolean => canAccess && m.role !== 'owner' && assignableRoles.includes(m.role) && m.userId !== me.data?.user?.id
  const openAccess = (m: Member): void => {
    setAccessFor(m.id)
    requestAnimationFrame(() => accessRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  const full = seats.limit !== null && seats.used >= seats.limit
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    setLastInvite(null)
    invite.mutate()
  }

  return (
    <div className="stack">
      {canManage ? (
        <Card title="Invite someone" actions={<span className="muted small">{seats.limit === null ? `${seats.used} people` : `${seats.used} of ${seats.limit} places used`}</span>}>
          <form className="invite-form" onSubmit={submit}>
            <Field label="Email" htmlFor="inv-email">
              <Input id="inv-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
            </Field>
            <Field label="Role" htmlFor="inv-role">
              <Select id="inv-role" value={role} onChange={(e) => setRole(e.target.value)}>
                {assignableRoles.map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="primary" type="submit" loading={invite.isPending} disabled={full}>
              Send invitation
            </Button>
          </form>
          {full ? <Notice tone="warning">Every place on this plan is in use (members plus open invitations). Remove someone or cancel an invitation to invite another.</Notice> : null}
          {invite.isError ? <Notice tone="error">{errorMessage(invite.error)}</Notice> : null}
          {lastInvite ? (
            <Notice tone="success">
              <div className="stack tight">
                <span>Invitation sent to {lastInvite.email}. You can also pass on the link yourself:</span>
                <div className="row">
                  <code className="invite-link grow" data-testid="invite-link">
                    {lastInvite.url}
                  </code>
                  <CopyButton text={lastInvite.url} label="Copy link" />
                </div>
              </div>
            </Notice>
          ) : null}
        </Card>
      ) : null}

      <Card title="Members" flush>
        {changeRole.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(changeRole.error)}</Notice>
          </div>
        ) : null}
        <div className="table-scroll">
          <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Two-step</th>
              <th>Joined</th>
              {canManage || canAccess ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {members.data.members.map((m) => {
              const self = m.userId === me.data?.user?.id
              const editable = canManage && !self && assignableRoles.includes(m.role)
              return (
                <tr key={m.id} data-testid="member-row">
                  <td>
                    {m.name} {self ? <Badge>you</Badge> : null}
                  </td>
                  <td className="muted">{m.email}</td>
                  <td>
                    {editable ? (
                      <Select aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => changeRole.mutate({ id: m.id, role: e.target.value })} style={{ width: 140, height: 28 }}>
                        {assignableRoles.map((r) => (
                          <option key={r} value={r}>
                            {roleLabel(r)}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      m.roleLabel
                    )}
                    {m.extras?.length ? (
                      <span className="member-extras">
                        {' '}
                        <Badge tone={editsOn ? 'brand' : 'neutral'}>
                          +{m.extras.length} extra{editsOn ? '' : ', off on this plan'}
                        </Badge>
                      </span>
                    ) : null}
                  </td>
                  <td>{m.twoFactorEnabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}</td>
                  <td className="muted nowrap">{formatDate(m.joinedAt, ws.org.timeZone)}</td>
                  {canManage || canAccess ? (
                    <td className="nowrap" style={{ textAlign: 'right' }}>
                      {accessEditable(m) ? (
                        <Button size="sm" variant="ghost" onClick={() => openAccess(m)}>
                          Access
                        </Button>
                      ) : null}
                      {canManage && editable ? (
                        <Button size="sm" variant="ghost" onClick={() => setRemoving(m)}>
                          Remove
                        </Button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              )
            })}
          </tbody>
          </table>
        </div>
      </Card>

      {canAccess && roles.data ? (
        <div ref={accessRef}>
          <IndividualAccess
            people={members.data.members.filter(accessEditable)}
            matrix={roles.data.matrix}
            changeable={roles.data.editor.changeable}
            selectedId={accessFor}
            onSelect={setAccessFor}
            onSaved={refresh}
          />
        </div>
      ) : null}

      {invites.data?.length ? (
        <Card title="Open invitations" flush>
          <table className="table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Expires</th>
                {canManage ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {invites.data.map((i) => (
                <tr key={i.id}>
                  <td>{i.email}</td>
                  <td>{i.roleLabel}</td>
                  <td className="muted">{i.expired ? <Badge tone="warning">Expired</Badge> : formatDate(i.expiresAt, ws.org.timeZone)}</td>
                  {canManage ? (
                    <td className="nowrap" style={{ textAlign: 'right' }}>
                      {i.url && !i.expired ? <CopyButton text={i.url} label="Copy link" /> : null}{' '}
                      <Button size="sm" variant="ghost" onClick={() => cancel.mutate(i.id)}>
                        Cancel
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      {removing ? (
        <Modal
          title={`Remove ${removing.name}?`}
          onClose={() => setRemoving(null)}
          footer={
            <>
              <Button onClick={() => setRemoving(null)}>Keep</Button>
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(removing.id)}>
                Remove from workspace
              </Button>
            </>
          }
        >
          {remove.isError ? <Notice tone="error">{errorMessage(remove.error)}</Notice> : null}
          <p>
            {removing.name} loses access to {ws.org.name} straight away. Their account stays, and so does everything they did here.
          </p>
        </Modal>
      ) : null}
    </div>
  )
}

/**
 * INDIVIDUAL ACCESS: extra permissions for one person on top of their role.
 * Rows their role already gives are ticked and locked ("Via role"); rows the
 * person changing them does not hold are locked ("Unavailable"), as are rows
 * the plan does not include. Extras only add: taking something away from one
 * person means changing their role.
 */
function IndividualAccess({
  people,
  matrix,
  changeable,
  selectedId,
  onSelect,
  onSaved
}: {
  people: Member[]
  matrix: MatrixRow[]
  changeable: string[]
  selectedId: string
  onSelect: (id: string) => void
  onSaved: () => Promise<unknown>
}) {
  const ws = useWorkspace()
  const selected = people.find((p) => p.id === selectedId) ?? people[0] ?? null
  const [extras, setExtras] = useState<Set<string>>(new Set())
  const [done, setDone] = useState<string | null>(null)
  const savedExtras = selected?.extras
  // Start again from what is saved whenever the person (or their saved extras) changes.
  useEffect(() => {
    setExtras(new Set(savedExtras ?? []))
  }, [selected?.id, savedExtras])
  const groups = useMemo(() => {
    const g: Record<string, MatrixRow[]> = {}
    for (const row of matrix) (g[row.group] ??= []).push(row)
    return g
  }, [matrix])
  const dirty = useMemo(() => {
    const before = new Set(savedExtras ?? [])
    if (before.size !== extras.size) return true
    for (const p of extras) if (!before.has(p)) return true
    return false
  }, [extras, savedExtras])
  const save = useMutation({
    mutationFn: (v: { id: string; permissions: string[] }) => api.put(orgApi(ws.org.slug, `/members/${v.id}/permissions`), { permissions: v.permissions }),
    onSuccess: async () => {
      await onSaved()
      setDone(`Updated ${selected?.name.split(' ')[0] ?? 'their'}’s access.`)
    }
  })

  if (!people.length) return null

  const toggle = (p: string): void => {
    setDone(null)
    setExtras((prev) => {
      const next = new Set(prev)
      if (next.has(p)) next.delete(p)
      else next.add(p)
      return next
    })
  }

  return (
    <Card title="Individual access">
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>
          Give one person extra permissions on top of their role. Extras only add; to take away something a role gives, change their role or the role itself (Settings →
          Roles). You can only hand out permissions you have yourself.
        </p>
        <div className="access-head">
          <Select aria-label="Person" value={selected?.id ?? ''} onChange={(e) => { setDone(null); onSelect(e.target.value) }}>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.roleLabel}
              </option>
            ))}
          </Select>
        </div>
        {selected ? (
          <div data-testid="individual-access">
            {Object.entries(groups).map(([group, rows]) => (
              <div key={group}>
                <div className="access-group">{group}</div>
                <div className="access-list">
                  {rows.map((row) => {
                    const viaRole = row.roles.includes(selected.role)
                    const granted = extras.has(row.permission)
                    const locked = viaRole || !row.inPlan || !changeable.includes(row.permission)
                    const tag = !row.inPlan ? (
                      <Badge>Not on this plan</Badge>
                    ) : viaRole ? (
                      <Badge>Via role</Badge>
                    ) : !changeable.includes(row.permission) ? (
                      <Badge>Unavailable</Badge>
                    ) : granted ? (
                      <Badge tone="brand">Granted</Badge>
                    ) : null
                    return (
                      <label key={row.permission} className={`access-row ${locked ? 'locked' : ''}`.trim()}>
                        <input type="checkbox" checked={viaRole || granted} disabled={locked} onChange={() => toggle(row.permission)} />
                        <span className="access-label">{row.label}</span>
                        {tag}
                      </label>
                    )
                  })}
                </div>
              </div>
            ))}
            <div className="access-foot">
              {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
              {done && !dirty ? <Notice tone="success">{done}</Notice> : null}
              <Button variant="primary" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate({ id: selected.id, permissions: [...extras] })}>
                Save access
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  )
}
