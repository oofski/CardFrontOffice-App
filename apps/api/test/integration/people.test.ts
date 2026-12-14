import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addDays, businessToday, peopleMondayOf } from '../../../../packages/domain/src'
import { testOwnerUrl } from '../../../../tests/support/db'
import { addMember, createTestApp, ownerWithWorkspace, setPlan, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * PEOPLE: the team, the schedule, the time clock, pay, payroll sign-off and
 * messages, through the API as the people who use them.
 */

let t: TestApp
let O: Awaited<ReturnType<typeof ownerWithWorkspace>>
let Other: Awaited<ReturnType<typeof ownerWithWorkspace>>
type Person = Awaited<ReturnType<typeof addMember>> & { staffId: string }
let packer: Person
let manager: Person
let bookkeeper: Person
let sales: Person
let base: string
const zone = 'America/Chicago'
const today = () => businessToday(zone)

async function join(role: string, name: string): Promise<Person> {
  const p = await addMember(t.app, O.client, O.slug, role, name)
  const me = await p.client.get(`${base}/me`)
  expect(me.status).toBe(200)
  return { ...p, staffId: me.body.me.id }
}

async function auditActions(orgId: string): Promise<string[]> {
  const c = new pg.Client({ connectionString: testOwnerUrl() })
  await c.connect()
  try {
    const r = await c.query(`select action from audit_log where org_id = $1 order by created_at`, [orgId])
    return r.rows.map((x: { action: string }) => x.action)
  } finally {
    await c.end()
  }
}

beforeAll(async () => {
  t = await createTestApp()
  O = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('people'))
  Other = await ownerWithWorkspace(t.app, 'Sample Wholesale', uniqueSlug('people-other'))
  await setPlan(O.orgId, 'enterprise')
  await setPlan(Other.orgId, 'enterprise')
  base = `/api/o/${O.slug}/people`
  expect((await O.client.get(`${base}/me`)).status).toBe(200)
  packer = await join('packer', 'Avery Packer')
  manager = await join('manager', 'Blake Manager')
  bookkeeper = await join('bookkeeper', 'Casey Books')
  sales = await join('sales', 'Drew Sales')
})

afterAll(async () => {
  await t.close()
})

describe('the team', () => {
  it('puts everyone on the team the first time they open People, and audits it', async () => {
    const me = await packer.client.get(`${base}/me`)
    expect(me.body.me).toMatchObject({ name: 'Avery Packer', role: 'packer', current: true })
    expect(me.body.teamLead).toBe(false)
    expect(me.body.payroll.everyDays).toBe(14)
    expect(await auditActions(O.orgId)).toContain('people.staff.join')
  })

  it('shows employment details only to the people who run the team', async () => {
    const asPacker = await packer.client.get(`${base}/staff`)
    expect(asPacker.status).toBe(200)
    expect(asPacker.body.find((s: { id: string }) => s.id === manager.staffId)).not.toHaveProperty('email')
    const asManager = await manager.client.get(`${base}/staff`)
    expect(asManager.body.find((s: { id: string }) => s.id === packer.staffId).email).toBe(packer.email)
  })

  it('adds a member before they open People, and refuses anybody who is not a member here', async () => {
    const late = await addMember(t.app, O.client, O.slug, 'packer', 'Emery Late')
    const added = await manager.client.post(`${base}/staff`, { userId: late.userId, name: 'Emery Late', email: late.email, role: 'packer' })
    expect(added.status).toBe(200)
    // Their own first visit finds the same row.
    expect((await late.client.get(`${base}/me`)).body.me.id).toBe(added.body.id)

    const stranger = await addMember(t.app, Other.client, Other.slug, 'packer', 'Finley Elsewhere')
    const refused = await manager.client.post(`${base}/staff`, { userId: stranger.userId, name: 'Finley Elsewhere', email: stranger.email, role: 'packer' })
    expect(refused.status).toBe(404)
    expect((await packer.client.post(`${base}/staff`, { userId: late.userId, name: 'x', email: '', role: '' })).status).toBe(403)
  })

  it('lets a lead record employment details, audited', async () => {
    const r = await manager.client.patch(`${base}/staff/${packer.staffId}`, { title: 'Bench lead', employeeCode: 'E-12', startDate: '2026-01-05' })
    expect(r.body).toMatchObject({ title: 'Bench lead', employeeCode: 'E-12', startDate: '2026-01-05' })
    expect((await packer.client.patch(`${base}/staff/${packer.staffId}`, { title: 'Boss' })).status).toBe(403)
  })
})

