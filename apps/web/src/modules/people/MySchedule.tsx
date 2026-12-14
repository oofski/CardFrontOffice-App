import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  PEOPLE_AVAILABILITY_NOTE_MAX,
  PEOPLE_WEEKDAY_NAMES,
  peopleAddMonths,
  peopleAvailabilityLabel,
  peopleDayLabel,
  peopleFormatClock,
  peopleMonthGrid,
  peopleMonthLabel,
  peopleMonthOf,
  peoplePatternSummary,
  peopleShiftTimeLabel,
  peopleWeekdayOf,
  type PeopleAvailabilityStatus,
  type PeopleEffectiveAvailability,
  type PeoplePatternDay
} from '@cfo/domain'
import { Button, Card, CenterLoader, Input, Modal, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { Flash, useFlash } from './bits'
import { usePeopleApi, usePeopleMe, type DayAnswer, type MySchedule as MyScheduleData, type Shift } from './data'

/**
 * MY SCHEDULE: my usual week, a month calendar of my shifts and the days I
 * have said I can or cannot work, and the shifts coming up. Only published
 * shifts show here; a draft is only on the rota builder's screen.
 */
export function MySchedule() {
  const me = usePeopleMe()
  const { url, key, refresh } = usePeopleApi()
  const today = me.data?.today ?? ''
  const [month, setMonth] = useState(() => peopleMonthOf(today))
  useEffect(() => {
    if (!month && today) setMonth(peopleMonthOf(today))
  }, [month, today])
  const cells = useMemo(() => (month ? peopleMonthGrid(month) : []), [month])
  const from = cells[0]?.day ?? ''
  const to = cells[cells.length - 1]?.day ?? ''
  const data = useQuery({
    queryKey: key('schedule', 'mine', from, to),
    queryFn: () => api.get<MyScheduleData>(url(`/schedule/mine?from=${from}&to=${to}`)),
    enabled: !!from,
    placeholderData: (prev) => prev
  })
  const [openDay, setOpenDay] = useState<string | null>(null)
  const [flash, showFlash] = useFlash()
  const closeDay = useCallback(() => setOpenDay(null), [])
  const shiftByDay = useMemo(() => new Map((data.data?.shifts ?? []).map((s) => [s.day, s])), [data.data])
  const answerByDay = useMemo(() => new Map((data.data?.effective ?? []).map((a) => [a.day, a])), [data.data])
  const overrideByDay = useMemo(() => new Map((data.data?.days ?? []).map((a) => [a.day, a])), [data.data])
  const patternByWeekday = useMemo(() => new Map((data.data?.pattern ?? []).map((p) => [p.weekday, p])), [data.data])

  if (data.isLoading || !data.data) return data.isError ? <Notice tone="error">{errorMessage(data.error)}</Notice> : <CenterLoader />
  const d = data.data
  const marked = d.days.filter((a) => a.day >= today).length

  return (
    <div className="stack">
      <UsualWeek
        pattern={d.pattern}
        onSaved={(text) => {
          showFlash(text)
          void refresh()
        }}
      />
      <Flash text={flash} />
      <Card
        title={<h2>Your schedule</h2>}
        actions={
          <span className="row pp-month-nav">
            <Button size="sm" variant="ghost" aria-label="Previous month" onClick={() => setMonth((m) => peopleAddMonths(m, -1))}>
              ‹
            </Button>
            <span className="pp-month">{peopleMonthLabel(month)}</span>
            <Button size="sm" variant="ghost" aria-label="Next month" onClick={() => setMonth((m) => peopleAddMonths(m, 1))}>
              ›
            </Button>
          </span>
        }
      >
        <p className="muted small">
          {d.pattern.length === 0
            ? 'Set your usual week above, then use the calendar only for the days that are different.'
            : `Your usual week fills the calendar in. Tap a day to change just that day${marked === 0 ? '.' : `; you have changed ${marked} day${marked === 1 ? '' : 's'} ahead.`}`}
        </p>
        <div className="pp-legend">
          <span data-kind="shift">
            <i /> On the rota
          </span>
          <span data-kind="available">
            <i /> Can work
          </span>
          <span data-kind="unavailable">
            <i /> Cannot work
          </span>
          <span data-kind="pattern">
            <i /> From your usual week
          </span>
          <span data-kind="clash">
            <i /> Rostered on a day you said no
          </span>
        </div>
        <div className="pp-cal">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((n) => (
            <div className="pp-cal-head" key={n}>
              {n}
            </div>
          ))}
          {cells.map((c) => {
            const shift = shiftByDay.get(c.day)
            const answer = answerByDay.get(c.day)
            const clash = !!shift && answer?.status === 'unavailable'
            const past = c.day < today
            return (
              <button
                key={c.day}
                type="button"
                className="pp-cal-cell pp-sched-cell"
                data-out={c.inMonth ? 'false' : 'true'}
                data-today={c.day === today ? 'true' : 'false'}
                data-shift={shift ? 'true' : 'false'}
                data-mark={clash ? 'clash' : (answer?.status ?? 'none')}
                data-source={answer?.source ?? 'none'}
                data-testid={`day-${c.day}`}
                disabled={past}
                onClick={() => setOpenDay(c.day)}
                title={
                  [shift ? `On the rota · ${peopleShiftTimeLabel(shift)}` : null, answer ? `${peopleAvailabilityLabel(answer)}${answer.source === 'pattern' ? ' (your usual week)' : ''}` : null]
                    .filter(Boolean)
                    .join(' · ') || undefined
                }
              >
                <span className="pp-cal-n">{c.date}</span>
                {shift ? <span className="pp-cal-shift">{shift.startTime ? peopleFormatClock(shift.startTime).replace(':00', '') : 'ON'}</span> : null}
                {answer ? <span className="pp-cal-mark" aria-hidden="true">{clash ? '!' : answer.status === 'available' ? '✓' : '✕'}</span> : null}
              </button>
            )
          })}
        </div>
      </Card>
      <Card title={<h2>Coming up <span className="muted small pp-h-sub">Shifts a lead has put you on</span></h2>}>
        {d.upcoming.length === 0 ? (
          <p className="muted">Nothing on the rota yet. Marking the days you can work is what the rota is built from.</p>
        ) : (
          <ul className="pp-list">
            {d.upcoming.map((s) => (
              <UpcomingRow key={s.id} shift={s} today={today} answer={answerByDay.get(s.day) ?? null} />
            ))}
          </ul>
        )}
      </Card>
      {openDay ? (
        <DayEditor
          key={openDay}
          day={openDay}
          shift={shiftByDay.get(openDay) ?? null}
          override={overrideByDay.get(openDay) ?? null}
          effective={answerByDay.get(openDay) ?? null}
          usual={patternByWeekday.get(peopleWeekdayOf(openDay)) ?? null}
          onClose={closeDay}
          onDone={(text) => {
            setOpenDay(null)
            showFlash(text)
            void refresh()
          }}
        />
      ) : null}
    </div>
  )
}

