import { and, asc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { inventoryProducts, streamItems, streamMonthCloses, streamSessions, whatnotLedgerRows, type OrgTx } from '@cfo/db'
import {
  addDays,
  businessDateOf,
  businessToday,
  isBusinessDate,
  invDescribeQty,
  streamBoxesOf,
  streamBreaksCsv,
  streamDayFigures,
  streamDefaultTitle,
  streamEffectiveFeeRates,
  streamIdentifyBreak,
  streamMonthDrift,
  streamMonthSnapshot,
  streamMonthSpan,
  streamNightEffects,
  streamPerBoxCents,
  streamReadSnapshot,
  streamScopeForBucket,
  streamSplitByBreak,
  streamSumFigures,
  type StreamBoxCost,
  type StreamBreakObservation,
  type StreamBreakSplit,
  type StreamDayFigures,
  type StreamFeePeriod
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, forbidden, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { onHandByLocation } from '../inventory/stock'
import { costsFor, loadFeePeriods, unattributed, type SessionRow } from './common'

/**
 * PROFIT: each show day's statement, profit per break and per show, the
 * per-break CSV, month close and the break planner. Revenue and fees come
 * from the Whatnot ledger; cost comes from what was broken (the stock
 * service's FIFO cost). Cost and profit are removed for anyone without
 * costs.view.
 */

const dayField = z.string().refine(isBusinessDate, 'Enter a real date.')
const rangeQuery = z.object({ from: dayField.optional(), to: dayField.optional() })

interface LedgerSlice {
  sessionId: string | null
  streamDate: string | null
  bucket: string
  amountCents: number
  breakNumber: number | null
  message: string
}

interface ItemSlice {
  sessionId: string
  kind: string
  productId: string | null
  productName: string
  breakNumber: number | null
  quantity: number
  costCents: number | null
}

export interface DayProfit {
  date: string
  titles: string[]
  sessionIds: string[]
  figures: StreamDayFigures
  breaks: StreamBreakSplit
}

async function boxCosts(tx: OrgTx): Promise<StreamBoxCost[]> {
  const rows = await tx
    .select({ name: inventoryProducts.name, unitType: inventoryProducts.unitType, boxesPerCase: inventoryProducts.boxesPerCase, avgCostCents: inventoryProducts.avgCostCents })
    .from(inventoryProducts)
    .where(and(inArray(inventoryProducts.unitType, ['case', 'box']), sql`${inventoryProducts.avgCostCents} > 0`))
  const out: StreamBoxCost[] = []
  for (const r of rows) {
    const per = streamPerBoxCents(r, r.avgCostCents)
    if (per === null) continue
    out.push({ productName: r.name, perBoxCents: per, boxesPerCase: r.unitType === 'case' ? r.boxesPerCase : null, caseCents: r.unitType === 'case' ? r.avgCostCents : null })
  }
  return out
}

function compute(date: string, rows: LedgerSlice[], items: ItemSlice[], periods: StreamFeePeriod[], boxes: StreamBoxCost[]) {
  const rated = rows.map((r) => ({ ...r, rates: streamEffectiveFeeRates(periods, date, streamScopeForBucket(r.bucket)) }))
  const figures = streamDayFigures(
    rated,
    items.map((i) => ({ kind: i.kind === 'giveaway' ? ('giveaway' as const) : ('break' as const), costCents: i.costCents }))
  )
  const breaks = streamSplitByBreak(
    rated.filter((r) => r.bucket === 'sale').map((r) => ({ breakNumber: r.breakNumber, netCents: r.amountCents, rates: r.rates, message: r.message })),
    items.filter((i) => i.costCents !== null).map((i) => ({ breakNumber: i.breakNumber, costCents: i.costCents!, productName: i.productName })),
    boxes
  )
  return { figures, breaks }
}

/** Every show day in a range with its statement and per-break split. */
export async function profitRange(ctx: OrgCtx, from: string, to: string): Promise<{ days: DayProfit[]; sessions: SessionRow[]; items: ItemSlice[] }> {
  const tx = ctx.tx
  const sessions = await tx.select().from(streamSessions).where(and(gte(streamSessions.streamDate, from), lte(streamSessions.streamDate, to))).orderBy(asc(streamSessions.startedAt))
  const rows = await tx
    .select({ sessionId: whatnotLedgerRows.sessionId, streamDate: whatnotLedgerRows.streamDate, bucket: whatnotLedgerRows.bucket, amountCents: whatnotLedgerRows.amountCents, breakNumber: whatnotLedgerRows.breakNumber, message: whatnotLedgerRows.message })
    .from(whatnotLedgerRows)
    .where(and(gte(whatnotLedgerRows.streamDate, from), lte(whatnotLedgerRows.streamDate, to), ne(whatnotLedgerRows.bucket, 'payout')))
  const items = sessions.length
    ? await tx
        .select({ sessionId: streamItems.sessionId, kind: streamItems.kind, productId: streamItems.productId, productName: streamItems.productName, breakNumber: streamItems.breakNumber, quantity: streamItems.quantity, costCents: streamItems.costCents })
        .from(streamItems)
        .where(inArray(streamItems.sessionId, sessions.map((s) => s.id)))
    : []
  const periods = await loadFeePeriods(tx)
  const boxes = await boxCosts(tx)
  const dates = new Set<string>([...sessions.map((s) => s.streamDate), ...rows.map((r) => r.streamDate!).filter(Boolean)])
  const days: DayProfit[] = []
  for (const date of [...dates].sort()) {
    const ss = sessions.filter((s) => s.streamDate === date)
    const ids = new Set(ss.map((s) => s.id))
    const { figures, breaks } = compute(
      date,
      rows.filter((r) => r.streamDate === date),
      items.filter((i) => ids.has(i.sessionId)),
      periods,
      boxes
    )
    days.push({ date, titles: ss.map((s) => s.title || streamDefaultTitle(s.streamDate)), sessionIds: [...ids], figures, breaks })
  }
  return { days, sessions, items }
}

/** One show's own statement and breaks (its own rows and items only). */
export async function showProfit(ctx: OrgCtx, s: SessionRow) {
  const rows = await ctx.tx
    .select({ sessionId: whatnotLedgerRows.sessionId, streamDate: whatnotLedgerRows.streamDate, bucket: whatnotLedgerRows.bucket, amountCents: whatnotLedgerRows.amountCents, breakNumber: whatnotLedgerRows.breakNumber, message: whatnotLedgerRows.message })
    .from(whatnotLedgerRows)
    .where(and(eq(whatnotLedgerRows.sessionId, s.id), ne(whatnotLedgerRows.bucket, 'payout')))
  const items = await ctx.tx
    .select({ sessionId: streamItems.sessionId, kind: streamItems.kind, productId: streamItems.productId, productName: streamItems.productName, breakNumber: streamItems.breakNumber, quantity: streamItems.quantity, costCents: streamItems.costCents })
    .from(streamItems)
    .where(eq(streamItems.sessionId, s.id))
  const { figures, breaks } = compute(s.streamDate, rows, items, await loadFeePeriods(ctx.tx), await boxCosts(ctx.tx))
  return { figures, breaks, statedGrossCents: s.statedGrossCents, ledgerGrossCents: figures.breakSpotGrossCents + figures.productSaleGrossCents }
}

async function waitingDays(ctx: OrgCtx, from?: string, to?: string) {
  const rows = await ctx.tx.select({ occurredAt: whatnotLedgerRows.occurredAt, amountCents: whatnotLedgerRows.amountCents }).from(whatnotLedgerRows).where(unattributed)
  const by = new Map<string, { rowCount: number; cents: number }>()
  for (const r of rows) {
    const d = businessDateOf(r.occurredAt, ctx.org.timeZone)
    if ((from && d < from) || (to && d > to)) continue
    const e = by.get(d) ?? { rowCount: 0, cents: 0 }
    e.rowCount += 1
    e.cents += r.amountCents
    by.set(d, e)
  }
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, v]) => ({ date, ...v }))
}

