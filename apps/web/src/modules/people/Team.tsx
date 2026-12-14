import { useCallback, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { peoplePayrollExplainer, peopleValidatePayrollSchedule } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Checkbox, Empty, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatDay } from '../../lib/format'
import { useEntitlements, usePermission } from '../../lib/session'
import type { Member } from '../../lib/types'
import { Flash, useFlash } from './bits'
import { roleLabel, usePeopleApi, useStaff, type PeopleMe, type Staff } from './data'

/**
 * THE TEAM: everybody on it. The people who run the team also see and edit
 * employment details (payroll id, start and leaving days) and can put a
 * workspace member on the team before they have opened People themselves.
 * Whoever exports payroll sets the pay schedule here.
 */
export function Team({ me }: { me: PeopleMe }) {
  const staff = useStaff()
  const { refresh } = usePeopleApi()
  const plan = useEntitlements()
  const canSchedule = usePermission('payroll.export') && plan.can('people.payrollExport')
  const lead = me.teamLead
  const [editing, setEditing] = useState<Staff | null>(null)
  const [adding, setAdding] = useState(false)
  const [flash, showFlash] = useFlash()
  const close = useCallback(() => {
    setEditing(null)
    setAdding(false)
  }, [])

  if (staff.isLoading) return <CenterLoader />
  if (staff.isError || !staff.data) return <Notice tone="error">{errorMessage(staff.error)}</Notice>
  const list = [...staff.data.filter((s) => s.current), ...staff.data.filter((s) => !s.current)]

  return (
    <div className="stack">
      <Flash text={flash} />
      <Card
        flush
        title="Team"
        actions={
          lead && plan.can('people.schedule') ? (
            <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
              Add to the team
            </Button>
          ) : null
        }
      >
        {list.length === 0 ? (
          <Empty title="Nobody on the team yet." />
        ) : (
          <div className="table-scroll">
            <table className="table pp-cards">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Job title</th>
                  {lead ? <th>Company ID</th> : null}
                  {lead ? <th>Started</th> : null}
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id} className={s.current ? undefined : 'dim'} data-testid="team-row">
                    <td className="pp-card-head">
                      <b>{s.name}</b>
                      {s.id === me.me.id ? <span className="muted small"> (you)</span> : null}
                      {lead && s.email ? <div className="muted small">{s.email}</div> : null}
                    </td>
                    <td data-label="Role">{roleLabel(s.role)}</td>
                    <td data-label="Job title">{s.title || '—'}</td>
                    {lead ? (
                      <td className="mono" data-label="Company ID">
                        {s.employeeCode || '—'}
                      </td>
                    ) : null}
                    {lead ? <td data-label="Started">{s.startDate ? formatDay(s.startDate) : '—'}</td> : null}
                    <td className="pp-cell-action">
                      <span className="row" style={{ justifyContent: 'flex-end' }}>
                        {!s.current ? <Badge>{s.leftOn ? `Left ${formatDay(s.leftOn)}` : s.isMember ? 'Not active' : 'Not a member now'}</Badge> : null}
                        {lead && plan.can('people.schedule') ? (
                          <Button size="sm" variant="ghost" onClick={() => setEditing(s)}>
                            Edit
                          </Button>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {canSchedule ? (
        <PayrollSchedule
          me={me}
          onSaved={() => {
            showFlash('Pay schedule saved.')
            void refresh()
          }}
        />
      ) : (
        <Card title="Pay periods">
          <p className="muted">{me.payroll.explainer}</p>
        </Card>
      )}
      {editing ? (
        <EditStaff
          person={editing}
          onClose={close}
          onSaved={() => {
            setEditing(null)
            showFlash('Saved.')
            void refresh()
          }}
        />
      ) : null}
      {adding ? (
        <AddMember
          onClose={close}
          onSaved={(name) => {
            setAdding(false)
            showFlash(`${name} is on the team.`)
            void refresh()
          }}
        />
      ) : null}
    </div>
  )
}

function EditStaff({ person, onClose, onSaved }: { person: Staff; onClose: () => void; onSaved: () => void }) {
  const { url } = usePeopleApi()
  const [name, setName] = useState(person.name)
  const [title, setTitle] = useState(person.title)
  const [code, setCode] = useState(person.employeeCode ?? '')
  const [startDate, setStartDate] = useState(person.startDate ?? '')
  const [leftOn, setLeftOn] = useState(person.leftOn ?? '')
  const [active, setActive] = useState(person.active)
  const save = useMutation({
    mutationFn: () => api.patch(url(`/staff/${person.id}`), { name, title, employeeCode: code, startDate: startDate || null, leftOn: leftOn || null, active }),
    onSuccess: onSaved
  })
  return (
    <Modal
      title={`Edit ${person.name}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!name.trim()} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
        <Field label="Name as shown" htmlFor="pp-st-name">
          <Input id="pp-st-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Job title" htmlFor="pp-st-title">
          <Input id="pp-st-title" value={title} maxLength={80} placeholder="e.g. Packer" onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Company ID" htmlFor="pp-st-code" hint="The id your payroll provider knows them by. It goes in the payroll export.">
          <Input id="pp-st-code" value={code} maxLength={40} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <div className="pp-pair">
          <Field label="Started" htmlFor="pp-st-start">
            <Input id="pp-st-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Left on" htmlFor="pp-st-left">
            <Input id="pp-st-left" type="date" value={leftOn} onChange={(e) => setLeftOn(e.target.value)} />
          </Field>
        </div>
        <Checkbox label="On the team" hint="Off takes them off the rota, sign-off and new conversations. Their hours and pay history stay." checked={active} onChange={(e) => setActive(e.target.checked)} />
      </div>
    </Modal>
  )
}

function AddMember({ onClose, onSaved }: { onClose: () => void; onSaved: (name: string) => void }) {
  const { url, key, ws } = usePeopleApi()
  const canSee = usePermission('members.view')
  const staff = useStaff()
  const members = useQuery({
    queryKey: [...key('members')],
    queryFn: () => api.get<{ members: Member[] }>(orgApi(ws.org.slug, '/members')),
    enabled: canSee
  })
  const onTeam = new Set((staff.data ?? []).filter((s) => s.current).map((s) => s.userId))
  const choices = (members.data?.members ?? []).filter((m) => !onTeam.has(m.userId))
  const [userId, setUserId] = useState('')
  const pick = choices.find((m) => m.userId === userId) ?? choices[0] ?? null
  const add = useMutation({
    mutationFn: () => api.post(url('/staff'), { userId: pick!.userId, name: pick!.name, email: pick!.email, role: pick!.role }),
    onSuccess: () => onSaved(pick!.name)
  })
  return (
    <Modal
      title="Add to the team"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={add.isPending} disabled={!pick} onClick={() => add.mutate()}>
            Add
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="muted small">Everybody in the workspace joins the team the first time they open People. Add somebody here to put them on the rota before then. To bring in somebody new, invite them in Settings → Members first.</p>
        {!canSee ? <Notice tone="warning">Seeing who is in the workspace needs the “See who is in the workspace” permission.</Notice> : null}
        {members.isError ? <Notice tone="error">{errorMessage(members.error)}</Notice> : null}
        {add.isError ? <Notice tone="error">{errorMessage(add.error)}</Notice> : null}
        {members.isLoading && canSee ? <CenterLoader /> : null}
        {canSee && !members.isLoading && choices.length === 0 ? <p className="muted">Everybody in the workspace is on the team already.</p> : null}
        {choices.length > 0 ? (
          <Field label="Member" htmlFor="pp-add-member">
            <Select id="pp-add-member" value={pick?.userId ?? ''} onChange={(e) => setUserId(e.target.value)}>
              {choices.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name} · {m.roleLabel}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </div>
    </Modal>
  )
}

function PayrollSchedule({ me, onSaved }: { me: PeopleMe; onSaved: () => void }) {
  const { url } = usePeopleApi()
  const [anchor, setAnchor] = useState(me.payroll.anchor)
  const [everyDays, setEveryDays] = useState(me.payroll.everyDays)
  const [runLagDays, setRunLag] = useState(String(me.payroll.runLagDays))
  const [payLagDays, setPayLag] = useState(String(me.payroll.payLagDays))
  const draft = { anchor, everyDays, runLagDays: Number(runLagDays), payLagDays: Number(payLagDays) }
  const problem = peopleValidatePayrollSchedule(draft)
  const dirty = anchor !== me.payroll.anchor || everyDays !== me.payroll.everyDays || draft.runLagDays !== me.payroll.runLagDays || draft.payLagDays !== me.payroll.payLagDays
  const save = useMutation({ mutationFn: () => api.put(url('/payroll/schedule'), draft), onSuccess: onSaved })
  return (
    <Card title="Pay schedule">
      <div className="stack">
        {!me.payroll.saved ? <Notice tone="warning">This is the starting schedule. Set it to match how you actually run payroll.</Notice> : null}
        {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
        <div className="pp-four">
          <Field label="A period starts on" htmlFor="pp-ps-anchor" hint="Any first day of a period; the rest follow from it.">
            <Input id="pp-ps-anchor" type="date" value={anchor} onChange={(e) => setAnchor(e.target.value)} />
          </Field>
          <Field label="Each period is" htmlFor="pp-ps-every">
            <Select id="pp-ps-every" value={everyDays} onChange={(e) => setEveryDays(Number(e.target.value))}>
              <option value={7}>One week</option>
              <option value={14}>Two weeks</option>
            </Select>
          </Field>
          <Field label="Payroll is run" htmlFor="pp-ps-run" hint="Days after a period ends.">
            <Input id="pp-ps-run" type="number" min={0} max={30} value={runLagDays} onChange={(e) => setRunLag(e.target.value)} />
          </Field>
          <Field label="Money lands" htmlFor="pp-ps-pay" hint="Days after a period ends.">
            <Input id="pp-ps-pay" type="number" min={0} max={30} value={payLagDays} onChange={(e) => setPayLag(e.target.value)} />
          </Field>
        </div>
        <p className="muted small">{problem ?? peoplePayrollExplainer(draft)}</p>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="primary" loading={save.isPending} disabled={!!problem || !dirty} onClick={() => save.mutate()}>
            Save schedule
          </Button>
        </div>
      </div>
    </Card>
  )
}
