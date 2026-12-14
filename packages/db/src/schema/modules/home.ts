import { boolean, date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { idColumn, orgIdColumn, orgIsolation, timestampColumns } from '../business'
import { users } from '../platform'

/**
 * HOME module tables: the three things on Home that are not a view of another
 * module (reminders, to-dos, repeating jobs), and the morning brief's
 * "closed today" record. Ported from RM's reminders, todos and recurring_tasks.
 *
 * Every table: org_id, an org_id index, org_id in every unique key, forced
 * row-level security. Business days are `date` columns in the workspace's zone.
 */

/**
 * A note somebody sends to whoever runs the workspace. One-directional: a line
 * of text, who wrote it, and whether it has been dealt with. The sender's row is
 * set null if their account goes, so what they said outlives them.
 */
export const homeReminders = pgTable(
  'home_reminders',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    body: text('body').notNull(),
    fromUserId: uuid('from_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** open | done */
    status: text('status').notNull().default('open'),
    /** Optional business day the sender is flagging it for. */
    dueDate: date('due_date', { mode: 'string' }),
    urgent: boolean('urgent').notNull().default(false),
    doneAt: timestamp('done_at', { withTimezone: true }),
    doneBy: uuid('done_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('home_reminders_org_id_idx').on(t.orgId),
    index('home_reminders_org_status_idx').on(t.orgId, t.status, t.createdAt),
    orgIsolation('home_reminders')
  ]
)

/** One line on one person's own list. Whose list is assignee_user_id; who put it there is created_by. */
export const homeTodos = pgTable(
  'home_todos',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    assigneeUserId: uuid('assignee_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    done: boolean('done').notNull().default(false),
    doneAt: timestamp('done_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('home_todos_org_id_idx').on(t.orgId),
    index('home_todos_org_assignee_idx').on(t.orgId, t.assigneeUserId, t.done, t.createdAt),
    orgIsolation('home_todos')
  ]
)

/**
 * A job on a clock. The SERIES is stored; each occurrence is derived
 * (homeRecurringDue in @cfo/domain). last_done_on records which occurrence was
 * ticked; previous_done_on is what it was before that tick, so a wrong tick can
 * be undone without guessing.
 */
export const homeRecurringTasks = pgTable(
  'home_recurring_tasks',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    assigneeUserId: uuid('assignee_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    everyDays: integer('every_days').notNull(),
    anchorDate: date('anchor_date', { mode: 'string' }).notNull(),
    leadDays: integer('lead_days').notNull().default(2),
    lastDoneOn: date('last_done_on', { mode: 'string' }),
    previousDoneOn: date('previous_done_on', { mode: 'string' }),
    lastDoneBy: uuid('last_done_by').references(() => users.id, { onDelete: 'set null' }),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestampColumns()
  },
  (t) => [
    index('home_recurring_tasks_org_id_idx').on(t.orgId),
    index('home_recurring_tasks_org_assignee_idx').on(t.orgId, t.assigneeUserId, t.active),
    orgIsolation('home_recurring_tasks')
  ]
)

/**
 * The business day each person last closed the morning brief, per workspace.
 * A reader's own bookkeeping, one row per person per kind ('brief' today; the
 * sales report will be a second kind once Sales exists).
 */
export const homeBriefSeen = pgTable(
  'home_brief_seen',
  {
    orgId: orgIdColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('brief'),
    day: date('day', { mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date())
  },
  (t) => [
    primaryKey({ name: 'home_brief_seen_pk', columns: [t.orgId, t.userId, t.kind] }),
    index('home_brief_seen_org_id_idx').on(t.orgId),
    orgIsolation('home_brief_seen')
  ]
)

/**
 * HOME module tables. Every table: orgIdColumn(), an org_id index,
 * org_id in every unique key, orgIsolation('<table>'), money as bigint cents,
 * quantities as integers. List each table in HOME_TABLES.
 */
export const HOME_TABLES = ['home_reminders', 'home_todos', 'home_recurring_tasks', 'home_brief_seen'] as const
