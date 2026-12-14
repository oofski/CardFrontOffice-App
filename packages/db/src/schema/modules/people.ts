import { sql } from 'drizzle-orm'
import { bigint, boolean, check, date, foreignKey, index, integer, pgTable, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core'
import { idColumn, orgIdColumn, orgIsolation, timestampColumns } from '../business'
import { members, users } from '../platform'

/**
 * PEOPLE module tables: the team roster, the schedule, the time clock, pay,
 * payroll sign-off and team messages.
 *
 * A staff member is a workspace member. people_staff holds what this module
 * needs to know about them (name as shown, employment details) and is linked
 * to the membership by (member_org_id, member_user_id) -> members
 * (organization_id, user_id). The database refuses a link to anybody who is
 * not a member of THIS workspace (the check pins member_org_id to org_id), and
 * when the membership ends the link is cleared but the row, and every hour and
 * shift recorded against it, stays.
 *
 * Shift and availability times are wall-clock 'HH:MM' on a business day in
 * the workspace's zone (an intention). Clock-ins are instants (a physical
 * event). Money is integer cents.
 */

/** One row per workspace: how its pay periods run and who signs payroll off. */
export const peopleSettings = pgTable(
  'people_settings',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    /** The first day of any one pay period; every other period is a whole number of periods away. */
    payrollAnchor: date('payroll_anchor', { mode: 'string' }).notNull(),
    /** Days in a pay period: 7 (weekly) or 14 (every two weeks). */
    payrollEveryDays: integer('payroll_every_days').notNull(),
    /** Days after a period ends that payroll is run. */
    payrollRunLagDays: integer('payroll_run_lag_days').notNull(),
    /** Days after a period ends that people are paid. */
    payrollPayLagDays: integer('payroll_pay_lag_days').notNull(),
    /** Who must sign off each payroll run, or null for nobody. */
    signoffStaffId: uuid('signoff_staff_id').references((): AnyPgColumn => peopleStaff.id, { onDelete: 'set null' }),
    /** The business day the sign-off person was chosen. */
    signoffSince: date('signoff_since', { mode: 'string' }),
    ...timestampColumns()
  },
  (t) => [
    index('people_settings_org_id_idx').on(t.orgId),
    uniqueIndex('people_settings_org_uq').on(t.orgId),
    check('people_settings_every_ck', sql`${t.payrollEveryDays} in (7, 14)`),
    check('people_settings_lags_ck', sql`${t.payrollRunLagDays} between 0 and 30 and ${t.payrollPayLagDays} between 0 and 30`),
    orgIsolation('people_settings')
  ]
)

/** Somebody on the team: a workspace member, and what this module records about them. */
export const peopleStaff = pgTable(
  'people_staff',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    /** The person's account. Kept after they leave the workspace, so re-adding them finds the same row. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** The membership this row stands for. Cleared (both columns) when the membership ends. */
    memberOrgId: uuid('member_org_id'),
    memberUserId: uuid('member_user_id'),
    name: text('name').notNull(),
    email: text('email').notNull().default(''),
    /** The workspace role at last sight, for grouping the rota. */
    role: text('role').notNull().default(''),
    title: text('title').notNull().default(''),
    /** The id payroll knows them by (the "Company ID" column in exports). */
    employeeCode: text('employee_code').notNull().default(''),
    startDate: date('start_date', { mode: 'string' }),
    /** The last day they worked here; pay and bonus stop after it. */
    leftOn: date('left_on', { mode: 'string' }),
    active: boolean('active').notNull().default(true),
    ...timestampColumns()
  },
  (t) => [
    index('people_staff_org_id_idx').on(t.orgId),
    uniqueIndex('people_staff_org_user_uq').on(t.orgId, t.userId),
    foreignKey({
      name: 'people_staff_member_fk',
      columns: [t.memberOrgId, t.memberUserId],
      foreignColumns: [members.organizationId, members.userId]
    }).onDelete('set null'),
    check('people_staff_member_org_ck', sql`${t.memberOrgId} is null or ${t.memberOrgId} = ${t.orgId}`),
    check('people_staff_member_user_ck', sql`${t.memberUserId} is null or ${t.memberUserId} = ${t.userId}`),
    check('people_staff_member_pair_ck', sql`(${t.memberOrgId} is null) = (${t.memberUserId} is null)`),
    orgIsolation('people_staff')
  ]
)

