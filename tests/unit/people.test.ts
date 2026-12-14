import { describe, expect, it } from 'vitest'
import {
  PEOPLE_DEFAULT_PAYROLL_SCHEDULE as S,
  peopleAvailabilityDayProblem,
  peopleAvailabilityLabel,
  peopleCleanInitials,
  peopleClosedPeriodFor,
  peopleComputeHours,
  peopleCsvCell,
  peopleDayLabel,
  peopleDayRoster,
  peopleEffectiveForRange,
  peopleFormatClock,
  peopleGroupByRole,
  peopleGustoCsv,
  peopleHoursLabel,
  peopleLatestPayrollRun,
  peopleMondayOf,
  peopleMonthGrid,
  peoplePatternSummary,
  peoplePayPeriodFor,
  peoplePayrollExplainer,
  peoplePayrollForRange,
  peoplePendingLock,
  peopleRangePresets,
  peopleRecentPayPeriods,
  peopleScheduleAlerts,
  peopleShiftEditStamp,
  peopleShiftMinutes,
  peopleShiftNeedsPublishing,
  peopleShiftTimeLabel,
  peopleSignProblem,
  peopleSplitName,
  peopleTeamOverview,
  peopleThreadTitle,
  peopleTimesheetCsv,
  peopleUpcomingPayrollRuns,
  peopleValidateMessage,
  peopleValidatePattern,
  peopleValidatePayRate,
  peopleValidateShift,
  peopleValidateThread,
  type PeoplePayRate,
  type PeopleSignoffRow
} from '../../packages/domain/src/people'

describe('shift times', () => {
  it('measures a shift, including one that runs past midnight', () => {
    expect(peopleShiftMinutes({ startTime: '09:00', endTime: '17:30' })).toBe(510)
    expect(peopleShiftMinutes({ startTime: '22:00', endTime: '02:00' })).toBe(240)
    expect(peopleShiftMinutes({ startTime: '09:00', endTime: null })).toBeNull()
  })

  it('says times the way people read them', () => {
    expect(peopleFormatClock('16:00')).toBe('4:00pm')
    expect(peopleFormatClock('00:15')).toBe('12:15am')
    expect(peopleShiftTimeLabel({ startTime: '09:00', endTime: '17:00' })).toBe('9:00am – 5:00pm')
    expect(peopleShiftTimeLabel({ startTime: null, endTime: null })).toBe('Time to be confirmed')
    expect(peopleHoursLabel(1920)).toBe('32h')
    expect(peopleHoursLabel(390)).toBe('6h 30m')
    expect(peopleHoursLabel(0)).toBe('—')
    expect(peopleAvailabilityLabel({ status: 'available', startTime: '10:00', endTime: null })).toBe('Free from 10:00am')
    expect(peopleAvailabilityLabel({ status: 'unavailable', startTime: null, endTime: null })).toBe('Cannot work')
    expect(peopleDayLabel('2026-08-13')).toBe('Thu 13 Aug')
  })

  it('refuses a shift it cannot read', () => {
    expect(peopleValidateShift({ staffId: '', day: '2026-08-13' })).toBe('Say who the shift is for.')
    expect(peopleValidateShift({ staffId: 'a', day: '2026-02-30' })).toBe('Pick a day.')
    expect(peopleValidateShift({ staffId: 'a', day: '2026-08-13', startTime: '25:00' })).toBe('The start time has to be a time.')
    expect(peopleValidateShift({ staffId: 'a', day: '2026-08-13', note: 'x'.repeat(81) })).toBe('Keep the note under 80 characters.')
    expect(peopleValidateShift({ staffId: 'a', day: '2026-08-13', startTime: '09:00', endTime: '17:00' })).toBeNull()
  })

  it('knows an edited shift needs publishing again, even in the same millisecond', () => {
    expect(peopleShiftNeedsPublishing({ publishedAt: null, updatedAt: '2026-08-01T10:00:00.000Z' })).toBe(true)
    const published = '2026-08-01T10:00:00.000Z'
    expect(peopleShiftNeedsPublishing({ publishedAt: published, updatedAt: published })).toBe(false)
    const stamp = peopleShiftEditStamp(Date.parse(published), published)
    expect(peopleShiftNeedsPublishing({ publishedAt: published, updatedAt: stamp.toISOString() })).toBe(true)
  })

  it('finds the Monday of a week across a month end and a clock change', () => {
    expect(peopleMondayOf('2026-08-09')).toBe('2026-08-03')
    expect(peopleMondayOf('2026-08-03')).toBe('2026-08-03')
    expect(peopleMondayOf('2026-11-03')).toBe('2026-11-02')
    expect(peopleMondayOf('2026-03-01')).toBe('2026-02-23')
  })

  it('lays out a month Sunday first, six weeks', () => {
    const grid = peopleMonthGrid('2026-08')
    expect(grid).toHaveLength(42)
    expect(grid[0]).toEqual({ day: '2026-07-26', date: 26, inMonth: false })
    expect(grid.find((c) => c.day === '2026-08-01')?.inMonth).toBe(true)
  })
})

