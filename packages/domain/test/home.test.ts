import { describe, expect, it } from 'vitest'
import {
  homeBoardFor,
  homeBriefIsDue,
  homeBriefNextDismissedDay,
  homeBusinessClock,
  homeGreeting,
  homeNextOccurrence,
  homeRecurringCanTick,
  homeRecurringDue,
  homeRecurringDueList,
  homeRecurringEveryLabel,
  homeRecurringLabel,
  homeSortReminders,
  homeSortTodos,
  homeValidateRecurring,
  homeValidateReminder,
  homeValidateTodo,
  type HomeRecurringTask
} from '../src'

const job = (over: Partial<HomeRecurringTask> = {}): HomeRecurringTask => ({
  id: 'j1',
  title: 'Run payroll',
  everyDays: 14,
  anchorDate: '2026-01-07',
  leadDays: 2,
  lastDoneOn: null,
  active: true,
  ...over
})

describe('repeating jobs', () => {
  it('finds the next occurrence forwards and backwards from the anchor', () => {
    expect(homeNextOccurrence('2026-01-07', 14, '2026-01-07')).toBe('2026-01-07')
    expect(homeNextOccurrence('2026-01-07', 14, '2026-01-08')).toBe('2026-01-21')
    expect(homeNextOccurrence('2026-01-07', 14, '2025-12-20')).toBe('2025-12-24')
  })

  it('crosses daylight-saving changes without slipping a day', () => {
    // US clocks go forward on 8 Mar 2026 and back on 1 Nov 2026.
    expect(homeNextOccurrence('2026-03-04', 7, '2026-03-09')).toBe('2026-03-11')
    expect(homeNextOccurrence('2026-10-28', 7, '2026-11-02')).toBe('2026-11-04')
    expect(homeRecurringDue(job({ anchorDate: '2026-03-04', everyDays: 7 }), '2026-03-11')).toMatchObject({ dueOn: '2026-03-11', daysLate: 0 })
  })

  it('shows a job only inside its notice, and keeps a missed one on the list', () => {
    expect(homeRecurringDue(job(), '2026-01-04')).toBeNull()
    expect(homeRecurringDue(job(), '2026-01-05')).toMatchObject({ dueOn: '2026-01-07', daysLate: -2 })
    expect(homeRecurringDue(job(), '2026-01-07')).toMatchObject({ dueOn: '2026-01-07', daysLate: 0 })
    // Ticked the previous one, missed this one: still asking two days later.
    expect(homeRecurringDue(job({ lastDoneOn: '2025-12-24' }), '2026-01-09')).toMatchObject({ dueOn: '2026-01-07', daysLate: 2 })
    // Ticked: nothing until the next notice.
    expect(homeRecurringDue(job({ lastDoneOn: '2026-01-07' }), '2026-01-09')).toBeNull()
    expect(homeRecurringDue(job({ lastDoneOn: '2026-01-07' }), '2026-01-19')).toMatchObject({ dueOn: '2026-01-21' })
  })

  it('asks for this cycle, not a year of arrears', () => {
    expect(homeRecurringDue(job({ lastDoneOn: '2025-01-08' }), '2026-01-08')).toMatchObject({ dueOn: '2026-01-07', daysLate: 1 })
    expect(homeRecurringDue(job({ anchorDate: '2020-01-01', everyDays: 7 }), '2026-01-08')).toMatchObject({ dueOn: '2026-01-07' })
  })

  it('a future anchor is the first one; a paused job asks nothing', () => {
    expect(homeRecurringDue(job({ anchorDate: '2026-02-01' }), '2026-01-31')).toMatchObject({ dueOn: '2026-02-01', daysLate: -1 })
    expect(homeRecurringDue(job({ active: false }), '2026-01-07')).toBeNull()
  })

  it('lists the most overdue first', () => {
    const list = homeRecurringDueList([job({ id: 'a', title: 'B job' }), job({ id: 'b', title: 'A job', anchorDate: '2026-01-05' })], '2026-01-07')
    expect(list.map((d) => d.id)).toEqual(['b', 'a'])
  })

  it('ticks only a real occurrence after the last one', () => {
    expect(homeRecurringCanTick(job(), '2026-01-07')).toBeNull()
    expect(homeRecurringCanTick(job(), '2026-01-08')).toMatch(/not a day/)
    expect(homeRecurringCanTick(job({ lastDoneOn: '2026-01-07' }), '2026-01-07')).toMatch(/already/)
    expect(homeRecurringCanTick(job(), 'soon')).toMatch(/not a date/)
  })

  it('says it in plain words and validates input', () => {
    expect(homeRecurringLabel({ daysLate: 0 })).toBe('Due today')
    expect(homeRecurringLabel({ daysLate: 1 })).toBe('1 day overdue')
    expect(homeRecurringLabel({ daysLate: -1 })).toBe('Due tomorrow')
    expect(homeRecurringLabel({ daysLate: -3 })).toBe('Due in 3 days')
    expect(homeRecurringEveryLabel(1)).toBe('Every day')
    expect(homeRecurringEveryLabel(7)).toBe('Every week')
    expect(homeRecurringEveryLabel(14)).toBe('Every 2 weeks')
    expect(homeRecurringEveryLabel(10)).toBe('Every 10 days')
    expect(homeValidateRecurring({ title: 'x', everyDays: 7, anchorDate: '2026-01-07' })).toBeNull()
    expect(homeValidateRecurring({ title: ' ', everyDays: 7, anchorDate: '2026-01-07' })).not.toBeNull()
    expect(homeValidateRecurring({ title: 'x', everyDays: 1.5, anchorDate: '2026-01-07' })).not.toBeNull()
    expect(homeValidateRecurring({ title: 'x', everyDays: 7, anchorDate: '2026-02-30' })).not.toBeNull()
    expect(homeValidateRecurring({ title: 'x', everyDays: 7, anchorDate: '2026-01-07', leadDays: -1 })).not.toBeNull()
  })
})