describe('the schedule', () => {
  const monday = () => peopleMondayOf(addDays(today(), 14))

  it('keeps a shift hidden from the person until it is published, and flags an edit', async () => {
    const day = addDays(monday(), 1)
    const made = await manager.client.post(`${base}/schedule/shifts`, { staffId: packer.staffId, day, startTime: '09:00', endTime: '17:00', note: 'Bench' })
    expect(made.status).toBe(200)
    expect(made.body.needsPublishing).toBe(true)
    const range = `from=${monday()}&to=${addDays(monday(), 6)}`
    expect((await packer.client.get(`${base}/schedule/mine?${range}`)).body.shifts).toHaveLength(0)

    const pub = await manager.client.post(`${base}/schedule/publish`, { from: monday(), to: addDays(monday(), 6) })
    expect(pub.body.published).toBe(1)
    const mine = await packer.client.get(`${base}/schedule/mine?${range}`)
    expect(mine.body.shifts.map((s: { day: string }) => s.day)).toEqual([day])

    // One shift per person per day: adding again replaces, and needs publishing again.
    const again = await manager.client.post(`${base}/schedule/shifts`, { staffId: packer.staffId, day, startTime: '10:00', endTime: '18:00' })
    expect(again.body.id).toBe(made.body.id)
    expect(again.body.needsPublishing).toBe(true)
    const team = await manager.client.get(`${base}/schedule/team?${range}`)
    expect(team.body.unpublished).toBe(1)
    expect((await packer.client.get(`${base}/schedule/mine?${range}`)).body.shifts[0].startTime).toBe('10:00')
  })

  it('copies a week as drafts without touching days already filled', async () => {
    const next = addDays(monday(), 7)
    await manager.client.post(`${base}/schedule/shifts`, { staffId: packer.staffId, day: addDays(next, 1), startTime: '12:00', endTime: '16:00' })
    const copy = await manager.client.post(`${base}/schedule/copy-week`, { fromMonday: monday(), toMonday: next })
    expect(copy.body.made).toBe(0)
    await manager.client.post(`${base}/schedule/shifts`, { staffId: manager.staffId, day: addDays(monday(), 2), startTime: '08:00', endTime: '12:00' })
    expect((await manager.client.post(`${base}/schedule/copy-week`, { fromMonday: monday(), toMonday: next })).body.made).toBe(1)
    expect((await manager.client.post(`${base}/schedule/copy-week`, { fromMonday: addDays(monday(), 1), toMonday: next })).status).toBe(400)
  })

  it('takes availability for today on, refuses the past, and shows a clash to the rota', async () => {
    const day = addDays(monday(), 1)
    expect((await packer.client.post(`${base}/schedule/availability`, { day: addDays(today(), -1), status: 'available' })).body.message).toBe('That day has already been and gone.')
    const said = await packer.client.post(`${base}/schedule/availability`, { day, status: 'unavailable', note: 'Away' })
    expect(said.status).toBe(200)
    const team = await manager.client.get(`${base}/schedule/team?from=${monday()}&to=${addDays(monday(), 6)}`)
    expect(team.body.alerts.map((a: { kind: string }) => a.kind)).toContain('clash')
    expect((await packer.client.post(`${base}/schedule/availability/clear`, { day })).body.cleared).toBe(true)
    // Every write is audited, so one that would change nothing is refused, not quietly accepted.
    expect((await packer.client.post(`${base}/schedule/availability/clear`, { day })).status).toBe(404)
    const far = addDays(monday(), 140)
    expect((await manager.client.post(`${base}/schedule/publish`, { from: far, to: addDays(far, 6) })).status).toBe(409)
  })

  it('saves a usual week and refuses one that names a day twice', async () => {
    const ok = await packer.client.put(`${base}/schedule/pattern`, {
      days: [
        { weekday: 1, status: 'available', startTime: '09:00' },
        { weekday: 2, status: 'unavailable' }
      ]
    })
    expect(ok.body.map((d: { weekday: number }) => d.weekday)).toEqual([1, 2])
    const twice = await packer.client.put(`${base}/schedule/pattern`, { days: [{ weekday: 1, status: 'available' }, { weekday: 1, status: null }] })
    expect(twice.body.message).toBe('That week names the same day twice.')
    const cleared = await packer.client.put(`${base}/schedule/pattern`, { days: [{ weekday: 2, status: null }] })
    expect(cleared.body.map((d: { weekday: number }) => d.weekday)).toEqual([1])
  })

  it('keeps the rota to schedule managers', async () => {
    expect((await packer.client.get(`${base}/schedule/team?from=${monday()}&to=${monday()}`)).status).toBe(403)
    expect((await packer.client.post(`${base}/schedule/shifts`, { staffId: packer.staffId, day: monday() })).status).toBe(403)
  })
})