describe('availability', () => {
  it('lets a day answer override the usual week', () => {
    const eff = peopleEffectiveForRange(
      '2026-08-03',
      '2026-08-05',
      [{ staffId: 'a', day: '2026-08-04', status: 'unavailable', startTime: null, endTime: null, note: '' }],
      [
        { staffId: 'a', weekday: 1, status: 'available', startTime: '09:00', endTime: null, note: '' },
        { staffId: 'a', weekday: 2, status: 'available', startTime: null, endTime: null, note: '' }
      ]
    )
    expect(eff.map((e) => [e.day, e.status, e.source])).toEqual([
      ['2026-08-03', 'available', 'pattern'],
      ['2026-08-04', 'unavailable', 'day']
    ])
  })

  it('closes past days and the far future', () => {
    expect(peopleAvailabilityDayProblem('2026-08-02', '2026-08-03')).toBe('That day has already been and gone.')
    expect(peopleAvailabilityDayProblem('2026-08-03', '2026-08-03')).toBeNull()
    expect(peopleAvailabilityDayProblem('2027-08-05', '2026-08-03')).toBe('That is too far ahead to plan for.')
  })

  it('refuses a week that names a day twice and summarises a week', () => {
    expect(
      peopleValidatePattern([
        { weekday: 1, status: 'available' },
        { weekday: 1, status: null }
      ])
    ).toBe('That week names the same day twice.')
    expect(peopleValidatePattern([{ weekday: 7, status: 'available' }])).toBe('That is not a day of the week.')
    expect(peoplePatternSummary([{ weekday: 5, status: 'available' }, { weekday: 1, status: 'available' }, { weekday: 3, status: 'unavailable' }])).toBe('Mon, Fri')
  })
})

describe('the team picture', () => {
  const roster = [
    { id: 'a', name: 'Avery Example', role: 'packer' },
    { id: 'b', name: 'Blake Sample', role: 'manager' }
  ]
  const shifts = [{ staffId: 'a', day: '2026-08-03', startTime: '09:00', endTime: '17:00' }]
  const answers = peopleEffectiveForRange(
    '2026-08-03',
    '2026-08-04',
    [{ staffId: 'a', day: '2026-08-03', status: 'unavailable', startTime: null, endTime: null, note: '' }],
    [{ staffId: 'b', weekday: 2, status: 'available', startTime: null, endTime: null, note: '' }]
  )
  const patterns = [{ staffId: 'b', weekday: 2, status: 'available' as const, startTime: null, endTime: null, note: '' }]

  it('counts clashes, cover and silence', () => {
    const o = peopleTeamOverview('2026-08-03', '2026-08-04', roster, shifts, answers, patterns)
    expect(o.people.find((p) => p.staffId === 'a')).toMatchObject({ shiftsInRange: 1, minutesInRange: 480, clashDays: ['2026-08-03'], hasPattern: false })
    expect(o.days[0]).toMatchObject({ day: '2026-08-03', rostered: 1, clashes: 1, away: 1, unknown: 1 })
    expect(peopleScheduleAlerts(o).map((a) => a.text)).toEqual([
      'Avery Example is rostered on Mon 3 Aug and said they cannot work it',
      'Nobody is on Tue 4 Aug and 1 person is free',
      'Avery Example has not set a usual week'
    ])
  })

  it('splits a day into on, free and away, and groups the rota floor first', () => {
    const day = peopleDayRoster('2026-08-03', roster, shifts, answers)
    expect(day.on.map((e) => e.person.id)).toEqual(['a'])
    expect(day.on[0]?.clash).toBe(true)
    expect(day.free.map((e) => e.person.id)).toEqual(['b'])
    expect(peopleGroupByRole(roster).map((g) => g.role)).toEqual(['packer', 'manager'])
  })
})