/** One shift: a person, a business day, and wall-clock times. One per person per day. */
export const peopleShifts = pgTable(
  'people_shifts',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => peopleStaff.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    /** 'HH:MM', or null for "on, times to be confirmed". */
    startTime: text('start_time'),
    endTime: text('end_time'),
    note: text('note').notNull().default(''),
    /** When the person could last see it. Null until published; older than updated_at after an edit. */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('people_shifts_org_id_idx').on(t.orgId, t.day),
    uniqueIndex('people_shifts_org_staff_day_uq').on(t.orgId, t.staffId, t.day),
    orgIsolation('people_shifts')
  ]
)

/** A person's answer for one day: can work, or cannot. Overrides their usual week. */
export const peopleAvailability = pgTable(
  'people_availability',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => peopleStaff.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    status: text('status').notNull(),
    startTime: text('start_time'),
    endTime: text('end_time'),
    note: text('note').notNull().default(''),
    ...timestampColumns()
  },
  (t) => [
    index('people_availability_org_id_idx').on(t.orgId, t.day),
    uniqueIndex('people_availability_org_staff_day_uq').on(t.orgId, t.staffId, t.day),
    check('people_availability_status_ck', sql`${t.status} in ('available', 'unavailable')`),
    orgIsolation('people_availability')
  ]
)

/** A person's usual week: one row per weekday they have answered (0 Sunday .. 6 Saturday). */
export const peopleAvailabilityPatterns = pgTable(
  'people_availability_patterns',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => peopleStaff.id, { onDelete: 'cascade' }),
    weekday: integer('weekday').notNull(),
    status: text('status').notNull(),
    startTime: text('start_time'),
    endTime: text('end_time'),
    note: text('note').notNull().default(''),
    ...timestampColumns()
  },
  (t) => [
    index('people_availability_patterns_org_id_idx').on(t.orgId),
    uniqueIndex('people_availability_patterns_org_staff_weekday_uq').on(t.orgId, t.staffId, t.weekday),
    check('people_availability_patterns_weekday_ck', sql`${t.weekday} between 0 and 6`),
    check('people_availability_patterns_status_ck', sql`${t.status} in ('available', 'unavailable')`),
    orgIsolation('people_availability_patterns')
  ]
)

/** One stretch of work: clocked in at an instant, out at a later one (or still open). */
export const peopleTimeEntries = pgTable(
  'people_time_entries',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => peopleStaff.id, { onDelete: 'cascade' }),
    clockIn: timestamp('clock_in', { withTimezone: true }).notNull(),
    clockOut: timestamp('clock_out', { withTimezone: true }),
    /** The business day of the clock-in, in the workspace's zone: the day the hours belong to. */
    workDay: date('work_day', { mode: 'string' }).notNull(),
    /** 'clock' (the person's own punch) or 'manual' (added by a manager). */
    source: text('source').notNull(),
    note: text('note').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('people_time_entries_org_id_idx').on(t.orgId, t.workDay),
    index('people_time_entries_org_staff_idx').on(t.orgId, t.staffId, t.clockIn),
    // Nobody is clocked in twice at once.
    uniqueIndex('people_time_entries_one_open_uq')
      .on(t.orgId, t.staffId)
      .where(sql`${t.clockOut} is null`),
    check('people_time_entries_order_ck', sql`${t.clockOut} is null or ${t.clockOut} > ${t.clockIn}`),
    check('people_time_entries_source_ck', sql`${t.source} in ('clock', 'manual')`),
    orgIsolation('people_time_entries')
  ]
)

/** What a person is paid from a day on. The newest that has started is in force. */
export const peoplePayRates = pgTable(
  'people_pay_rates',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => peopleStaff.id, { onDelete: 'cascade' }),
    payType: text('pay_type').notNull(),
    hourlyRateCents: bigint('hourly_rate_cents', { mode: 'number' }).notNull().default(0),
    monthlyBonusCents: bigint('monthly_bonus_cents', { mode: 'number' }).notNull().default(0),
    annualSalaryCents: bigint('annual_salary_cents', { mode: 'number' }).notNull().default(0),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    note: text('note').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('people_pay_rates_org_id_idx').on(t.orgId),
    uniqueIndex('people_pay_rates_org_staff_from_uq').on(t.orgId, t.staffId, t.effectiveFrom),
    check('people_pay_rates_type_ck', sql`${t.payType} in ('hourly', 'salary')`),
    check(
      'people_pay_rates_amounts_ck',
      sql`${t.hourlyRateCents} >= 0 and ${t.monthlyBonusCents} >= 0 and ${t.annualSalaryCents} >= 0`
    ),
    orgIsolation('people_pay_rates')
  ]
)