describe('the time clock and hours', () => {
  it('clocks in and out once at a time', async () => {
    const inn = await sales.client.post(`${base}/clock/in`)
    expect(inn.status).toBe(200)
    expect(inn.body.open).not.toBeNull()
    expect((await sales.client.post(`${base}/clock/in`)).body.message).toBe('You’re already clocked in.')
    const out = await sales.client.post(`${base}/clock/out`)
    expect(out.body.open).toBeNull()
    expect((await sales.client.post(`${base}/clock/out`)).body.message).toBe('You’re not clocked in.')
    const mine = await sales.client.get(`${base}/hours/mine`)
    expect(mine.body.days).toHaveLength(1)
    expect(mine.body.periods[0].current).toBe(true)
  })

  it('counts weekly overtime over 40 hours and exports it for payroll', async () => {
    const week = peopleMondayOf(addDays(today(), -21))
    for (let i = 0; i < 5; i++) {
      const d = addDays(week, i)
      const r = await manager.client.post(`${base}/hours/entries`, { staffId: packer.staffId, clockIn: `${d}T08:00`, clockOut: `${d}T17:00`, note: 'From the paper sheet' })
      expect(r.status).toBe(200)
    }
    const range = `from=${week}&to=${addDays(week, 6)}`
    const sheet = await packer.client.get(`${base}/hours/staff/${packer.staffId}?${range}`)
    expect(sheet.body.totals).toEqual({ totalMinutes: 45 * 60, regularMinutes: 40 * 60, overtimeMinutes: 5 * 60 })
    const team = await bookkeeper.client.get(`${base}/hours/team?${range}`)
    expect(team.body.people.find((p: { staff: { id: string } }) => p.staff.id === packer.staffId).overtimeMinutes).toBe(300)

    const csv = await bookkeeper.client.get(`${base}/hours/payroll.csv?${range}`)
    expect(csv.status).toBe(200)
    expect(String(csv.headers['content-type'])).toContain('text/csv')
    const lines = String(csv.body).split('\r\n')
    expect(lines[0]).toBe('First name,Last name,Employee email,Company ID,Regular hours,Overtime hours,Total hours,Pay period start,Pay period end')
    expect(lines).toContain(`Avery,Packer,${packer.email},E-12,40.00,5.00,45.00,${week},${addDays(week, 6)}`)
    // Payroll export is the bookkeeper's and the owner's, not the manager's.
    expect((await manager.client.get(`${base}/hours/payroll.csv?${range}`)).status).toBe(403)
    const sheetCsv = await manager.client.get(`${base}/hours/staff/${packer.staffId}/timesheet.csv?${range}`)
    expect(String(sheetCsv.body)).toContain('Totals,,,,,,45.00')
  })

  it('shows everyone their own hours and nobody else’s', async () => {
    const range = `from=${addDays(today(), -30)}&to=${today()}`
    expect((await packer.client.get(`${base}/hours/staff/${manager.staffId}?${range}`)).status).toBe(403)
    expect((await packer.client.get(`${base}/hours/team?${range}`)).status).toBe(403)
    expect((await packer.client.post(`${base}/hours/entries`, { staffId: packer.staffId, clockIn: `${today()}T01:00` })).status).toBe(403)
  })

  it('refuses a clock-out before the clock-in', async () => {
    const d = addDays(today(), -3)
    const r = await manager.client.post(`${base}/hours/entries`, { staffId: sales.staffId, clockIn: `${d}T17:00`, clockOut: `${d}T09:00` })
    expect(r.body.message).toBe('Clock-out must be after clock-in.')
  })
})