describe('pay periods', () => {
  it('runs every two weeks from the anchor, run three days and paid five days after', () => {
    expect(peoplePayPeriodFor(S, '2026-08-10')).toEqual({ start: '2026-08-03', end: '2026-08-16', runOn: '2026-08-19', paidOn: '2026-08-21', current: false })
    expect(peoplePayPeriodFor(S, '2026-08-17').start).toBe('2026-08-17')
    expect(peoplePayPeriodFor(S, '2026-08-02').start).toBe('2026-07-20')
    const recent = peopleRecentPayPeriods(S, '2026-08-20', 3)
    expect(recent.map((p) => [p.start, p.current])).toEqual([
      ['2026-08-17', true],
      ['2026-08-03', false],
      ['2026-07-20', false]
    ])
    expect(peoplePayrollExplainer(S)).toContain('Monday to Sunday')
  })

  it('offers the ranges the timesheet needs', () => {
    const p = peopleRangePresets(S, '2026-08-20')
    expect(p.find((x) => x.id === 'this-week')).toMatchObject({ from: '2026-08-17', to: '2026-08-23' })
    expect(p.find((x) => x.id === 'last-payroll')).toMatchObject({ from: '2026-08-03', to: '2026-08-16', label: 'Last payroll (Aug 3 – Aug 16)' })
    expect(p.find((x) => x.id === 'last-month')).toMatchObject({ from: '2026-07-01', to: '2026-07-31' })
    expect(p.find((x) => x.id === 'this-month')).toMatchObject({ from: '2026-08-01', to: '2026-08-31' })
  })

  it('finds the newest run day on or before today', () => {
    expect(peopleLatestPayrollRun(S, '2026-08-19')).toEqual({ start: '2026-08-03', end: '2026-08-16', runOn: '2026-08-19' })
    expect(peopleLatestPayrollRun(S, '2026-08-18').runOn).toBe('2026-08-05')
    expect(peopleUpcomingPayrollRuns(S, '2026-08-19', 2).map((r) => r.runOn)).toEqual(['2026-09-02', '2026-09-16'])
  })
})

describe('overtime', () => {
  const entry = (workDay: string, hours: number) => {
    const clockIn = `${workDay}T14:00:00.000Z`
    return { workDay, clockIn, clockOut: new Date(Date.parse(clockIn) + hours * 3_600_000).toISOString() }
  }

  it('counts minutes over 40 in a Monday-to-Sunday week as overtime', () => {
    const week1 = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07'].map((d) => entry(d, 9))
    const week2 = [entry('2026-08-10', 8)]
    expect(peopleComputeHours([...week1, ...week2])).toEqual({ totalMinutes: 53 * 60, regularMinutes: 48 * 60, overtimeMinutes: 5 * 60 })
  })

  it('does not count an open entry', () => {
    expect(peopleComputeHours([{ workDay: '2026-08-03', clockIn: '2026-08-03T14:00:00Z', clockOut: null }]).totalMinutes).toBe(0)
  })

  it('splits weeks on the clock-in business day, not the UTC date', () => {
    // A Sunday evening shift in the workspace's zone stays in that week.
    const sunday = { workDay: '2026-08-09', clockIn: '2026-08-10T01:00:00Z', clockOut: '2026-08-10T03:00:00Z' }
    const week = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07'].map((d) => entry(d, 8))
    expect(peopleComputeHours([...week, sunday]).overtimeMinutes).toBe(120)
  })
})

