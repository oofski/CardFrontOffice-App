import { Fragment, useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { peopleDayLabel, peopleRangePresets } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Empty, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatInstant, formatTime } from '../../lib/format'
import { useEntitlements, usePermission } from '../../lib/session'
import { SubLink } from '../kit'
import { Flash, hoursText, RangePicker, startRange, Tile, useFlash, type Range } from './bits'
import { roleLabel, usePeopleApi, useStaff, type PeopleMe, type TeamHours, type TimeEntry, type Timesheet } from './data'

/**
 * TIMESHEETS, for the people who run the team: everybody's hours for a
 * range, one person's punches day by day, a missed entry added, a wrong one
 * fixed or removed, and the spreadsheets payroll imports.
 */
export function Timesheets({ me, staffId }: { me: PeopleMe; staffId: string | null }) {
  const presets = useMemo(() => peopleRangePresets(me.payroll, me.today), [me.payroll, me.today])
  const [range, setRange] = useState<Range>(() => startRange(presets, 'this-payroll'))
  return staffId ? (
    <PersonTimesheet me={me} staffId={staffId} range={range} setRange={setRange} />
  ) : (
    <TeamTimesheets me={me} range={range} setRange={setRange} />
  )
}

interface RangeProps {
  me: PeopleMe
  range: Range
  setRange: (r: Range) => void
}

function q(range: Range): string {
  return `from=${range.from}&to=${range.to}`
}