describe('reminders and to-dos', () => {
  it('validates length and dates', () => {
    expect(homeValidateReminder({ body: 'Mailers' })).toBeNull()
    expect(homeValidateReminder({ body: '' })).not.toBeNull()
    expect(homeValidateReminder({ body: 'x'.repeat(501) })).not.toBeNull()
    expect(homeValidateReminder({ body: 'x', dueDate: '2026-13-01' })).not.toBeNull()
    expect(homeValidateTodo('Tape')).toBeNull()
    expect(homeValidateTodo('x'.repeat(201))).not.toBeNull()
  })

  it('sorts open first, urgent first, oldest first; to-dos open first', () => {
    const r = (id: string, status: 'open' | 'done', urgent: boolean, createdAt: string) => ({ id, status, urgent, createdAt, doneAt: status === 'done' ? createdAt : null })
    const sorted = homeSortReminders([
      r('done', 'done', true, '2026-01-01T10:00:00Z'),
      r('new', 'open', false, '2026-01-02T10:00:00Z'),
      r('old', 'open', false, '2026-01-01T10:00:00Z'),
      r('urgent', 'open', true, '2026-01-03T10:00:00Z')
    ])
    expect(sorted.map((x) => x.id)).toEqual(['urgent', 'old', 'new', 'done'])
    const todos = homeSortTodos([
      { id: 'b', done: true, createdAt: '2026-01-01T10:00:00Z', doneAt: '2026-01-02T10:00:00Z' },
      { id: 'a', done: false, createdAt: '2026-01-02T10:00:00Z', doneAt: null }
    ])
    expect(todos.map((x) => x.id)).toEqual(['a', 'b'])
  })
})

describe('the morning brief', () => {
  it('reads the workspace’s clock, not the device’s', () => {
    // 13:30 UTC is 07:30 in Chicago in winter: not yet.
    const early = homeBusinessClock(Date.parse('2026-01-15T13:30:00Z'), 'America/Chicago')
    expect(early).toEqual({ day: '2026-01-15', hour: 7 })
    expect(homeBriefIsDue(early, null)).toBe(false)
    const later = homeBusinessClock(Date.parse('2026-01-15T14:05:00Z'), 'America/Chicago')
    expect(homeBriefIsDue(later, null)).toBe(true)
    expect(homeBriefIsDue(later, '2026-01-15')).toBe(false)
    expect(homeBriefIsDue(later, '2026-01-14')).toBe(true)
  })

  it('remembers the day the brief was for, never a future one, never moving back', () => {
    expect(homeBriefNextDismissedDay(null, '2026-01-15', '2026-01-15')).toBe('2026-01-15')
    expect(homeBriefNextDismissedDay(null, '2026-01-16', '2026-01-15')).toBeNull()
    expect(homeBriefNextDismissedDay('2026-01-15', '2026-01-14', '2026-01-15')).toBe('2026-01-15')
    // Closed at 11:59 PM, arrived after midnight: yesterday's, so today's still shows.
    expect(homeBriefNextDismissedDay('2026-01-14', '2026-01-15', '2026-01-16')).toBe('2026-01-15')
  })

  it('greets by the hour, and puts packers on the floor board', () => {
    expect(homeGreeting(7)).toBe('Good morning')
    expect(homeGreeting(13)).toBe('Good afternoon')
    expect(homeGreeting(19)).toBe('Good evening')
    expect(homeBoardFor('packer')).toBe('floor')
    expect(homeBoardFor('owner')).toBe('office')
  })
})
