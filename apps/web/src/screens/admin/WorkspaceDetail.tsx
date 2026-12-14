import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Card, CenterLoader, Checkbox, CopyButton, Empty, Field, Input, Modal, Notice, PageHead, Select, Textarea } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatInstant, relativeDays } from '../../lib/format'
import { NotFound } from '../../shell/Root'
import { useAdminOverview } from './AdminShell'
import { planLabel } from './Workspaces'
import { ClientOverview } from './ClientOverview'

interface Override {
  id: string
  kind: 'plan' | 'feature' | 'limit'
  key: string | null
  enabled: boolean | null
  limitValue: number | null
  plan: string | null
  reason: string
  expiresAt: string | null
  createdAt: string
  revokedAt: string | null
}

interface Detail {
  org: { id: string; name: string; slug: string; timeZone: string; allowSupportAccess: boolean; isInternal: boolean; adminNotes: string | null; createdAt: string; lastActiveAt: string | null }
  subscription: { plan: string; status: string; addOns: { website?: boolean; pricing?: boolean; extra_users?: number } | null; currentPeriodEnd: string | null } | null
  entitlements: { plan: string; paidPlan: string; modules: string[]; limits: Record<string, { value: number | null; source: string }> }
  overrides: Override[]
  members: Array<{ memberId: string; userId: string; name: string; email: string; role: string; roleLabel: string; twoFactorEnabled: boolean | null; lastSeenAt: string | null }>
  invitations: Array<{ id: string; email: string; role: string; expiresAt: string; url: string }>
  supportSessions: Array<{ id: string; reason: string; startedAt: string; expiresAt: string; endedAt: string | null; endReason: string | null; adminName: string }>
  usage: { users: number; usersLimit: number | null }
  recentErrors: number
}