function UpcomingRow({ shift, today, answer }: { shift: Shift; today: string; answer: PeopleEffectiveAvailability | null }) {
  return (
    <li className="pp-list-row" data-today={shift.day === today ? 'true' : 'false'}>
      <span className="pp-when">
        <b>{peopleDayLabel(shift.day)}</b>
        <span className="muted small">{peopleShiftTimeLabel(shift)}</span>
      </span>
      <span className="pp-what">{shift.note || 'Shift'}</span>
      {answer?.status === 'unavailable' ? <span className="pp-flag" data-tone="danger">YOU SAID NO</span> : shift.day === today ? <span className="pp-flag">TODAY</span> : null}
    </li>
  )
}

interface DraftDay {
  status: PeopleAvailabilityStatus | null
  startTime: string
  endTime: string
  note: string
}

function draftOf(pattern: PeoplePatternDay[]): DraftDay[] {
  return PEOPLE_WEEKDAY_NAMES.map((_, weekday) => {
    const p = pattern.find((x) => x.weekday === weekday)
    return p ? { status: p.status, startTime: p.startTime ?? '', endTime: p.endTime ?? '', note: p.note } : { status: null, startTime: '', endTime: '', note: '' }
  })
}

/** My usual week: the days I normally can and cannot work. Every week follows it unless a day says otherwise. */
function UsualWeek({ pattern, onSaved }: { pattern: PeoplePatternDay[]; onSaved: (text: string) => void }) {
  const { url } = usePeopleApi()
  const saved = useMemo(() => draftOf(pattern), [pattern])
  const [draft, setDraft] = useState<DraftDay[]>(saved)
  const [open, setOpen] = useState(pattern.length === 0)
  // Start again from what is saved when the saved week itself changes, not on every refetch.
  const savedKey = JSON.stringify(saved)
  useEffect(() => setDraft(JSON.parse(savedKey) as DraftDay[]), [savedKey])
  const dirty = JSON.stringify(draft) !== savedKey
  const save = useMutation({
    mutationFn: () =>
      api.put(url('/schedule/pattern'), {
        days: draft.map((d, weekday) => ({ weekday, status: d.status, startTime: d.status === 'available' ? d.startTime || null : null, endTime: d.status === 'available' ? d.endTime || null : null, note: d.note }))
      }),
    onSuccess: () => onSaved('Saved your usual week.')
  })
  const clear = useMutation({ mutationFn: () => api.del(url('/schedule/pattern')), onSuccess: () => onSaved('Cleared your usual week.') })
  const set = (weekday: number, patch: Partial<DraftDay>): void => setDraft((all) => all.map((d, i) => (i === weekday ? { ...d, ...patch } : d)))
  const cycle = (weekday: number, status: PeopleAvailabilityStatus): void => set(weekday, { status: draft[weekday]!.status === status ? null : status })
  const freeDays = draft.filter((d) => d.status === 'available').length
  const busy = save.isPending || clear.isPending

  return (
    <Card
      title={
        <h2>
          Your usual week <span className="muted small pp-h-sub">{pattern.length === 0 ? 'Not set yet' : peoplePatternSummary(pattern)}</span>
        </h2>
      }
      actions={
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : 'Change'}
        </Button>
      }
    >
      {!open ? (
        <p className="muted small">
          {pattern.length === 0
            ? 'Set the days you normally can and cannot work, then you only have to touch the days that are different.'
            : 'Applies to every week from now on. Change a single date on the calendar below when one week is different.'}
        </p>
      ) : (
        <div className="stack">
          <p className="muted small">Set the days you normally can and cannot work. This applies to every week from now on; you only have to touch the calendar when one week is different.</p>
          {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
          {clear.isError ? <Notice tone="error">{errorMessage(clear.error)}</Notice> : null}
          <div className="pp-week">
            {PEOPLE_WEEKDAY_NAMES.map((name, weekday) => {
              const d = draft[weekday]!
              return (
                <div className="pp-week-row" key={name} data-status={d.status ?? 'none'} data-testid={`usual-${name}`}>
                  <span className="pp-week-day">{name}</span>
                  <span className="pp-choice">
                    <button type="button" className="pp-opt" data-kind="available" aria-pressed={d.status === 'available'} onClick={() => cycle(weekday, 'available')}>
                      ✓ Can work
                    </button>
                    <button type="button" className="pp-opt" data-kind="unavailable" aria-pressed={d.status === 'unavailable'} onClick={() => cycle(weekday, 'unavailable')}>
                      ✕ Cannot
                    </button>
                  </span>
                  {d.status === 'available' ? (
                    <span className="pp-times">
                      <Input type="time" aria-label={`${name} from`} value={d.startTime} onChange={(e) => set(weekday, { startTime: e.target.value })} />
                      <span>–</span>
                      <Input type="time" aria-label={`${name} until`} value={d.endTime} onChange={(e) => set(weekday, { endTime: e.target.value })} />
                    </span>
                  ) : (
                    <span className="pp-times muted small">{d.status === 'unavailable' ? 'Not available' : 'Nothing said'}</span>
                  )}
                  <Input
                    className="pp-week-note"
                    aria-label={`${name} note`}
                    value={d.note}
                    maxLength={PEOPLE_AVAILABILITY_NOTE_MAX}
                    placeholder={d.status === 'unavailable' ? 'Reason (optional)' : 'Note (optional)'}
                    onChange={(e) => set(weekday, { note: e.target.value })}
                  />
                </div>
              )
            })}
          </div>
          <div className="row wrap between">
            <span className="muted small">{freeDays === 0 ? 'No days marked as workable yet.' : `${freeDays} day${freeDays === 1 ? '' : 's'} a week you can work.`}</span>
            <span className="row">
              {pattern.length > 0 ? (
                <Button size="sm" disabled={busy} onClick={() => clear.mutate()}>
                  Clear week
                </Button>
              ) : null}
              {dirty ? (
                <Button size="sm" disabled={busy} onClick={() => setDraft(saved)}>
                  Undo
                </Button>
              ) : null}
              <Button size="sm" variant="primary" loading={save.isPending} disabled={!dirty || busy} onClick={() => save.mutate()}>
                {dirty ? 'Save week' : 'Saved'}
              </Button>
            </span>
          </div>
        </div>
      )}
    </Card>
  )
}