function TeamTimesheets({ me, range, setRange }: RangeProps) {
  const { url, key, refresh } = usePeopleApi()
  const plan = useEntitlements()
  const canExport = usePermission('payroll.export') && plan.can('people.payrollExport')
  const presets = useMemo(() => peopleRangePresets(me.payroll, me.today), [me.payroll, me.today])
  const team = useQuery({ queryKey: key('hours', 'team', range.from, range.to), queryFn: () => api.get<TeamHours>(url(`/hours/team?${q(range)}`)) })
  const [adding, setAdding] = useState(false)
  const [flash, showFlash] = useFlash()
  const close = useCallback(() => setAdding(false), [])
  const tooLongForExport = Date.parse(`${range.to}T12:00:00Z`) - Date.parse(`${range.from}T12:00:00Z`) > 61 * 86_400_000

  return (
    <div className="stack">
      <div className="grid-3 pp-tiles">
        <Tile label={`Hours logged · ${range.label}`} value={hoursText(team.data?.totalMinutes ?? 0)} />
        <Tile label="Employees with hours" value={team.data?.withHours ?? 0} />
        <Tile label="Time entries" value={team.data?.entryCount ?? 0} />
      </div>
      <Flash text={flash} />
      <Card
        flush
        title="Timesheets"
        actions={
          <span className="row wrap pp-actions">
            <RangePicker presets={presets} value={range} onChange={setRange} />
            {canExport ? (
              tooLongForExport ? (
                <span className="muted small">Export up to two months at a time.</span>
              ) : (
                <a className="btn btn-secondary btn-sm" href={url(`/hours/payroll.csv?${q(range)}`)} download data-testid="export-gusto">
                  Export team to Gusto
                </a>
              )
            ) : null}
            <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
              Add time entry
            </Button>
          </span>
        }
      >
        {team.isLoading ? (
          <CenterLoader />
        ) : team.isError || !team.data ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(team.error)}</Notice>
          </div>
        ) : team.data.people.length === 0 ? (
          <Empty title="No employees to show" />
        ) : (
          <div className="table-scroll">
            <table className="table pp-cards">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Company ID</th>
                  <th className="num">Total hours</th>
                  <th className="num">Overtime</th>
                  <th className="num">Entries</th>
                  <th>Last entry</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {team.data.people.map((p) => (
                  <tr key={p.staff.id} data-testid="timesheet-row">
                    <td className="pp-card-head">
                      <SubLink to={`timesheets/${p.staff.id}`} className="pp-name">
                        {p.staff.name}
                      </SubLink>
                      <span className="muted small"> {p.staff.title || roleLabel(p.staff.role)}</span>
                      {p.openCount > 0 ? (
                        <>
                          {' '}
                          <Badge tone="brand">On the clock</Badge>
                        </>
                      ) : null}
                      {!p.staff.current ? (
                        <>
                          {' '}
                          <Badge>Left</Badge>
                        </>
                      ) : null}
                    </td>
                    <td className="mono" data-label="Company ID">
                      {p.staff.employeeCode || '—'}
                    </td>
                    <td className="num" data-label="Total hours">
                      <b>{hoursText(p.totalMinutes)}</b>
                    </td>
                    <td className="num" data-label="Overtime">
                      {p.overtimeMinutes > 0 ? hoursText(p.overtimeMinutes) : '—'}
                    </td>
                    <td className="num muted" data-label="Entries">
                      {p.entryCount}
                    </td>
                    <td className="muted" data-label="Last entry">
                      {formatInstant(p.lastEntryAt, me.timeZone, { withYear: false })}
                    </td>
                    <td className="pp-cell-action">
                      <SubLink to={`timesheets/${p.staff.id}`} className="btn btn-ghost btn-sm">
                        Timesheet ›
                      </SubLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {adding ? (
        <EntryModal
          me={me}
          entry={null}
          onClose={close}
          onSaved={() => {
            setAdding(false)
            showFlash('Time entry added.')
            void refresh()
          }}
        />
      ) : null}
    </div>
  )
}

function PersonTimesheet({ me, staffId, range, setRange }: RangeProps & { staffId: string }) {
  const { url, key, refresh } = usePeopleApi()
  const plan = useEntitlements()
  const canExport = usePermission('payroll.export') && plan.can('people.payrollExport')
  const presets = useMemo(() => peopleRangePresets(me.payroll, me.today), [me.payroll, me.today])
  const sheet = useQuery({ queryKey: key('hours', 'staff', staffId, range.from, range.to), queryFn: () => api.get<Timesheet>(url(`/hours/staff/${staffId}?${q(range)}`)) })
  const [editing, setEditing] = useState<TimeEntry | 'new' | null>(null)
  const [flash, showFlash] = useFlash()
  const close = useCallback(() => setEditing(null), [])
  const remove = useMutation({
    mutationFn: (id: string) => api.del(url(`/hours/entries/${id}`)),
    onSuccess: () => {
      showFlash('Entry removed.')
      void refresh()
    }
  })
  const groups = useMemo(() => {
    const out: Array<{ day: string; minutes: number; list: TimeEntry[] }> = []
    for (const e of sheet.data?.entries ?? []) {
      const last = out[out.length - 1]
      if (last && last.day === e.workDay) {
        last.list.push(e)
        last.minutes += e.minutes
      } else out.push({ day: e.workDay, minutes: e.minutes, list: [e] })
    }
    return out
  }, [sheet.data])

  if (sheet.isLoading) return <CenterLoader />
  if (sheet.isError || !sheet.data) {
    return (
      <div className="stack">
        <SubLink to="timesheets" className="btn btn-ghost btn-sm pp-back">
          ‹ Back
        </SubLink>
        <Notice tone="error">{errorMessage(sheet.error)}</Notice>
      </div>
    )
  }
  const s = sheet.data
  const tooLongForExport = Date.parse(`${range.to}T12:00:00Z`) - Date.parse(`${range.from}T12:00:00Z`) > 61 * 86_400_000

  return (
    <div className="stack">
      <div className="row wrap">
        <SubLink to="timesheets" className="btn btn-ghost btn-sm pp-back">
          ‹ Back
        </SubLink>
        <div>
          <div className="pp-name">{s.staff.name}</div>
          <div className="muted small">
            {s.staff.employeeCode || 'No company ID'} · {s.staff.title || roleLabel(s.staff.role)}
          </div>
        </div>
      </div>
      <Card>
        <div className="row wrap between pp-actions">
          <RangePicker presets={presets} value={range} onChange={setRange} />
          <span className="row wrap">
            <a className="btn btn-secondary btn-sm" href={url(`/hours/staff/${staffId}/timesheet.csv?${q(range)}`)} download>
              Timesheet CSV
            </a>
            {canExport && !tooLongForExport ? (
              <a className="btn btn-secondary btn-sm" href={url(`/hours/payroll.csv?${q(range)}&staffId=${staffId}`)} download>
                Export to Gusto
              </a>
            ) : null}
            <Button size="sm" variant="primary" onClick={() => setEditing('new')}>
              Add time entry
            </Button>
          </span>
        </div>
        <div className="grid-3 pp-tiles pp-gap-top">
          <Tile label="Regular hours" value={hoursText(s.totals.regularMinutes)} />
          <Tile label="Overtime (>40/wk)" value={hoursText(s.totals.overtimeMinutes)} />
          <Tile label="Total hours" value={hoursText(s.totals.totalMinutes)} />
        </div>
      </Card>
      <Flash text={flash} />
      {remove.isError ? <Notice tone="error">{errorMessage(remove.error)}</Notice> : null}
      <Card flush>
        {s.entries.length === 0 ? (
          <Empty title="No hours in this period">
            <p>Pick a different range, or entries appear here as {s.staff.name} clocks in and out.</p>
          </Empty>
        ) : (
          <div className="table-scroll">
            <table className="table pp-cards">
              <thead>
                <tr>
                  <th>Clock in</th>
                  <th>Clock out</th>
                  <th className="num">Hours</th>
                  <th>How</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <Fragment key={g.day}>
                    <tr className="group-row pp-group">
                      <td colSpan={4}>{peopleDayLabel(g.day)}</td>
                      <td className="num">{hoursText(g.minutes)}</td>
                    </tr>
                    {g.list.map((e) => (
                      <tr key={e.id} data-testid="entry-row">
                        <td className="mono" data-label="Clock in">
                          {formatTime(e.clockIn, me.timeZone)}
                        </td>
                        <td className="mono" data-label="Clock out">
                          {e.clockOut ? formatTime(e.clockOut, me.timeZone) : <Badge tone="brand">In progress</Badge>}
                        </td>
                        <td className="num" data-label="Hours">
                          <b>{e.clockOut ? hoursText(e.minutes) : '—'}</b>
                        </td>
                        <td className="muted" data-label="How">
                          {e.source === 'manual' ? 'Added by hand' : 'Clock'}
                          {e.note ? ` · ${e.note}` : ''}
                        </td>
                        <td className="pp-cell-action">
                          <span className="row" style={{ justifyContent: 'flex-end' }}>
                            <Button size="sm" variant="ghost" onClick={() => setEditing(e)}>
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="pp-danger-text"
                              loading={remove.isPending && remove.variables === e.id}
                              onClick={() => {
                                if (window.confirm('Remove this time entry?')) remove.mutate(e.id)
                              }}
                            >
                              Remove
                            </Button>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing ? (
        <EntryModal
          me={me}
          entry={editing === 'new' ? null : editing}
          staffId={staffId}
          onClose={close}
          onSaved={() => {
            showFlash(editing === 'new' ? 'Time entry added.' : 'Entry saved.')
            setEditing(null)
            void refresh()
          }}
        />
      ) : null}
    </div>
  )
}

/** An instant as the 'YYYY-MM-DDTHH:MM' a datetime box shows, in the workspace's zone. */
function localInput(iso: string | number, zone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

function EntryModal({ me, entry, staffId, onClose, onSaved }: { me: PeopleMe; entry: TimeEntry | null; staffId?: string; onClose: () => void; onSaved: () => void }) {
  const { url } = usePeopleApi()
  const staff = useStaff()
  const now = Date.now()
  const [who, setWho] = useState(staffId ?? '')
  const [clockIn, setClockIn] = useState(() => localInput(entry ? entry.clockIn : now - 3_600_000, me.timeZone))
  const [clockOut, setClockOut] = useState(() => (entry ? (entry.clockOut ? localInput(entry.clockOut, me.timeZone) : '') : localInput(now, me.timeZone)))
  const [note, setNote] = useState(entry?.note ?? '')
  const current = (staff.data ?? []).filter((s) => s.current)
  const chosen = who || current[0]?.id || ''
  const save = useMutation({
    mutationFn: () =>
      entry
        ? api.patch(url(`/hours/entries/${entry.id}`), { clockIn, clockOut: clockOut || null, note })
        : api.post(url('/hours/entries'), { staffId: chosen, clockIn, clockOut: clockOut || null, note }),
    onSuccess: onSaved
  })
  return (
    <Modal
      title={entry ? 'Change time entry' : 'Add time entry'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!chosen && !entry} onClick={() => save.mutate()}>
            {entry ? 'Save entry' : 'Add entry'}
          </Button>
        </>
      }
    >
      <div className="stack">
        {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
        {entry ? null : (
          <Field label="Employee" htmlFor="pp-entry-who">
            <Select id="pp-entry-who" value={chosen} disabled={!!staffId} onChange={(e) => setWho(e.target.value)}>
              {current.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.employeeCode ? ` · ${s.employeeCode}` : ''}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="pp-pair">
          <Field label="Clock in" htmlFor="pp-entry-in">
            <Input id="pp-entry-in" type="datetime-local" value={clockIn} onChange={(e) => setClockIn(e.target.value)} />
          </Field>
          <Field label="Clock out" htmlFor="pp-entry-out" hint="Leave empty if they are still on the clock.">
            <Input id="pp-entry-out" type="datetime-local" value={clockOut} onChange={(e) => setClockOut(e.target.value)} />
          </Field>
        </div>
        <Field label="Note (optional)" htmlFor="pp-entry-note">
          <Input id="pp-entry-note" value={note} maxLength={200} placeholder="e.g. Forgot to clock out" onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="muted small">Times are in the workspace’s time zone ({me.timeZone}).</p>
      </div>
    </Modal>
  )
}
