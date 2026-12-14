import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { streamSessions, whatnotFeePeriods, whatnotLedgerRows, type OrgTx } from '@cfo/db'
import {
  businessDateOf,
  streamAttributeRow,
  streamSortWindows,
  type StreamFeePeriod,
  type StreamRateScope,
  type StreamWindow
} from '@cfo/domain'
import type { OrgCtx } from '../../platform/orgRoute'
import { notFound } from '../../platform/errors'
import { uuidOrNil } from '../../platform/validate'
import { COST_KEYS } from '../inventory/view'

/**
 * Cost and profit never reach someone without costs.view: these keys are
 * removed from every streaming answer that could carry them.
 */
const HIDDEN = new Set<string>([
  ...COST_KEYS,
  'enteredUnitPriceCents',
  'breakCostCents',
  'giveawayCostCents',
  'cogsCents',
  'netProfitCents',
  'grossProfitCents',
  'costSource',
  'perBoxCents',
  'capitalCents',
  'wholesalePerBoxCents',
  'lots'
])

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip)
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) if (!HIDDEN.has(k)) out[k] = strip(v)
    return out
  }
  return value
}

export function costsFor<T>(ctx: Pick<OrgCtx, 'can'>, value: T): T {
  return ctx.can('costs.view') ? value : (strip(value) as T)
}

export const iso = (d: Date | string | null): string | null => (d === null ? null : d instanceof Date ? d.toISOString() : new Date(d).toISOString())

export type SessionRow = typeof streamSessions.$inferSelect

export async function requireSession(tx: OrgTx, id: string): Promise<SessionRow> {
  const [s] = await tx.select().from(streamSessions).where(eq(streamSessions.id, uuidOrNil(id)))
  if (!s) throw notFound('That show')
  return s
}

export async function loadWindows(tx: OrgTx): Promise<Array<StreamWindow & { startMs: number }>> {
  const rows = await tx
    .select({ id: streamSessions.id, title: streamSessions.title, streamDate: streamSessions.streamDate, startedAt: streamSessions.startedAt, endedAt: streamSessions.endedAt })
    .from(streamSessions)
    .orderBy(asc(streamSessions.startedAt))
  return streamSortWindows(rows.map((r) => ({ ...r, startedAt: r.startedAt.toISOString(), endedAt: iso(r.endedAt) })))
}

export async function loadFeePeriods(tx: OrgTx): Promise<StreamFeePeriod[]> {
  const rows = await tx.select().from(whatnotFeePeriods).orderBy(asc(whatnotFeePeriods.fromDate))
  return rows.map((p) => ({ ...p, scope: p.scope as StreamRateScope }))
}

/**
 * A Postgres array literal for one parameter. Only ids, dates and fixed words
 * go through here, none of which can hold a comma, quote or brace.
 */
function pgArray(values: ReadonlyArray<string | null>): string {
  return `{${values.map((v) => (v === null ? 'NULL' : v)).join(',')}}`
}

/**
 * Re-file ledger rows to their shows. With no range, every row; with a
 * range, the rows that happened in it plus any filed to `sessionIds`. Returns
 * how many rows moved.
 */
export async function reattribute(ctx: Pick<OrgCtx, 'tx' | 'org'>, scope?: { fromMs: number; toMs: number; sessionIds: string[] }): Promise<number> {
  const tx = ctx.tx
  const windows = await loadWindows(tx)
  const conds = []
  if (scope) {
    const inRange = and(gte(whatnotLedgerRows.occurredAt, new Date(scope.fromMs)), lte(whatnotLedgerRows.occurredAt, new Date(scope.toMs)))
    conds.push(scope.sessionIds.length ? or(inRange, inArray(whatnotLedgerRows.sessionId, scope.sessionIds)) : inRange)
  }
  const rows = await tx
    .select({ id: whatnotLedgerRows.id, bucket: whatnotLedgerRows.bucket, occurredAt: whatnotLedgerRows.occurredAt, sessionId: whatnotLedgerRows.sessionId, streamDate: whatnotLedgerRows.streamDate, attribution: whatnotLedgerRows.attribution })
    .from(whatnotLedgerRows)
    .where(conds.length ? and(...conds) : undefined)
  const ids: string[] = []
  const sids: Array<string | null> = []
  const dates: Array<string | null> = []
  const attrs: string[] = []
  for (const r of rows) {
    const found = streamAttributeRow(r.bucket, r.occurredAt.getTime(), windows)
    const sid = found.session?.id ?? null
    const day = found.session ? found.session.streamDate : found.attribution === 'own_day' ? businessDateOf(r.occurredAt, ctx.org.timeZone) : null
    if (sid === r.sessionId && day === r.streamDate && found.attribution === r.attribution) continue
    ids.push(r.id)
    sids.push(sid)
    dates.push(day)
    attrs.push(found.attribution)
  }
  for (let i = 0; i < ids.length; i += 2000) {
    const j = i + 2000
    await tx.execute(sql`
      update whatnot_ledger_rows r
         set session_id = v.sid, stream_date = v.d, attribution = v.a
        from unnest(${pgArray(ids.slice(i, j))}::uuid[], ${pgArray(sids.slice(i, j))}::uuid[], ${pgArray(dates.slice(i, j))}::date[], ${pgArray(attrs.slice(i, j))}::text[]) as v(id, sid, d, a)
       where r.id = v.id`)
  }
  return ids.length
}

/** Rows a show's window change could move: around both the old and the new window, plus its own. */
export function windowScope(sessionId: string, windows: Array<{ startedAt: Date | string; endedAt: Date | string | null }>): { fromMs: number; toMs: number; sessionIds: string[] } {
  const starts = windows.map((w) => new Date(w.startedAt).getTime())
  const ends = windows.map((w) => (w.endedAt ? new Date(w.endedAt).getTime() : Date.now()))
  return { fromMs: Math.min(...starts) - 60_000, toMs: Math.max(...ends) + 37 * 3600_000, sessionIds: [sessionId] }
}

/** Live and ended shows in a business-date range. */
export function sessionsBetween(from: string, to: string) {
  return and(gte(streamSessions.streamDate, from), lte(streamSessions.streamDate, to))
}

export const unattributed = and(isNull(whatnotLedgerRows.sessionId), sql`${whatnotLedgerRows.bucket} <> 'payout'`, sql`${whatnotLedgerRows.attribution} = 'unattributed'`)
