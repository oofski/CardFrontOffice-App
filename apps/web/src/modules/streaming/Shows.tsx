import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { streamFormatDuration } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Checkbox, Empty, Field, Input, Modal, Notice, Textarea } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { useWorkspace } from '../../lib/session'
import { formatDay, formatTime } from '../../lib/format'
import { SubLink } from '../kit'
import { money, useOverview, useRefreshStreaming, useStreamAccess, useStreamApi, type Planned, type Show } from './api'

/** The shows list: what is planned next, then every show of the last two months, newest first. */
export function ShowsTab() {
  const url = useStreamApi()
  const access = useStreamAccess()
  const overview = useOverview()
  const shows = useQuery({ queryKey: ['streaming', 'shows'], queryFn: () => api.get<{ shows: Show[]; planned: Planned[] }>(url('/shows')) })
  const [logging, setLogging] = useState(false)
  const [planning, setPlanning] = useState(false)
  const tz = overview.data?.timeZone

  if (shows.isLoading || !overview.data) return <CenterLoader />
  if (shows.error) return <Notice tone="error">{errorMessage(shows.error)}</Notice>
  const list = shows.data?.shows ?? []
  const upcoming = overview.data.upcoming
  return (
    <div className="stack">
      {access.manage ? (
        <div className="row st-actions">
          <Button onClick={() => setLogging(true)} data-testid="log-show">
            Log a show
          </Button>
          <Button variant="ghost" onClick={() => setPlanning(true)}>
            Plan a show
          </Button>
        </div>
      ) : null}
      {upcoming.length ? (
        <Card title="Coming up">
          <ul className="st-planned">
            {upcoming.map((p) => (
              <PlannedRow key={p.id} plan={p} tz={tz} />
            ))}
          </ul>
        </Card>
      ) : null}
      <Card title="Shows" flush>
        {list.length === 0 ? (
          <Empty title="No shows in the last two months">Press Go live when a show starts, or log one that already happened. Older shows are on the calendar.</Empty>
        ) : (
          <table className="table st-cards">
            <thead>
              <tr>
                <th>Show</th>
                <th>When</th>
                <th>Length</th>
                <th>Host</th>
                <th className="num">Breaks</th>
                <th className="num">Giveaways</th>
                {access.costs ? <th className="num">Cost broken</th> : null}
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <td data-label="Show" className="st-card-head">
                    <SubLink to={`shows/${s.id}`}>{s.title}</SubLink> {s.status === 'live' ? <Badge tone="danger">LIVE</Badge> : null}
                  </td>
                  <td data-label="When">
                    {formatDay(s.streamDate)} · {formatTime(s.startedAt, tz)}
                  </td>
                  <td data-label="Length">{s.status === 'live' ? 'live' : streamFormatDuration(s.durationMinutes)}</td>
                  <td data-label="Host">{s.hostName ?? '—'}</td>
                  <td data-label="Breaks" className="num">
                    {s.breakLines}
                  </td>
                  <td data-label="Giveaways" className="num">
                    {s.giveawayLines}
                  </td>
                  {access.costs ? (
                    <td data-label="Cost broken" className="num">
                      {money(s.costCents)}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {logging ? <ShowFormModal onClose={() => setLogging(false)} today={overview.data.today} canCrew={access.crew} /> : null}
      {planning ? <PlanModal onClose={() => setPlanning(false)} today={overview.data.today} /> : null}
    </div>
  )
}

function PlannedRow({ plan, tz }: { plan: Planned; tz: string | undefined }) {
  const url = useStreamApi()
  const access = useStreamAccess()
  const refresh = useRefreshStreaming()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className="st-planned-row">
      <span className="st-planned-main">
        <strong>{plan.title || 'Show'}</strong>
        <span className="muted small">
          {formatDay(plan.streamDate)} at {plan.startTime}
          {plan.hostName ? ` · ${plan.hostName}` : ''} · {formatTime(plan.startsAt, tz)}
        </span>
      </span>
      {access.manage ? (
        <span className="row">
          <Button size="sm" variant="primary" loading={busy} onClick={() => act(() => api.post(url('/shows/live'), { scheduleId: plan.id }))}>
            Start
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => api.del(url(`/schedule/${plan.id}`)))}>
            Cancel
          </Button>
        </span>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </li>
  )
}

interface Member {
  userId: string
  name: string
  roleLabel: string
}

/** Who can be on a show's crew (Team plans and up). */
export function CrewPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const url = useStreamApi()
  const members = useQuery({ queryKey: ['streaming', 'crew-candidates'], queryFn: () => api.get<Member[]>(url('/crew-candidates')) })
  if (!members.data) return null
  return (
    <Field label="Crew" hint="The first one ticked is the host.">
      <div className="st-crew">
        {members.data.map((m) => (
          <Checkbox
            key={m.userId}
            label={`${m.name} (${m.roleLabel})`}
            checked={value.includes(m.userId)}
            onChange={(e) => onChange(e.target.checked ? [...value, m.userId] : value.filter((x) => x !== m.userId))}
          />
        ))}
      </div>
    </Field>
  )
}

/** Log a show that already happened, or correct one: a day and two wall-clock times. */
export function ShowFormModal({ onClose, today, canCrew, show, startLocal, endLocal }: { onClose: () => void; today: string; canCrew: boolean; show?: Show; startLocal?: string; endLocal?: string }) {
  const url = useStreamApi()
  const refresh = useRefreshStreaming()
  const [title, setTitle] = useState(show?.title ?? '')
  const [day, setDay] = useState(show?.streamDate ?? today)
  const [start, setStart] = useState(startLocal ?? '19:00')
  const [end, setEnd] = useState(endLocal ?? '22:00')
  const [note, setNote] = useState(show?.note ?? '')
  const [crew, setCrew] = useState<string[]>(show?.crew.map((c) => c.userId) ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const live = show?.status === 'live'
  const fid = useId()
  const ws = useWorkspace()
  const navigate = useNavigate()
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const body: Record<string, unknown> = { title: title.trim(), day, start, note: note.trim() }
      if (!live) body.end = end
      if (canCrew) body.crew = crew
      if (show) await api.patch(url(`/shows/${show.id}`), body)
      const made = show ? null : await api.post<Show>(url('/shows'), body)
      await refresh()
      onClose()
      // A show logged afterwards may be older than the list; open it.
      if (made) void navigate({ to: '/$orgSlug/$module/$', params: { orgSlug: ws.org.slug, module: 'streaming', _splat: `shows/${made.id}` } })
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={show ? 'Edit show' : 'Log a show'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={save} data-testid="save-show">
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Title" hint="Left blank, the show is named after its day." htmlFor={`${fid}t`}>
          <Input id={`${fid}t`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
        </Field>
        <div className="st-times">
          <Field label="Day" htmlFor={`${fid}d`}>
            <Input id={`${fid}d`} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <Field label="Started" htmlFor={`${fid}s`}>
            <Input id={`${fid}s`} type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          {!live ? (
            <Field label="Ended" hint="Before the start means after midnight." htmlFor={`${fid}e`}>
              <Input id={`${fid}e`} type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
          ) : null}
        </div>
        <Field label="Note" htmlFor={`${fid}n`}>
          <Textarea id={`${fid}n`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />
        </Field>
        {canCrew ? <CrewPicker value={crew} onChange={setCrew} /> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </div>
    </Modal>
  )
}

function PlanModal({ onClose, today }: { onClose: () => void; today: string }) {
  const url = useStreamApi()
  const refresh = useRefreshStreaming()
  const [title, setTitle] = useState('')
  const [day, setDay] = useState(today)
  const [start, setStart] = useState('19:00')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fid = useId()
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.post(url('/schedule'), { title: title.trim(), day, start, note: note.trim() })
      await refresh()
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title="Plan a show"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Title" htmlFor={`${fid}t`}>
          <Input id={`${fid}t`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
        </Field>
        <div className="st-times">
          <Field label="Day" htmlFor={`${fid}d`}>
            <Input id={`${fid}d`} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <Field label="Starts at" htmlFor={`${fid}s`}>
            <Input id={`${fid}s`} type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
        </div>
        <Field label="Note" htmlFor={`${fid}n`}>
          <Textarea id={`${fid}n`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} rows={2} />
        </Field>
        {error ? <Notice tone="error">{error}</Notice> : null}
      </div>
    </Modal>
  )
}
