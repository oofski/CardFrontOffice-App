import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  addDays,
  PEOPLE_SHIFT_NOTE_MAX,
  peopleAvailabilityLabel,
  peopleDayCoverLabel,
  peopleDayLabel,
  peopleDayRoster,
  peopleGroupByRole,
  peopleHoursLabel,
  peopleMondayOf,
  peopleShiftMinutes,
  peopleShiftTimeLabel,
  peopleShortDay,
  peopleWeekDays,
  type PeopleEffectiveAvailability
} from '@cfo/domain'
import { Button, Card, CenterLoader, Input, Modal, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { Flash, useFlash } from './bits'
import { roleLabel, usePeopleApi, usePeopleMe, type Shift, type Staff, type TeamSchedule } from './data'

/**
 * THE ROTA, for whoever builds the schedule: a week (or one day) of the
 * team, grouped by role, with each person's shift or their own answer for
 * the day. New and changed shifts are drafts until Publish; a draft is not
 * on anybody else's screen.
 */
export function Rota() {
  const me = usePeopleMe()
  const today = me.data?.today ?? ''
  const { url, key, refresh } = usePeopleApi()
  const [monday, setMonday] = useState(() => peopleMondayOf(today))
  const [view, setView] = useState<'week' | 'day'>('week')
  const [dayShown, setDayShown] = useState(today)
  const [query, setQuery] = useState('')
  const [hiddenRoles, setHiddenRoles] = useState<Set<string>>(() => new Set())
  const [onlyRostered, setOnlyRostered] = useState(false)
  const [editing, setEditing] = useState<{ staffId: string; day: string } | null>(null)
  const [flash, showFlash] = useFlash()
  const days = useMemo(() => peopleWeekDays(monday), [monday])
  const sunday = days[6]!
  const team = useQuery({
    queryKey: key('schedule', 'team', monday),
    queryFn: () => api.get<TeamSchedule>(url(`/schedule/team?from=${monday}&to=${sunday}`)),
    placeholderData: (prev) => prev
  })
  const closeEdit = useCallback(() => setEditing(null), [])
  const cells = useMemo(() => new Map((team.data?.shifts ?? []).map((s) => [`${s.staffId}|${s.day}`, s])), [team.data])
  const said = useMemo(() => new Map((team.data?.answers ?? []).map((a) => [`${a.staffId}|${a.day}`, a])), [team.data])
  const groups = useMemo(() => peopleGroupByRole(team.data?.staff ?? []), [team.data])
  const publish = useMutation({
    mutationFn: () => api.post<{ published: number }>(url('/schedule/publish'), { from: monday, to: sunday }),
    onSuccess: (r) => {
      showFlash(`${r.published} shift${r.published === 1 ? '' : 's'} published. Each person sees their own on My schedule now.`)
      void refresh()
    }
  })
  const copy = useMutation({
    mutationFn: () => api.post<{ made: number }>(url('/schedule/copy-week'), { fromMonday: addDays(monday, -7), toMonday: monday }),
    onSuccess: (r) => {
      showFlash(
        r.made === 0
          ? 'Nothing to copy: last week is empty, or this week already has those shifts.'
          : `Copied ${r.made} shift${r.made === 1 ? '' : 's'}. Nobody has been told yet; press Publish when the week is right.`
      )
      void refresh()
    }
  })

  if (team.isLoading || !team.data) return team.isError ? <Notice tone="error">{errorMessage(team.error)}</Notice> : <CenterLoader />
  const t = team.data
  const pending = t.shifts.filter((s) => s.needsPublishing && s.day >= monday && s.day <= sunday)
  const needle = query.trim().toLowerCase()
  const keep = (p: Staff): boolean =>
    !hiddenRoles.has(p.role) && (!needle || p.name.toLowerCase().includes(needle) || p.title.toLowerCase().includes(needle)) && (!onlyRostered || days.some((d) => cells.has(`${p.id}|${d}`)))
  const shownGroups = groups.map((g) => ({ ...g, people: g.people.filter(keep) })).filter((g) => g.people.length > 0)
  const shown = shownGroups.flatMap((g) => g.people)
  const minutesFor = (staffId: string): number => days.reduce((n, d) => n + (peopleShiftMinutes(cells.get(`${staffId}|${d}`) ?? { startTime: null, endTime: null }) ?? 0), 0)
  const weekMinutes = shown.reduce((n, p) => n + minutesFor(p.id), 0)
  const rosters = days.map((d) => peopleDayRoster(d, shown, t.shifts, t.answers))
  const alerts = t.alerts.filter((a) => a.day === null || (a.day >= monday && a.day <= sunday))
  const dayOfShown = days.includes(dayShown) ? dayShown : (days.includes(today) ? today : monday)

  return (
    <div className="stack">
      <div className="row wrap between pp-actions">
        <span className="row wrap">
          <Button size="sm" variant="ghost" aria-label="Previous week" onClick={() => setMonday(addDays(monday, -7))}>
            ‹
          </Button>
          <b className="pp-week-label">
            {peopleShortDay(monday)} – {peopleShortDay(sunday)}
          </b>
          <Button size="sm" variant="ghost" aria-label="Next week" onClick={() => setMonday(addDays(monday, 7))}>
            ›
          </Button>
          <Button size="sm" onClick={() => setMonday(peopleMondayOf(today))}>
            This week
          </Button>
          <span className="seg" role="tablist" aria-label="Show">
            <button type="button" role="tab" aria-selected={view === 'week'} onClick={() => setView('week')}>
              Week
            </button>
            <button type="button" role="tab" aria-selected={view === 'day'} onClick={() => setView('day')}>
              Day
            </button>
          </span>
        </span>
        <span className="row wrap">
          <Button size="sm" loading={copy.isPending} onClick={() => copy.mutate()}>
            Copy last week
          </Button>
          <Button size="sm" variant="primary" loading={publish.isPending} disabled={pending.length === 0} onClick={() => publish.mutate()} data-testid="publish">
            Publish{pending.length > 0 ? ` (${pending.length})` : ''}
          </Button>
        </span>
      </div>
      <Flash text={flash} />
      {publish.isError ? <Notice tone="error">{errorMessage(publish.error)}</Notice> : null}
      {copy.isError ? <Notice tone="error">{errorMessage(copy.error)}</Notice> : null}
      <div className="row wrap pp-filters">
        <Input className="pp-search" value={query} placeholder="Find someone" aria-label="Find someone" onChange={(e) => setQuery(e.target.value)} />
        {groups.map((g) => {
          const off = hiddenRoles.has(g.role)
          return (
            <button
              key={g.role}
              type="button"
              className="pp-chip"
              aria-pressed={!off}
              onClick={() =>
                setHiddenRoles((prev) => {
                  const next = new Set(prev)
                  if (next.has(g.role)) next.delete(g.role)
                  else next.add(g.role)
                  return next
                })
              }
            >
              {roleLabel(g.role)} <span>{g.people.length}</span>
            </button>
          )
        })}
        <label className="row small">
          <input type="checkbox" checked={onlyRostered} onChange={(e) => setOnlyRostered(e.target.checked)} />
          Only people on this week
        </label>
      </div>

      {view === 'day' ? (
        <DayBoard days={days} day={dayOfShown} today={today} people={shown} shifts={t.shifts} answers={t.answers} onDay={setDayShown} onOpen={(staffId) => setEditing({ staffId, day: dayOfShown })} />
      ) : (
        <Card flush>
          {shown.length === 0 ? (
            <p className="card-body muted">{t.staff.length === 0 ? 'Nobody on the team yet.' : 'Nobody matches those filters.'}</p>
          ) : (
            <div className="table-scroll">
              <table className="table pp-rota" data-testid="rota-grid">
                <thead>
                  <tr>
                    <th className="pp-rota-name">{shown.length} people</th>
                    {days.map((d) => (
                      <th key={d} data-today={d === today ? 'true' : 'false'}>
                        <button type="button" className="link-button" onClick={() => { setDayShown(d); setView('day') }} title={`Open ${peopleDayLabel(d)}`}>
                          {peopleDayLabel(d)}
                        </button>
                      </th>
                    ))}
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {shownGroups.map((g) => (
                    <RoleRows key={g.role} role={g.role} people={g.people} days={days} today={today} cells={cells} said={said} minutesFor={minutesFor} onOpen={(staffId, day) => setEditing({ staffId, day })} />
                  ))}
                  <tr className="pp-rota-cover">
                    <td>On each day</td>
                    {rosters.map((r) => (
                      <td key={r.day} data-empty={r.on.length === 0 ? 'true' : 'false'}>
                        {peopleDayCoverLabel(r)}
                      </td>
                    ))}
                    <td className="num mono">{peopleHoursLabel(weekMinutes)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {alerts.length > 0 ? (
        <Card title="Needs attention">
          <ul className="pp-alerts">
            {alerts.map((a, i) => (
              <li key={i} data-kind={a.kind}>
                {a.text}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {pending.length > 0 ? (
        <Notice tone="info">
          <b>
            {pending.length} shift{pending.length === 1 ? '' : 's'} on this week {pending.length === 1 ? 'is' : 'are'} not published.
          </b>{' '}
          Nobody has been told about {pending.length === 1 ? 'it' : 'them'} yet: a shift is only on somebody’s own schedule once you press Publish.
        </Notice>
      ) : null}
      {editing ? (
        <EditCell
          key={`${editing.staffId}|${editing.day}`}
          day={editing.day}
          person={t.staff.find((s) => s.id === editing.staffId) ?? null}
          shift={cells.get(`${editing.staffId}|${editing.day}`) ?? null}
          answer={said.get(`${editing.staffId}|${editing.day}`) ?? null}
          onClose={closeEdit}
          onDone={(text) => {
            setEditing(null)
            showFlash(text)
            void refresh()
          }}
        />
      ) : null}
    </div>
  )
}

function RoleRows({
  role,
  people,
  days,
  today,
  cells,
  said,
  minutesFor,
  onOpen
}: {
  role: string
  people: Staff[]
  days: string[]
  today: string
  cells: Map<string, Shift>
  said: Map<string, PeopleEffectiveAvailability>
  minutesFor: (staffId: string) => number
  onOpen: (staffId: string, day: string) => void
}) {
  return (
    <>
      <tr className="group-row">
        <td colSpan={days.length + 2}>
          {roleLabel(role)} · {people.length}
        </td>
      </tr>
      {people.map((p) => (
        <tr key={p.id} data-testid="rota-row">
          <td className="pp-rota-name">
            <b>{p.name}</b>
            {p.title ? <span className="muted small"> {p.title}</span> : null}
          </td>
          {days.map((d) => {
            const shift = cells.get(`${p.id}|${d}`) ?? null
            const answer = said.get(`${p.id}|${d}`) ?? null
            const clash = !!shift && answer?.status === 'unavailable'
            return (
              <td key={d} className="pp-rota-cell" data-today={d === today ? 'true' : 'false'}>
                <button
                  type="button"
                  className="pp-slot"
                  data-kind={shift ? (clash ? 'clash' : 'shift') : (answer?.status ?? 'none')}
                  data-draft={shift?.needsPublishing ? 'true' : 'false'}
                  data-testid={`slot-${p.name}-${d}`}
                  title={shift ? 'Change this shift' : 'Put them on this day'}
                  onClick={() => onOpen(p.id, d)}
                >
                  {shift ? (
                    <>
                      <span className="pp-slot-time">{peopleShiftTimeLabel(shift)}</span>
                      {shift.note ? <span className="pp-slot-note">{shift.note}</span> : null}
                      {shift.needsPublishing ? <span className="pp-slot-draft">Not published</span> : null}
                    </>
                  ) : answer ? (
                    <span className="pp-slot-said">{answer.status === 'available' ? 'Free' : 'Away'}</span>
                  ) : (
                    <span className="pp-slot-add">+</span>
                  )}
                </button>
              </td>
            )
          })}
          <td className="num mono">{peopleHoursLabel(minutesFor(p.id))}</td>
        </tr>
      ))}
    </>
  )
}

function DayBoard({
  days,
  day,
  today,
  people,
  shifts,
  answers,
  onDay,
  onOpen
}: {
  days: string[]
  day: string
  today: string
  people: Staff[]
  shifts: Shift[]
  answers: PeopleEffectiveAvailability[]
  onDay: (day: string) => void
  onOpen: (staffId: string) => void
}) {
  const roster = peopleDayRoster(day, people, shifts, answers)
  const column = (title: string, list: typeof roster.on, kind: string) => (
    <Card title={`${title} · ${list.length}`}>
      {list.length === 0 ? (
        <p className="muted small">Nobody.</p>
      ) : (
        <ul className="pp-list">
          {list.map((e) => (
            <li key={e.person.id} className="pp-list-row" data-kind={e.clash ? 'clash' : kind}>
              <button type="button" className="link-button pp-what" onClick={() => onOpen(e.person.id)}>
                <b>{e.person.name}</b> <span className="muted small">{roleLabel(e.person.role)}</span>
              </button>
              <span className="muted small">{e.shift ? peopleShiftTimeLabel(e.shift) : e.answer ? peopleAvailabilityLabel(e.answer) : 'Has not said'}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
  return (
    <div className="stack">
      <div className="row wrap">
        {days.map((d) => (
          <button key={d} type="button" className="pp-chip" aria-pressed={d === day} data-today={d === today ? 'true' : 'false'} onClick={() => onDay(d)}>
            {peopleDayLabel(d)}
          </button>
        ))}
      </div>
      <p className="muted small">
        {peopleDayLabel(day)}: {peopleDayCoverLabel(roster)}
        {roster.clashes > 0 ? `, ${roster.clashes} rostered on a day they said no` : ''}
      </p>
      <div className="grid-3">
        {column('On', roster.on, 'shift')}
        {column('Free', roster.free, 'available')}
        {column('Said no', roster.away, 'unavailable')}
      </div>
    </div>
  )
}

function EditCell({
  day,
  person,
  shift,
  answer,
  onClose,
  onDone
}: {
  day: string
  person: Staff | null
  shift: Shift | null
  answer: PeopleEffectiveAvailability | null
  onClose: () => void
  onDone: (text: string) => void
}) {
  const { url } = usePeopleApi()
  const [startTime, setStartTime] = useState(shift?.startTime ?? (answer?.status === 'available' ? (answer.startTime ?? '') : ''))
  const [endTime, setEndTime] = useState(shift?.endTime ?? (answer?.status === 'available' ? (answer.endTime ?? '') : ''))
  const [note, setNote] = useState(shift?.note ?? '')
  const save = useMutation({
    mutationFn: () => api.post(url('/schedule/shifts'), { staffId: person!.id, day, startTime: startTime || null, endTime: endTime || null, note }),
    onSuccess: () => onDone(`${person!.name} is on ${peopleDayLabel(day)}. Publish when the week is right.`)
  })
  const remove = useMutation({ mutationFn: () => api.del(url(`/schedule/shifts/${shift!.id}`)), onSuccess: () => onDone(`Took ${person!.name} off ${peopleDayLabel(day)}.`) })
  if (!person) return null
  const saidWords = !answer
    ? 'Has not said'
    : answer.status === 'unavailable'
      ? `Said they cannot work${answer.note ? ` (${answer.note})` : ''}`
      : `${peopleAvailabilityLabel(answer)}${answer.note ? ` (${answer.note})` : ''}`
  return (
    <Modal
      title={`${person.name} · ${peopleDayLabel(day)}`}
      onClose={onClose}
      footer={
        <>
          {shift ? (
            <Button variant="danger" loading={remove.isPending} disabled={save.isPending} onClick={() => remove.mutate()}>
              Remove
            </Button>
          ) : null}
          <Button variant="primary" loading={save.isPending} disabled={remove.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="muted small">
          {saidWords}
          {answer?.source === 'pattern' ? ', from their usual week' : ''}.
        </p>
        {answer?.status === 'unavailable' ? <Notice tone="warning">They said they cannot work this day.</Notice> : null}
        {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
        {remove.isError ? <Notice tone="error">{errorMessage(remove.error)}</Notice> : null}
        <div className="pp-pair">
          <label className="field">
            <span className="pp-label">From</span>
            <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </label>
          <label className="field">
            <span className="pp-label">Until</span>
            <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span className="pp-label">Note</span>
          <Input value={note} maxLength={PEOPLE_SHIFT_NOTE_MAX} placeholder="Pack bench, breaking, …" onChange={(e) => setNote(e.target.value)} />
        </label>
        {shift?.needsPublishing ? <p className="muted small">Not published yet: this is only on your screen until you press Publish.</p> : null}
      </div>
    </Modal>
  )
}