function rangeOf(ctx: OrgCtx, q: { from?: string; to?: string }): { from: string; to: string } {
  const to = q.to ?? businessToday(ctx.org.timeZone)
  const from = q.from ?? addDays(to, -30)
  if (from > to) throw badRequest('The start date is after the end date.', 'bad_range')
  if (addDays(from, 400) < to) throw badRequest('Choose a range of at most a year.', 'bad_range')
  return { from, to }
}

async function liveSnapshot(ctx: OrgCtx, month: string) {
  const span = streamMonthSpan(month)!
  const { days } = await profitRange(ctx, span.from, span.to)
  const waiting = await waitingDays(ctx, span.from, span.to)
  return streamMonthSnapshot(
    days.map((d) => ({ date: d.date, titles: d.titles, sessionCount: d.sessionIds.length, figures: d.figures })),
    waiting,
    month
  )!
}

function needCosts(ctx: OrgCtx): void {
  if (!ctx.can('costs.view')) throw forbidden('Closing a month needs permission to see costs.', 'no_costs')
}

const monthQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month.') })

export function registerProfitRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/streaming/profit',
    feature: 'streaming.breakProfit',
    permission: 'finance.view',
    handler: async (ctx, req) => {
      const range = rangeOf(ctx, parse(rangeQuery, req.query))
      const { days } = await profitRange(ctx, range.from, range.to)
      const waiting = await waitingDays(ctx, range.from, range.to)
      return costsFor(ctx, {
        ...range,
        days,
        totals: streamSumFigures(days.map((d) => d.figures)),
        waiting: { rowCount: waiting.reduce((s, w) => s + w.rowCount, 0), cents: waiting.reduce((s, w) => s + w.cents, 0), days: waiting },
        canSeeCosts: ctx.can('costs.view')
      })
    }
  })

  r.route({
    method: 'GET',
    url: '/streaming/profit/breaks.csv',
    feature: 'streaming.breakProfit',
    permission: 'finance.view',
    handler: async (ctx, req, reply) => {
      const range = rangeOf(ctx, parse(rangeQuery, req.query))
      const { days } = await profitRange(ctx, range.from, range.to)
      const csv = streamBreaksCsv(days.map((d) => ({ date: d.date, titles: d.titles, rows: d.breaks.rows })), ctx.can('costs.view'))
      void reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="breaks-${range.from}-to-${range.to}.csv"`)
      return csv
    }
  })

  // ----- Month close -----

  r.route({
    method: 'GET',
    url: '/streaming/month-closes',
    feature: 'finance.monthClose',
    permission: 'finance.view',
    handler: async (ctx, req) => {
      needCosts(ctx)
      const { month } = parse(monthQuery, req.query)
      const live = await liveSnapshot(ctx, month)
      const [close] = await ctx.tx.select().from(streamMonthCloses).where(eq(streamMonthCloses.month, month))
      const saved = close ? streamReadSnapshot(close.snapshot) : null
      const recent = await ctx.tx
        .select({ id: streamMonthCloses.id, month: streamMonthCloses.month, state: streamMonthCloses.state, netProfitCents: streamMonthCloses.netProfitCents, closedAt: streamMonthCloses.closedAt, closedByName: streamMonthCloses.closedByName })
        .from(streamMonthCloses)
        .orderBy(sql`${streamMonthCloses.month} desc`)
        .limit(24)
      return {
        month,
        live,
        close: close ? { id: close.id, state: close.state, closedAt: close.closedAt, closedByName: close.closedByName, reopenedAt: close.reopenedAt, reopenedByName: close.reopenedByName, reopenReason: close.reopenReason, history: close.history, snapshot: saved } : null,
        drift: close && close.state === 'closed' && saved ? streamMonthDrift(saved, live) : null,
        recent
      }
    }
  })

  r.route({
    method: 'POST',
    url: '/streaming/month-closes',
    feature: 'finance.monthClose',
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      needCosts(ctx)
      const { month } = parse(monthQuery, req.body)
      const span = streamMonthSpan(month)!
      if (span.to >= businessToday(ctx.org.timeZone)) throw badRequest('A month can be closed once it is over.', 'month_open')
      const snap = await liveSnapshot(ctx, month)
      const [before] = await ctx.tx.select().from(streamMonthCloses).where(eq(streamMonthCloses.month, month))
      if (before?.state === 'closed') throw conflict('That month is already closed.', 'already_closed')
      const now = new Date()
      const entry = { action: 'closed', at: now.toISOString(), by: ctx.user.name, netProfitCents: snap.totals.netProfitCents }
      const values = { snapshot: snap, state: 'closed', netProfitCents: snap.totals.netProfitCents, revenueCents: snap.totals.revenueCents, closedAt: now, closedBy: ctx.user.id, closedByName: ctx.user.name, updatedAt: now }
      const [row] = before
        ? await ctx.tx
            .update(streamMonthCloses)
            .set({ ...values, history: [...((before.history as unknown[]) ?? []), entry] })
            .where(eq(streamMonthCloses.id, before.id))
            .returning()
        : await ctx.tx.insert(streamMonthCloses).values({ orgId: ctx.org.id, month, ...values, history: [entry] }).returning()
      await ctx.audit({ action: 'streaming.month.close', entity: 'stream_month_close', entityId: row!.id, before: before ?? null, after: { month, state: 'closed', netProfitCents: snap.totals.netProfitCents } })
      return { id: row!.id, month, state: 'closed' }
    }
  })

  r.route({
    method: 'POST',
    url: '/streaming/month-closes/:closeId/reopen',
    feature: 'finance.monthClose',
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      const [before] = await ctx.tx.select().from(streamMonthCloses).where(eq(streamMonthCloses.id, uuidOrNil((req.params as { closeId: string }).closeId)))
      if (!before) throw notFound('That month close')
      needCosts(ctx)
      const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Say why the month is being reopened.').max(300) }), req.body)
      if (before.state !== 'closed') throw conflict('That month is not closed.', 'not_closed')
      const now = new Date()
      const entry = { action: 'reopened', at: now.toISOString(), by: ctx.user.name, netProfitCents: before.netProfitCents, reason }
      const [row] = await ctx.tx
        .update(streamMonthCloses)
        .set({ state: 'reopened', reopenedAt: now, reopenedByName: ctx.user.name, reopenReason: reason, history: [...((before.history as unknown[]) ?? []), entry], updatedAt: now })
        .where(eq(streamMonthCloses.id, before.id))
        .returning()
      await ctx.audit({ action: 'streaming.month.reopen', entity: 'stream_month_close', entityId: before.id, before: { state: before.state }, after: { state: row!.state, reason } })
      return { id: row!.id, state: row!.state }
    }
  })

  // ----- The break planner -----

  r.route({
    method: 'GET',
    url: '/streaming/planner',
    feature: 'streaming.planner',
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      if (!ctx.can('costs.view')) throw forbidden('The planner needs permission to see costs.', 'no_costs')
      const q = parse(rangeQuery, req.query)
      const to = q.to ?? businessToday(ctx.org.timeZone)
      const from = q.from ?? addDays(to, -180)
      const { days, items } = await profitRange(ctx, from, to)
      const catalog = await ctx.tx
        .select({ id: inventoryProducts.id, name: inventoryProducts.name, category: inventoryProducts.category, unitType: inventoryProducts.unitType, boxesPerCase: inventoryProducts.boxesPerCase, packsPerBox: inventoryProducts.packsPerBox, avgCostCents: inventoryProducts.avgCostCents })
        .from(inventoryProducts)
        .where(inArray(inventoryProducts.unitType, ['case', 'box']))
      const shelf = await onHandByLocation(ctx.tx, catalog.map((c) => c.id))
      const onHand = new Map<string, number>()
      for (const [pid, locs] of shelf) onHand.set(pid, [...locs.values()].reduce((s, l) => s + l.quantity, 0))
      const tie = (ids: string[]): string | null => {
        const held = ids.filter((id) => (onHand.get(id) ?? 0) > 0)
        return held.length === 1 ? held[0]! : null
      }
      const identity = { entered: 0, title: 0, combined: 0, ambiguous: 0, unmatched: 0 }
      const observed = new Map<string, StreamBreakObservation[]>()
      const everything: StreamBreakObservation[] = []
      let boxesUnreadable = 0
      for (const d of days) {
        const sessionSet = new Set(d.sessionIds)
        for (const b of d.breaks.rows) {
          if (b.breakNumber === null || b.netCents <= 0) continue
          const entered = items.find((i) => sessionSet.has(i.sessionId) && i.kind === 'break' && i.breakNumber === b.breakNumber && i.productId)
          const who = streamIdentifyBreak(entered?.productId ?? null, b.title, catalog, tie)
          if (who.productId === null) {
            identity[who.reason] += 1
            continue
          }
          identity[who.source] += 1
          let boxes = b.boxes
          if ((boxes === null || !Number.isInteger(boxes)) && entered) {
            const p = catalog.find((c) => c.id === entered.productId)
            const q2 = items.filter((i) => sessionSet.has(i.sessionId) && i.kind === 'break' && i.breakNumber === b.breakNumber && i.productId === entered.productId).reduce((s, i) => s + i.quantity, 0)
            boxes = p ? streamBoxesOf(p, q2) : null
          }
          if (boxes === null || !Number.isInteger(boxes) || boxes < 1) {
            boxesUnreadable += 1
            continue
          }
          const o = { day: d.date, boxes, netCents: b.netCents }
          everything.push(o)
          observed.set(who.productId, [...(observed.get(who.productId) ?? []), o])
        }
      }
      const shown = new Set<string>(observed.keys())
      for (const [pid, n] of onHand) if (n > 0) shown.add(pid)
      const products = [...shown]
        .map((pid) => {
          const p = catalog.find((c) => c.id === pid)
          if (!p) return null
          const units = onHand.get(pid) ?? 0
          return {
            productId: pid,
            productName: p.name,
            category: p.category ?? '',
            observations: observed.get(pid) ?? [],
            boxesAvailable: streamBoxesOf(p, units) ?? 0,
            describeOnHand: units > 0 ? invDescribeQty(p, units) : 'none on hand',
            perBoxCents: streamPerBoxCents(p, p.avgCostCents)
          }
        })
        .filter((p): p is NonNullable<typeof p> => p !== null)
        .sort((a, b) => {
          const rank = (x: typeof a): number => (x.observations.length && x.boxesAvailable ? 0 : x.boxesAvailable ? 1 : 2)
          return rank(a) - rank(b) || b.boxesAvailable - a.boxesAvailable || b.observations.length - a.observations.length
        })
      return { from, to, products, nights: streamNightEffects(everything), identity, boxesUnreadable }
    }
  })
}

