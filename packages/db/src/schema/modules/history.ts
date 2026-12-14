import { date, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { idColumn, orgIdColumn, orgIsolation } from '../business'
import { users } from '../platform'

/**
 * HISTORY module tables.
 *
 * Who did what is read from the platform audit log (routes/org/history.ts);
 * nothing is copied here. The one thing the audit log cannot answer is how long
 * somebody was on the app, because it only sees writes. RM kept that as
 * app_activity_days and so does this: one row per person, per business day,
 * per device, holding the day's spans of real input, rewritten as they work.
 * The device is in the unique key so each row has exactly one writer.
 */
export const historyActivityDays = pgTable(
  'history_activity_days',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The business day, in the workspace's zone. */
    day: date('day', { mode: 'string' }).notNull(),
    /** A random id the browser keeps for itself; not a fingerprint. */
    device: text('device').notNull(),
    firstAt: timestamp('first_at', { withTimezone: true }).notNull(),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull(),
    /** [[firstIso, lastIso], ...] (HistorySpan[] in @cfo/domain). */
    spans: jsonb('spans').notNull().default(sql`'[]'::jsonb`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date())
  },
  (t) => [
    index('history_activity_days_org_id_idx').on(t.orgId),
    index('history_activity_days_org_day_idx').on(t.orgId, t.day),
    uniqueIndex('history_activity_days_org_user_day_device_uq').on(t.orgId, t.userId, t.day, t.device),
    orgIsolation('history_activity_days')
  ]
)

/**
 * HISTORY module tables. Every table: orgIdColumn(), an org_id index,
 * org_id in every unique key, orgIsolation('<table>'), money as bigint cents,
 * quantities as integers. List each table in HISTORY_TABLES.
 */
export const HISTORY_TABLES = ['history_activity_days'] as const