describe('pay', () => {
  it('is the owner’s alone by default', async () => {
    expect((await manager.client.get(`${base}/pay`)).status).toBe(403)
    expect((await bookkeeper.client.get(`${base}/pay`)).status).toBe(403)
    const admin = await addMember(t.app, O.client, O.slug, 'admin', 'Gray Admin')
    expect((await admin.client.get(`${base}/pay`)).status).toBe(403)
    expect((await O.client.get(`${base}/pay`)).status).toBe(200)
  })

  it('costs hours at the rate in force each day, in cents', async () => {
    const week = peopleMondayOf(addDays(today(), -21))
    const set = await O.client.post(`${base}/pay/rates`, { staffId: packer.staffId, payType: 'hourly', hourlyRateCents: 1850, effectiveFrom: week })
    expect(set.status).toBe(200)
    const raise = await O.client.post(`${base}/pay/rates`, { staffId: packer.staffId, payType: 'hourly', hourlyRateCents: 2000, effectiveFrom: addDays(week, 3) })
    expect(raise.status).toBe(200)
    const cost = await O.client.get(`${base}/pay/cost?from=${week}&to=${addDays(week, 6)}`)
    const p = cost.body.people.find((x: { staffId: string }) => x.staffId === packer.staffId)
    // Three 9-hour days at $18.50 and two at $20.00.
    expect(p.wagesCents).toBe(3 * 9 * 1850 + 2 * 9 * 2000)
    // The same person and day again is an edit, not a second rate.
    const edit = await O.client.post(`${base}/pay/rates`, { staffId: packer.staffId, payType: 'hourly', hourlyRateCents: 2100, effectiveFrom: addDays(week, 3) })
    expect(edit.body.id).toBe(raise.body.id)
    expect((await O.client.post(`${base}/pay/rates`, { staffId: packer.staffId, payType: 'hourly', hourlyRateCents: 2_000_000, effectiveFrom: week })).body.message).toBe(
      'That hourly rate looks like a typo. Check it before saving.'
    )
  })

  it('takes a month’s own bonus and goes back to the usual', async () => {
    expect((await O.client.put(`${base}/pay/bonus-month`, { staffId: packer.staffId, month: '2026-13', amountCents: 100 })).body.message).toBe('Give the month as YYYY-MM.')
    expect((await O.client.put(`${base}/pay/bonus-month`, { staffId: packer.staffId, month: '2026-06', amountCents: 50000 })).status).toBe(200)
    const pay = await O.client.get(`${base}/pay`)
    expect(pay.body.people.find((p: { staff: { id: string } }) => p.staff.id === packer.staffId).bonusMonths).toEqual([
      expect.objectContaining({ month: '2026-06', amountCents: 50000 })
    ])
    expect((await O.client.put(`${base}/pay/bonus-month`, { staffId: packer.staffId, month: '2026-06', amountCents: null })).status).toBe(200)
    expect((await O.client.put(`${base}/pay/bonus-month`, { staffId: packer.staffId, month: '2026-06', amountCents: null })).status).toBe(404)
  })
})

