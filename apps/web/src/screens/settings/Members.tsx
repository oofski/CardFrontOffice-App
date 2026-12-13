import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ROLES, isRoleKey } from '@cfo/entitlements'
import { Badge, Button, Card, CenterLoader, CopyButton, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { useMe, usePermission, useWorkspace } from '../../lib/session'
import type { Invitation, Member } from '../../lib/types'
import { NoAccess } from '../workspace/Gates'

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
  const qc = useQueryClient()
  const base = ['ws', ws.org.slug]
  const members = useQuery({ queryKey: [...base, 'members'], queryFn: () => api.get<MembersResponse>(orgApi(ws.org.slug, '/members')), enabled: canView })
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
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Two-step</th>
              <th>Joined</th>
              {canManage ? <th /> : null}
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
                  </td>
                  <td>{m.twoFactorEnabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}</td>
                  <td className="muted nowrap">{formatDate(m.joinedAt, ws.org.timeZone)}</td>
                  {canManage ? (
                    <td style={{ textAlign: 'right' }}>
                      {editable ? (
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
      </Card>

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