export function AdminWorkspaceDetail() {
  const { orgId } = useParams({ strict: false }) as { orgId: string }
  const overview = useAdminOverview()
  const qc = useQueryClient()
  const key = ['admin', 'workspace', orgId]
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Detail>(`/api/admin/workspaces/${orgId}`), retry: false })
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] })
  const [tab, setTab] = useState<'overview' | 'account'>('overview')

  // Subscription form
  const [plan, setPlan] = useState('')
  const [status, setStatus] = useState('')
  const [website, setWebsite] = useState(false)
  const [pricing, setPricing] = useState(false)
  const [extraUsers, setExtraUsers] = useState('0')
  const [notes, setNotes] = useState('')
  useEffect(() => {
    if (!q.data) return
    setPlan(q.data.subscription?.plan ?? 'break_desk')
    setStatus(q.data.subscription?.status ?? 'trialing')
    setWebsite(!!q.data.subscription?.addOns?.website)
    setPricing(!!q.data.subscription?.addOns?.pricing)
    setExtraUsers(String(q.data.subscription?.addOns?.extra_users ?? 0))
    setNotes(q.data.org.adminNotes ?? '')
  }, [q.data])
  const saveSub = useMutation({
    mutationFn: () => api.patch(`/api/admin/workspaces/${orgId}`, { plan, status, addOns: { website, pricing, extra_users: Number(extraUsers) || 0 } }),
    onSuccess: refresh
  })
  const saveNotes = useMutation({ mutationFn: () => api.patch(`/api/admin/workspaces/${orgId}`, { adminNotes: notes || null }), onSuccess: refresh })

  // Overrides
  const [oKind, setOKind] = useState<'feature' | 'limit' | 'plan'>('feature')
  const [oKey, setOKey] = useState('')
  const [oEnabled, setOEnabled] = useState('true')
  const [oLimit, setOLimit] = useState('')
  const [oPlan, setOPlan] = useState('solo')
  const [oReason, setOReason] = useState('')
  const [oExpires, setOExpires] = useState('')
  const addOverride = useMutation({
    mutationFn: () =>
      api.post(`/api/admin/workspaces/${orgId}/overrides`, {
        kind: oKind,
        ...(oKind === 'feature' ? { key: oKey, enabled: oEnabled === 'true' } : {}),
        ...(oKind === 'limit' ? { key: oKey, limitValue: oLimit === '' ? null : Number(oLimit) } : {}),
        ...(oKind === 'plan' ? { plan: oPlan } : {}),
        reason: oReason.trim(),
        expiresAt: oExpires ? new Date(`${oExpires}T23:59:59`).toISOString() : null
      }),
    onSuccess: () => {
      setOReason('')
      setOExpires('')
      void refresh()
    }
  })
  const endOverride = useMutation({ mutationFn: (id: string) => api.del(`/api/admin/workspaces/${orgId}/overrides/${id}`), onSuccess: refresh })

  // Support access
  const [supportFor, setSupportFor] = useState<Detail['members'][number] | null>(null)
  const [reason, setReason] = useState('')
  const startSupport = useMutation({
    mutationFn: () => api.post<{ orgSlug: string }>(`/api/admin/workspaces/${orgId}/support`, { userId: supportFor!.userId, reason: reason.trim() }),
    onSuccess: (r) => {
      qc.clear()
      window.location.assign(`/${r.orgSlug}`)
    }
  })

  if (q.isLoading) return <CenterLoader />
  if (!q.data) return <NotFound what="workspace" />
  const d = q.data
  const ov = overview.data
  const live = d.overrides.filter((o) => !o.revokedAt && (!o.expiresAt || new Date(o.expiresAt).getTime() > Date.now()))
  const past = d.overrides.filter((o) => !live.includes(o))

  const submitOverride = (e: FormEvent): void => {
    e.preventDefault()
    addOverride.mutate()
  }

  return (
    <div className="page wide">
      <PageHead
        title={d.org.name}
        sub={
          <>
            /{d.org.slug} · {d.org.timeZone.replace(/_/g, ' ')} · created {formatDate(d.org.createdAt)} · last active {relativeDays(d.org.lastActiveAt)}
          </>
        }
        actions={
          <>
            <Badge tone="brand">{planLabel(d.entitlements.plan)}</Badge>
            {d.entitlements.plan !== d.entitlements.paidPlan ? <Badge tone="warning">pays for {planLabel(d.entitlements.paidPlan)}</Badge> : null}
            <Badge>{d.subscription?.status ?? 'no subscription'}</Badge>
            {d.org.isInternal ? <Badge>Internal</Badge> : null}
            <Link className="btn" to="/admin/audit" search={{ orgId: d.org.id }}>
              Audit log
            </Link>
            {d.members.some((m) => m.userId === overview.data?.me.id) ? (
              <a className="btn btn-primary" href={`/${d.org.slug}`} data-testid="open-own-workspace">
                Open workspace →
              </a>
            ) : null}
          </>
        }
      />
      <div className="tabs" role="tablist" aria-label="Client page">
        <button type="button" role="tab" className="tab" aria-selected={tab === 'overview'} onClick={() => setTab('overview')}>
          Overview
        </button>
        <button type="button" role="tab" className="tab" aria-selected={tab === 'account'} onClick={() => setTab('account')}>
          Account
        </button>
      </div>
      {tab === 'overview' ? <ClientOverview orgId={orgId} /> : null}
      <div className="detail-grid" hidden={tab !== 'account'}>
        <div className="stack">
          <Card
            title="Members"
            flush
            actions={<span className="muted small">{d.usage.usersLimit === null ? `${d.usage.users} places used` : `${d.usage.users} of ${d.usage.usersLimit} places used`}</span>}
          >
            {!d.org.allowSupportAccess ? (
              <div className="card-body">
                <Notice tone="warning">The owner has turned support access off. Nobody here can be opened.</Notice>
              </div>
            ) : null}
            {!d.members.length ? (
              <Empty title="Nobody has joined yet">The owner invitation is below.</Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Two-step</th>
                    <th>Last seen</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {d.members.map((m) => (
                    <tr key={m.memberId}>
                      <td>
                        {m.name}
                        <div className="muted small">{m.email}</div>
                      </td>
                      <td>{m.roleLabel}</td>
                      <td>{m.twoFactorEnabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}</td>
                      <td className="muted nowrap">{relativeDays(m.lastSeenAt)}</td>
                      <td style={{ textAlign: 'right' }}>
                        {m.userId === overview.data?.me.id ? (
                          <a className="btn btn-sm" href={`/${d.org.slug}`}>
                            Open (you)
                          </a>
                        ) : (
                          <Button size="sm" variant="support" disabled={!d.org.allowSupportAccess} onClick={() => { setSupportFor(m); setReason('') }}>
                            Open as {m.name.split(' ')[0]}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          {d.invitations.length ? (
            <Card title="Open invitations" flush>
              <table className="table">
                <tbody>
                  {d.invitations.map((i) => (
                    <tr key={i.id}>
                      <td>{i.email}</td>
                      <td>{i.role}</td>
                      <td className="muted">expires {formatDate(i.expiresAt)}</td>
                      <td style={{ textAlign: 'right' }}>
                        <CopyButton text={i.url} label="Copy link" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}

          <Card title="Overrides" flush>
            <div className="card-body">
              <form className="override-form" onSubmit={submitOverride}>
                <Field label="Kind" htmlFor="o-kind">
                  <Select id="o-kind" value={oKind} onChange={(e) => { setOKind(e.target.value as typeof oKind); setOKey('') }}>
                    <option value="feature">Feature on/off</option>
                    <option value="limit">Limit</option>
                    <option value="plan">Whole plan</option>
                  </Select>
                </Field>
                {oKind === 'feature' ? (
                  <>
                    <Field label="Feature" htmlFor="o-feature">
                      <Select id="o-feature" required value={oKey} onChange={(e) => setOKey(e.target.value)}>
                        <option value="">Choose…</option>
                        {(ov?.features ?? []).map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.label} ({f.key})
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Set to" htmlFor="o-on">
                      <Select id="o-on" value={oEnabled} onChange={(e) => setOEnabled(e.target.value)}>
                        <option value="true">On</option>
                        <option value="false">Off</option>
                      </Select>
                    </Field>
                  </>
                ) : null}
                {oKind === 'limit' ? (
                  <>
                    <Field label="Limit" htmlFor="o-limit-key">
                      <Select id="o-limit-key" required value={oKey} onChange={(e) => setOKey(e.target.value)}>
                        <option value="">Choose…</option>
                        {(ov?.limits ?? []).map((l) => (
                          <option key={l.key} value={l.key}>
                            {l.label}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Value (empty = unlimited)" htmlFor="o-limit">
                      <Input id="o-limit" type="number" min={0} value={oLimit} onChange={(e) => setOLimit(e.target.value)} />
                    </Field>
                  </>
                ) : null}
                {oKind === 'plan' ? (
                  <Field label="Treat as plan" htmlFor="o-plan">
                    <Select id="o-plan" value={oPlan} onChange={(e) => setOPlan(e.target.value)}>
                      {(ov?.plans ?? []).map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : null}
                <Field label="Ends (optional)" htmlFor="o-exp">
                  <Input id="o-exp" type="date" value={oExpires} onChange={(e) => setOExpires(e.target.value)} />
                </Field>
                <Field label="Reason for the override" htmlFor="o-reason">
                  <Input id="o-reason" required minLength={5} value={oReason} onChange={(e) => setOReason(e.target.value)} placeholder="e.g. design partner, 60 days" />
                </Field>
                <Button type="submit" variant="primary" loading={addOverride.isPending}>
                  Add override
                </Button>
              </form>
              {addOverride.isError ? <Notice tone="error">{errorMessage(addOverride.error)}</Notice> : null}
            </div>
            {d.overrides.length ? (
              <table className="table">
                <thead>
                  <tr>
                    <th>What</th>
                    <th>Reason</th>
                    <th>Ends</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {[...live, ...past].map((o) => (
                    <tr key={o.id} className={live.includes(o) ? '' : 'dim'}>
                      <td>{describeOverride(o)}</td>
                      <td>{o.reason}</td>
                      <td className="nowrap muted">{o.revokedAt ? `ended ${formatDate(o.revokedAt)}` : o.expiresAt ? formatDate(o.expiresAt) : 'no end'}</td>
                      <td style={{ textAlign: 'right' }}>
                        {live.includes(o) ? (
                          <Button size="sm" variant="ghost" onClick={() => endOverride.mutate(o.id)}>
                            End
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </Card>

          <Card title="Support visits" flush>
            {!d.supportSessions.length ? (
              <Empty title="No visits yet" />
            ) : (
              <table className="table">
                <tbody>
                  {d.supportSessions.map((s) => (
                    <tr key={s.id}>
                      <td className="nowrap">{formatInstant(s.startedAt)}</td>
                      <td>{s.adminName}</td>
                      <td>{s.reason}</td>
                      <td className="muted nowrap">{s.endedAt ? `ended (${s.endReason ?? 'ended'})` : new Date(s.expiresAt) > new Date() ? <Badge tone="support">open</Badge> : 'expired'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>

        <div className="stack">
          <Card title="Plan and billing state">
            <div className="stack">
              <Field label="Plan" htmlFor="s-plan">
                <Select id="s-plan" value={plan} onChange={(e) => setPlan(e.target.value)}>
                  {(ov?.plans ?? []).map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Status" htmlFor="s-status">
                <Select id="s-status" value={status} onChange={(e) => setStatus(e.target.value)}>
                  {(ov?.statuses ?? []).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </Field>
              <Checkbox checked={website} onChange={(e) => setWebsite(e.target.checked)} label="Website add-on" />
              <Checkbox checked={pricing} onChange={(e) => setPricing(e.target.checked)} label="Pricing add-on" />
              <Field label="Extra users" htmlFor="s-extra">
                <Input id="s-extra" type="number" min={0} value={extraUsers} onChange={(e) => setExtraUsers(e.target.value)} style={{ maxWidth: 120 }} />
              </Field>
              {saveSub.isError ? <Notice tone="error">{errorMessage(saveSub.error)}</Notice> : null}
              <div>
                <Button variant="primary" loading={saveSub.isPending} onClick={() => saveSub.mutate()}>
                  Save
                </Button>
              </div>
              <p className="muted small">Stripe takes this over in a later phase; changes here are recorded in the audit log.</p>
            </div>
          </Card>
          <Card title="What they can use">
            <dl className="kv">
              <dt>Modules</dt>
              <dd>{d.entitlements.modules.join(', ') || '—'}</dd>
              {Object.entries(d.entitlements.limits).map(([k, l]) => (
                <Fragment2 key={k} label={k} value={`${l.value === null ? 'unlimited' : l.value} (${l.source})`} />
              ))}
              <dt>Errors, 7 days</dt>
              <dd>{d.recentErrors}</dd>
              <dt>Connections</dt>
              <dd className="muted">none yet (QuickBooks and Whatnot arrive later)</dd>
            </dl>
          </Card>
          <Card title="Admin notes">
            <div className="stack tight">
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={5} placeholder="Only Card Front Office staff see this." />
              <div>
                <Button size="sm" loading={saveNotes.isPending} onClick={() => saveNotes.mutate()}>
                  Save notes
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {supportFor ? (
        <Modal
          title={`Open ${d.org.name} as ${supportFor.name}`}
          onClose={() => setSupportFor(null)}
          footer={
            <>
              <Button onClick={() => setSupportFor(null)}>Cancel</Button>
              <Button variant="support" loading={startSupport.isPending} disabled={reason.trim().length < 10} onClick={() => startSupport.mutate()}>
                Start support access
              </Button>
            </>
          }
        >
          <div className="stack">
            <p>
              You will see the workspace exactly as {supportFor.name} ({supportFor.roleLabel}) does, for up to one hour. Everything you do is recorded under your name, and the owner sees this visit in their settings.
            </p>
            {startSupport.isError ? <Notice tone="error">{errorMessage(startSupport.error)}</Notice> : null}
            <Field label="Reason" htmlFor="support-reason" hint="At least 10 characters. The customer can read it.">
              <Textarea id="support-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
            </Field>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}

function Fragment2({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  )
}

function describeOverride(o: Override): string {
  if (o.kind === 'plan') return `Plan → ${planLabel(o.plan)}`
  if (o.kind === 'feature') return `${o.key} ${o.enabled ? 'on' : 'off'}`
  return `${o.key} = ${o.limitValue === null ? 'unlimited' : o.limitValue}`
}