describe('payroll sign-off', () => {
  it('is set up by the owner only', async () => {
    expect((await bookkeeper.client.get(`${base}/signoff`)).status).toBe(403)
    expect((await bookkeeper.client.put(`${base}/signoff/person`, { staffId: bookkeeper.staffId })).status).toBe(403)
  })

  it('sends a test lock that the chosen person signs with their initials', async () => {
    expect((await O.client.post(`${base}/signoff/test`)).body.message).toBe('Choose who signs off first.')
    expect((await O.client.put(`${base}/signoff/person`, { staffId: bookkeeper.staffId })).status).toBe(200)
    expect((await O.client.put(`${base}/signoff/person`, { staffId: bookkeeper.staffId })).status).toBe(409)
    expect((await O.client.post(`${base}/signoff/test`)).status).toBe(200)
    expect((await O.client.post(`${base}/signoff/test`)).body.message).toBe('A test is already waiting for them to sign.')
    const me = await bookkeeper.client.get(`${base}/me`)
    expect(me.body.lock).toMatchObject({ kind: 'test' })
    const key = me.body.lock.key
    expect((await bookkeeper.client.post(`${base}/signoff/sign`, { key, initials: 'CB', confirmed: false })).body.message).toBe('Tick the box to say payroll is done.')
    expect((await bookkeeper.client.post(`${base}/signoff/sign`, { key, initials: 'C', confirmed: true })).body.message).toBe('Sign with your initials — two to four letters.')
    expect((await bookkeeper.client.post(`${base}/signoff/sign`, { key: 'run:2000-01-01', initials: 'CB', confirmed: true })).body.message).toBe('That sign-off has changed. Look again.')
    expect((await bookkeeper.client.post(`${base}/signoff/sign`, { key, initials: 'c.b.', confirmed: true })).status).toBe(200)
    expect((await bookkeeper.client.get(`${base}/me`)).body.lock).toBeNull()
    const panel = await O.client.get(`${base}/signoff`)
    expect(panel.body.history[0]).toMatchObject({ kind: 'test', initials: 'CB', staffName: 'Casey Books' })
  })

  it('locks on a run day, and a signed period refuses changes to its hours (audited) until reopened', async () => {
    // A weekly schedule whose run day is today: a period starts today, so the last one ended yesterday.
    const t0 = today()
    const sched = await bookkeeper.client.put(`${base}/payroll/schedule`, { anchor: t0, everyDays: 7, runLagDays: 1, payLagDays: 2 })
    expect(sched.status).toBe(200)
    // Choosing somebody else and back restarts "since" today.
    await O.client.put(`${base}/signoff/person`, { staffId: null })
    await O.client.put(`${base}/signoff/person`, { staffId: bookkeeper.staffId })
    const me = await bookkeeper.client.get(`${base}/me`)
    expect(me.body.lock).toMatchObject({ kind: 'scheduled', key: `run:${t0}`, periodStart: addDays(t0, -7), periodEnd: addDays(t0, -1), daysLate: 0 })

    // Before it is signed, hours in the period can still change.
    const d = addDays(t0, -2)
    const before = await manager.client.post(`${base}/hours/entries`, { staffId: sales.staffId, clockIn: `${d}T09:00`, clockOut: `${d}T10:00` })
    expect(before.status).toBe(200)

    expect((await bookkeeper.client.post(`${base}/signoff/sign`, { key: me.body.lock.key, initials: 'CB', confirmed: true })).status).toBe(200)
    expect((await bookkeeper.client.get(`${base}/me`)).body.lock).toBeNull()

    const refused = await manager.client.post(`${base}/hours/entries`, { staffId: sales.staffId, clockIn: `${d}T11:00`, clockOut: `${d}T12:00` })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('period_signed_off')
    expect((await manager.client.delete(`${base}/hours/entries/${before.body.id}`)).status).toBe(409)
    expect((await manager.client.patch(`${base}/hours/entries/${before.body.id}`, { clockIn: `${d}T09:00`, clockOut: `${d}T11:00` })).status).toBe(409)
    const actions = await auditActions(O.orgId)
    expect(actions.filter((a) => a === 'people.hours.refused').length).toBeGreaterThanOrEqual(3)
    expect(actions).toContain('people.signoff.sign')

    const panel = await O.client.get(`${base}/signoff`)
    const signed = panel.body.history.find((h: { kind: string; closesHours: boolean }) => h.kind === 'scheduled' && h.closesHours)
    expect((await bookkeeper.client.post(`${base}/signoff/${signed.id}/reopen`)).status).toBe(403)
    expect((await O.client.post(`${base}/signoff/${signed.id}/reopen`)).status).toBe(200)
    expect((await manager.client.delete(`${base}/hours/entries/${before.body.id}`)).status).toBe(200)
    expect(await auditActions(O.orgId)).toContain('people.signoff.reopen')
  })

  it('lets the owner lift a lock without a signature', async () => {
    await O.client.post(`${base}/signoff/test`)
    expect((await bookkeeper.client.get(`${base}/me`)).body.lock).not.toBeNull()
    expect((await O.client.post(`${base}/signoff/lift`)).status).toBe(200)
    expect((await bookkeeper.client.get(`${base}/me`)).body.lock).toBeNull()
    expect((await O.client.post(`${base}/signoff/lift`)).body.message).toBe('They are not locked.')
  })
})