/** One month's bonus for one person, replacing their standing bonus for that month. */
export const peopleBonusMonths = pgTable(
  'people_bonus_months',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => peopleStaff.id, { onDelete: 'cascade' }),
    /** 'YYYY-MM'. */
    month: text('month').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    note: text('note').notNull().default(''),
    ...timestampColumns()
  },
  (t) => [
    index('people_bonus_months_org_id_idx').on(t.orgId),
    uniqueIndex('people_bonus_months_org_staff_month_uq').on(t.orgId, t.staffId, t.month),
    check('people_bonus_months_amount_ck', sql`${t.amountCents} >= 0`),
    orgIsolation('people_bonus_months')
  ]
)

/**
 * The payroll sign-off log. A 'scheduled' row answers one payroll run (signed
 * by the chosen person, or lifted by the owner); a 'test' row is a practice
 * lock the owner sent. A signed scheduled row closes the hours of the period
 * it paid until the owner reopens it.
 */
export const peoplePayrollSignoffs = pgTable(
  'people_payroll_signoffs',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => peopleStaff.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    runOn: date('run_on', { mode: 'string' }).notNull(),
    periodStart: date('period_start', { mode: 'string' }).notNull(),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    signedAt: timestamp('signed_at', { withTimezone: true }),
    initials: text('initials'),
    liftedAt: timestamp('lifted_at', { withTimezone: true }),
    liftedBy: uuid('lifted_by').references(() => users.id, { onDelete: 'set null' }),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }),
    reopenedBy: uuid('reopened_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('people_payroll_signoffs_org_id_idx').on(t.orgId, t.runOn),
    uniqueIndex('people_payroll_signoffs_scheduled_uq')
      .on(t.orgId, t.staffId, t.runOn)
      .where(sql`${t.kind} = 'scheduled'`),
    check('people_payroll_signoffs_kind_ck', sql`${t.kind} in ('scheduled', 'test')`),
    orgIsolation('people_payroll_signoffs')
  ]
)

/** A conversation: two people (direct), a named group, or everyone (broadcast). */
export const peopleMessageThreads = pgTable(
  'people_message_threads',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    kind: text('kind').notNull(),
    title: text('title').notNull().default(''),
    createdByStaffId: uuid('created_by_staff_id').references(() => peopleStaff.id, { onDelete: 'set null' }),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    lastMessageByStaffId: uuid('last_message_by_staff_id').references(() => peopleStaff.id, { onDelete: 'set null' }),
    lastMessage: text('last_message'),
    ...timestampColumns()
  },
  (t) => [
    index('people_message_threads_org_id_idx').on(t.orgId, t.lastMessageAt),
    check('people_message_threads_kind_ck', sql`${t.kind} in ('direct', 'group', 'broadcast')`),
    orgIsolation('people_message_threads')
  ]
)

/** Who is in a conversation, and how far they have read. */
export const peopleMessageParticipants = pgTable(
  'people_message_participants',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => peopleMessageThreads.id, { onDelete: 'cascade' }),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => peopleStaff.id, { onDelete: 'cascade' }),
    addedByStaffId: uuid('added_by_staff_id').references(() => peopleStaff.id, { onDelete: 'set null' }),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }),
    ...timestampColumns()
  },
  (t) => [
    index('people_message_participants_org_id_idx').on(t.orgId, t.staffId),
    uniqueIndex('people_message_participants_org_thread_staff_uq').on(t.orgId, t.threadId, t.staffId),
    orgIsolation('people_message_participants')
  ]
)

/** One message in a conversation. */
export const peopleMessages = pgTable(
  'people_messages',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => peopleMessageThreads.id, { onDelete: 'cascade' }),
    /** Null once the author's staff record is gone. */
    authorStaffId: uuid('author_staff_id').references(() => peopleStaff.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('people_messages_org_id_idx').on(t.orgId, t.threadId, t.createdAt), orgIsolation('people_messages')]
)

export const PEOPLE_TABLES = [
  'people_settings',
  'people_staff',
  'people_shifts',
  'people_availability',
  'people_availability_patterns',
  'people_time_entries',
  'people_pay_rates',
  'people_bonus_months',
  'people_payroll_signoffs',
  'people_message_threads',
  'people_message_participants',
  'people_messages'
] as const