describe('what the team costs, in cents', () => {
  const rate = (over: Partial<PeoplePayRate>): PeoplePayRate => ({
    id: 'r',
    staffId: 'a',
    payType: 'hourly',
    hourlyRateCents: 0,
    monthlyBonusCents: 0,
    annualSalaryCents: 0,
    effectiveFrom: '2026-08-01',
    ...over
  })
  const people = [{ id: 'a', name: 'Avery Example' }]

  it('costs each worked day at the rate in force that day', () => {
    const b = peoplePayrollForRange({
      from: '2026-08-01',
      to: '2026-08-31',
      worked: [
        { staffId: 'a', day: '2026-08-03', minutes: 480 },
        { staffId: 'a', day: '2026-08-20', minutes: 90 }
      ],
      rates: [rate({ id: 'r1', hourlyRateCents: 1500 }), rate({ id: 'r2', hourlyRateCents: 1825, effectiveFrom: '2026-08-15' })],
      bonusMonths: [],
      people
    })
    // 8h at $15.00 + 1.5h at $18.25 = 12000 + 2738 (2737.5 rounded once).
    expect(b.wagesCents).toBe(12000 + 2738)
    expect(b.people[0]).toMatchObject({ staffId: 'a', minutes: 570, bonusCents: 0 })
  })

  it('names hours with no pay rate instead of costing them', () => {
    const b = peoplePayrollForRange({ from: '2026-08-01', to: '2026-08-31', worked: [{ staffId: 'a', day: '2026-08-03', minutes: 90 }], rates: [], bonusMonths: [], people })
    expect(b.totalCents).toBe(0)
    expect(b.gaps).toEqual(['Avery Example worked 1.5 hours over 1 day with no pay rate on file, so those hours are not in this figure.'])
  })

  it('spreads a monthly bonus over the days of the month', () => {
    const b = peoplePayrollForRange({ from: '2026-08-01', to: '2026-08-10', worked: [], rates: [rate({ monthlyBonusCents: 31000 })], bonusMonths: [], people })
    expect(b.bonusesCents).toBe(10000)
  })

  it('lets a month of its own replace the standing bonus, and zero means none', () => {
    const base = { from: '2026-08-01', to: '2026-08-31', worked: [], rates: [rate({ monthlyBonusCents: 31000 })], people }
    expect(peoplePayrollForRange({ ...base, bonusMonths: [{ staffId: 'a', month: '2026-08', amountCents: 50000 }] }).bonusesCents).toBe(50000)
    expect(peoplePayrollForRange({ ...base, bonusMonths: [{ staffId: 'a', month: '2026-08', amountCents: 0 }] }).bonusesCents).toBe(0)
  })

  it('spreads a salary as a twelfth a month and stops it on the day someone left', () => {
    const salaried = rate({ payType: 'salary', annualSalaryCents: 3_720_000 })
    const full = peoplePayrollForRange({ from: '2026-08-01', to: '2026-08-31', worked: [{ staffId: 'a', day: '2026-08-03', minutes: 600 }], rates: [salaried], bonusMonths: [], people })
    expect(full.wagesCents).toBe(310_000)
    expect(full.people[0]?.minutes).toBe(0)
    const left = peoplePayrollForRange({
      from: '2026-08-01',
      to: '2026-08-31',
      worked: [],
      rates: [salaried],
      bonusMonths: [],
      people: [{ id: 'a', name: 'Avery Example', leftOn: '2026-08-10' }]
    })
    expect(left.wagesCents).toBe(100_000)
  })

  it('refuses pay that is negative or a likely typo', () => {
    const ok = { payType: 'hourly' as const, hourlyRateCents: 1800, monthlyBonusCents: 0, annualSalaryCents: 0, effectiveFrom: '2026-08-01' }
    expect(peopleValidatePayRate(ok)).toBeNull()
    expect(peopleValidatePayRate({ ...ok, hourlyRateCents: -1 })).toBe('An hourly rate cannot be negative.')
    expect(peopleValidatePayRate({ ...ok, hourlyRateCents: 1_000_001 })).toBe('That hourly rate looks like a typo. Check it before saving.')
    expect(peopleValidatePayRate({ ...ok, effectiveFrom: '2026-13-01' })).toBe('Give the date this pay starts, as a real calendar day.')
    expect(peopleValidatePayRate({ ...ok, payType: 'salary', annualSalaryCents: 1_000_000_001 })).toBe('That salary looks like a typo. Check it before saving.')
  })
})