describe('messages', () => {
  let threadId: string

  it('lets a lead start a conversation, and only the people in it read it', async () => {
    const started = await manager.client.post(`${base}/messages`, { participantIds: [packer.staffId], body: 'Can you open on Saturday?' })
    expect(started.status).toBe(200)
    expect(started.body).toMatchObject({ kind: 'direct', displayTitle: 'Avery Packer' })
    threadId = started.body.id
    expect((await packer.client.get(`${base}/me`)).body.unread).toBe(1)
    const list = await packer.client.get(`${base}/messages`)
    expect(list.body[0]).toMatchObject({ id: threadId, unread: 1, displayTitle: 'Blake Manager' })
    expect((await sales.client.get(`${base}/messages/${threadId}`)).status).toBe(404)
    expect((await sales.client.post(`${base}/messages/${threadId}/messages`, { body: 'Let me in' })).status).toBe(404)
  })

  it('lets anyone in it reply, but not start one', async () => {
    const reply = await packer.client.post(`${base}/messages/${threadId}/messages`, { body: 'Yes, from 9.' })
    expect(reply.body.mine).toBe(true)
    expect((await packer.client.post(`${base}/messages/${threadId}/messages`, { body: '   ' })).body.message).toBe('Type something first.')
    expect((await packer.client.get(`${base}/me`)).body.unread).toBe(0)
    expect((await manager.client.get(`${base}/me`)).body.unread).toBe(1)
    await manager.client.post(`${base}/messages/${threadId}/read`)
    expect((await manager.client.get(`${base}/me`)).body.unread).toBe(0)
    expect((await packer.client.post(`${base}/messages`, { participantIds: [sales.staffId], body: 'hi' })).status).toBe(403)
    const thread = await manager.client.get(`${base}/messages/${threadId}`)
    expect(thread.body.messages.map((m: { body: string }) => m.body)).toEqual(['Can you open on Saturday?', 'Yes, from 9.'])
  })

  it('does not write what was said into the audit log', async () => {
    const c = new pg.Client({ connectionString: testOwnerUrl() })
    await c.connect()
    try {
      const r = await c.query(`select count(*)::int as n from audit_log where org_id = $1 and (before::text like '%Saturday%' or after::text like '%Saturday%')`, [O.orgId])
      expect(r.rows[0].n).toBe(0)
    } finally {
      await c.end()
    }
  })

  it('sends a message to everyone on the team, and lets people leave a conversation', async () => {
    const all = await O.client.post(`${base}/messages/broadcast`, { body: 'Stock count Friday.' })
    expect(all.status).toBe(200)
    expect(all.body.kind).toBe('broadcast')
    expect(all.body.participants.map((p: { staffId: string }) => p.staffId)).toEqual(expect.arrayContaining([packer.staffId, sales.staffId, bookkeeper.staffId]))
    expect((await sales.client.post(`${base}/messages/${all.body.id}/leave`)).status).toBe(200)
    expect((await sales.client.get(`${base}/messages/${all.body.id}`)).status).toBe(404)
  })

  it('will not add somebody from another workspace to a conversation', async () => {
    const elsewhere = await Other.client.get(`/api/o/${Other.slug}/people/me`)
    const r = await manager.client.post(`${base}/messages/${threadId}/people`, { staffIds: [elsewhere.body.me.id] })
    expect(r.status).toBe(404)
  })
})