function DayEditor({
  day,
  shift,
  override,
  effective,
  usual,
  onClose,
  onDone
}: {
  day: string
  shift: Shift | null
  override: DayAnswer | null
  effective: PeopleEffectiveAvailability | null
  usual: PeoplePatternDay | null
  onClose: () => void
  onDone: (text: string) => void
}) {
  const { url } = usePeopleApi()
  const [status, setStatus] = useState<PeopleAvailabilityStatus>(effective?.status ?? 'available')
  const [startTime, setStartTime] = useState(effective?.startTime ?? '')
  const [endTime, setEndTime] = useState(effective?.endTime ?? '')
  const [note, setNote] = useState(effective?.note ?? '')
  const save = useMutation({
    mutationFn: () =>
      api.post(url('/schedule/availability'), {
        day,
        status,
        startTime: status === 'available' ? startTime || null : null,
        endTime: status === 'available' ? endTime || null : null,
        note
      }),
    onSuccess: () => onDone(status === 'available' ? `Marked ${peopleDayLabel(day)} as free.` : `Marked ${peopleDayLabel(day)} off.`)
  })
  const clear = useMutation({ mutationFn: () => api.post(url('/schedule/availability/clear'), { day }), onSuccess: () => onDone(usual ? 'Back to your usual week.' : 'Cleared.') })
  return (
    <Modal
      title={peopleDayLabel(day)}
      onClose={onClose}
      footer={
        <>
          {override ? (
            <Button disabled={save.isPending} loading={clear.isPending} onClick={() => clear.mutate()}>
              {usual ? 'Back to my usual week' : 'Say nothing'}
            </Button>
          ) : null}
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        {shift ? <p className="muted small">On the rota · {peopleShiftTimeLabel(shift)}</p> : null}
        {!shift && effective?.source === 'pattern' ? <p className="muted small">{peopleAvailabilityLabel(effective)}, from your usual week</p> : null}
        {shift && effective?.status === 'unavailable' ? (
          <Notice tone="warning">You are on the rota for this day and have said you cannot work it. Message a lead so they can move it.</Notice>
        ) : null}
        {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
        {clear.isError ? <Notice tone="error">{errorMessage(clear.error)}</Notice> : null}
        <div className="pp-choice pp-choice-lg">
          <button type="button" className="pp-opt" data-kind="available" aria-pressed={status === 'available'} onClick={() => setStatus('available')}>
            ✓ I can work
          </button>
          <button type="button" className="pp-opt" data-kind="unavailable" aria-pressed={status === 'unavailable'} onClick={() => setStatus('unavailable')}>
            ✕ I cannot work
          </button>
        </div>
        {status === 'available' ? (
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
        ) : null}
        <label className="field">
          <span className="pp-label">{status === 'available' ? 'Note' : 'Reason (optional)'}</span>
          <Input
            value={note}
            maxLength={PEOPLE_AVAILABILITY_NOTE_MAX}
            placeholder={status === 'available' ? 'Any time after class…' : 'Away, exam, …'}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save.mutate()
            }}
          />
        </label>
      </div>
    </Modal>
  )
}