describe('payroll sign-off', () => {
  const setting = { staffId: 'p', since: '2026-08-01' }
  const row = (over: Partial<PeopleSignoffRow>): PeopleSignoffRow => ({
    id: 't1',
    staffId: 'p',
    kind: 'scheduled',
    runOn: '2026-08-19',
    periodStart: '2026-08-03',
    periodEnd: '2026-08-16',
    requestedAt: '2026-08-19T12:00:00Z',
    signedAt: null,
    initials: null,
    liftedAt: null,
    reopenedAt: null,
    ...over
  })

  it('locks the chosen person on a run day until it is signed or lifted', () => {
    expect(peoplePendingLock(S, setting, 'p', '2026-08-19', [])).toMatchObject({ key: 'run:2026-08-19', kind: 'scheduled', daysLate: 0 })
    expect(peoplePendingLock(S, setting, 'p', '2026-08-21', [])).toMatchObject({ key: 'run:2026-08-19', daysLate: 2 })
    expect(peoplePendingLock(S, setting, 'p', '2026-08-19', [row({ signedAt: '2026-08-19T15:00:00Z' })])).toBeNull()
    expect(peoplePendingLock(S, setting, 'p', '2026-08-19', [row({ liftedAt: '2026-08-19T15:00:00Z' })])).toBeNull()
    expect(peoplePendingLock(S, setting, 'someone-else', '2026-08-19', [])).toBeNull()
  })

  it('does not lock for a run day before they were chosen', () => {
    expect(peoplePendingLock(S, { staffId: 'p', since: '2026-08-20' }, 'p', '2026-08-25', [])).toBeNull()
  })

  it('shows the oldest waiting test once the real one is answered', () => {
    const tests = [row({ id: 't2', kind: 'test', requestedAt: '2026-08-20T10:00:00Z' }), row({ id: 't1', kind: 'test', requestedAt: '2026-08-20T09:00:00Z' })]
    expect(peoplePendingLock(S, { staffId: null, since: null }, 'p', '2026-08-20', tests)?.key).toBe('t1')
  })

  it('takes initials only, and only with the box ticked', () => {
    expect(peopleCleanInitials(' a.b. ')).toBe('AB')
    expect(peopleCleanInitials('A')).toBeNull()
    expect(peopleCleanInitials('ABCDE')).toBeNull()
    expect(peopleCleanInitials('A1')).toBeNull()
    expect(peopleSignProblem({ confirmed: false, initials: 'AB' })).toBe('Tick the box to say payroll is done.')
    expect(peopleSignProblem({ confirmed: true, initials: 'A' })).toBe('Sign with your initials — two to four letters.')
    expect(peopleSignProblem({ confirmed: true, initials: 'AB' })).toBeNull()
  })

  it('closes the days of a signed period until it is reopened', () => {
    const signed = row({ signedAt: '2026-08-19T15:00:00Z' })
    expect(peopleClosedPeriodFor('2026-08-10', [signed])).toBe(signed)
    expect(peopleClosedPeriodFor('2026-08-17', [signed])).toBeNull()
    expect(peopleClosedPeriodFor('2026-08-10', [{ ...signed, reopenedAt: '2026-08-20T10:00:00Z' }])).toBeNull()
    expect(peopleClosedPeriodFor('2026-08-10', [row({})])).toBeNull()
  })
})

describe('messages', () => {
  const people = [
    { staffId: 'me', name: 'Avery Example' },
    { staffId: 'b', name: 'Blake Sample' },
    { staffId: 'c', name: 'Casey Demo' },
    { staffId: 'd', name: 'Drew Test' },
    { staffId: 'e', name: 'Emery Mock' }
  ]
  it('names a conversation for the person reading it', () => {
    expect(peopleThreadTitle({ title: '', kind: 'direct', participants: people.slice(0, 2) }, 'me')).toBe('Blake Sample')
    expect(peopleThreadTitle({ title: '', kind: 'group', participants: people }, 'me')).toBe('Blake Sample and 3 others')
    expect(peopleThreadTitle({ title: '', kind: 'broadcast', participants: people }, 'me')).toBe('Everyone')
    expect(peopleThreadTitle({ title: ' Show crew ', kind: 'group', participants: people }, 'me')).toBe('Show crew')
  })
  it('refuses an empty message and an empty conversation', () => {
    expect(peopleValidateMessage('   ')).toBe('Type something first.')
    expect(peopleValidateMessage('x'.repeat(4001))).toContain('4,000')
    expect(peopleValidateThread({ participantIds: [] })).toBe('Pick at least one person.')
    expect(peopleValidateThread({ participantIds: ['b'], title: 'x'.repeat(121) })).toBe('That name is too long.')
  })
})

describe('hours as spreadsheets', () => {
  it('quotes what must be quoted and defuses formulas', () => {
    expect(peopleCsvCell('a,b')).toBe('"a,b"')
    expect(peopleCsvCell('say "hi"')).toBe('"say ""hi"""')
    expect(peopleCsvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(peopleCsvCell(-3)).toBe('-3')
  })

  it('writes a timesheet in the workspace zone with a totals line', () => {
    const csv = peopleTimesheetCsv(
      { name: 'Avery Example', email: 'avery@example.test', employeeCode: 'E-7' },
      [{ workDay: '2026-08-03', clockIn: '2026-08-03T14:00:00.000Z', clockOut: '2026-08-03T22:30:00.000Z', source: 'clock', note: '' }],
      'America/Chicago'
    )
    const lines = csv.split('\r\n')
    expect(lines[0]).toBe('Employee,Company ID,Email,Date,Clock in,Clock out,Hours,Source,Note')
    expect(lines[1]).toBe('Avery Example,E-7,avery@example.test,2026-08-03,09:00:00,17:30:00,8.50,clock,')
    expect(lines[3]).toBe('Totals,,,,,,8.50')
  })

  it('writes the payroll import, leaving out people with no hours and blanking zeros', () => {
    const csv = peopleGustoCsv(
      [
        { person: { name: 'Avery Example', email: 'avery@example.test', employeeCode: '' }, totals: { totalMinutes: 2460, regularMinutes: 2400, overtimeMinutes: 60 } },
        { person: { name: 'Blake Sample', email: 'blake@example.test', employeeCode: '' }, totals: { totalMinutes: 600, regularMinutes: 600, overtimeMinutes: 0 } },
        { person: { name: 'Casey Demo', email: 'casey@example.test', employeeCode: '' }, totals: { totalMinutes: 0, regularMinutes: 0, overtimeMinutes: 0 } }
      ],
      '2026-08-03',
      '2026-08-16'
    ).split('\r\n')
    expect(csv).toHaveLength(3)
    expect(csv[1]).toBe('Avery,Example,avery@example.test,,40.00,1.00,41.00,2026-08-03,2026-08-16')
    expect(csv[2]).toBe('Blake,Sample,blake@example.test,,10.00,,10.00,2026-08-03,2026-08-16')
    expect(peopleSplitName('  Mary  Ann Example ')).toEqual({ first: 'Mary', last: 'Ann Example' })
  })
})
