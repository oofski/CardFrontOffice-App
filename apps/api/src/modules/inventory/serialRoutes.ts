import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { invCompareSerials, invParseSerial, invProrateCents, invSerialStatusWords, invWrapLabelName } from '@cfo/domain'
import { caseLabelPrints, inventoryLots, inventoryProducts, inventorySerialEvents, inventorySerials, stockLocations } from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { StockError, stampActor } from './stock'
import { forViewer } from './view'

/**
 * CASE AND BOX NUMBERS (RM's "Find a box") and CASE LABELS.
 *
 * Every case received has a number and each box in it the case number plus
 * its place (10042-07). When stock leaves, the oldest boxes are assumed to be
 * the ones that went; Correct swaps that guess for the box that really went,
 * so the boxes on the shelf always match the units. Labels are a printable
 * sheet of case numbers; printing is recorded so a reprint is visible.
 */

const ACTOR_NAME = sql`nullif(current_setting('cfo.actor_name', true), '')`

const SERIAL_COLUMNS = {
  id: inventorySerials.id,
  serial: inventorySerials.serial,
  kind: inventorySerials.kind,
  parentId: inventorySerials.parentId,
  boxIndex: inventorySerials.boxIndex,
  productId: inventorySerials.productId,
  productName: inventoryProducts.name,
  sku: inventoryProducts.sku,
  upc: inventoryProducts.upc,
  boxesPerCase: inventoryProducts.boxesPerCase,
  lotId: inventorySerials.lotId,
  locationId: inventorySerials.locationId,
  locationName: stockLocations.name,
  status: inventorySerials.status,
  receivedAt: inventorySerials.receivedAt,
  sourceLabel: inventorySerials.sourceLabel
}

async function requireSerial(ctx: OrgCtx, id: string) {
  const [s] = await ctx.tx
    .select(SERIAL_COLUMNS)
    .from(inventorySerials)
    .innerJoin(inventoryProducts, eq(inventoryProducts.id, inventorySerials.productId))
    .leftJoin(stockLocations, eq(stockLocations.id, inventorySerials.locationId))
    .where(eq(inventorySerials.id, uuidOrNil(id)))
  if (!s) throw notFound('That box number')
  return s
}

/** Where each of these numbers last went, in words. */
async function lastEvents(ctx: OrgCtx, ids: string[]): Promise<Map<string, { kind: string; refKind: string | null; refId: string | null; refLabel: string | null }>> {
  if (!ids.length) return new Map()
  const rows = await ctx.tx
    .selectDistinctOn([inventorySerialEvents.serialId], {
      serialId: inventorySerialEvents.serialId,
      kind: inventorySerialEvents.kind,
      refKind: inventorySerialEvents.refKind,
      refId: inventorySerialEvents.refId,
      refLabel: inventorySerialEvents.refLabel
    })
    .from(inventorySerialEvents)
    .where(inArray(inventorySerialEvents.serialId, ids))
    .orderBy(inventorySerialEvents.serialId, desc(inventorySerialEvents.at), desc(inventorySerialEvents.id))
  return new Map(rows.map((r0) => [r0.serialId, { kind: r0.kind, refKind: r0.refKind, refId: r0.refId, refLabel: r0.refLabel }]))
}

async function hasChildren(ctx: OrgCtx, id: string): Promise<boolean> {
  const [c] = await ctx.tx.select({ id: inventorySerials.id }).from(inventorySerials).where(eq(inventorySerials.parentId, id)).limit(1)
  return !!c
}

async function settleParent(ctx: OrgCtx, parentId: string | null): Promise<void> {
  if (!parentId) return
  await ctx.tx.execute(sql`
    update inventory_serials p set status = case when exists (select 1 from inventory_serials c where c.parent_id = p.id and c.status = 'on_hand') then 'on_hand' else 'gone' end
     where p.id = ${parentId}`)
}

export interface LabelRow {
  serial: string
  kind: string
  productName: string
  nameLines: string[]
  sku: string
  upc: string | null
  boxes: number
  receivedAt: Date
  sourceLabel: string | null
  locationName: string | null
  printedTimes: number
  printedAt: Date | null
}

async function labelRows(ctx: OrgCtx, where: ReturnType<typeof and>): Promise<LabelRow[]> {
  const rows = await ctx.tx
    .select({ ...SERIAL_COLUMNS, printedTimes: caseLabelPrints.times, printedAt: caseLabelPrints.printedAt })
    .from(inventorySerials)
    .innerJoin(inventoryProducts, eq(inventoryProducts.id, inventorySerials.productId))
    .leftJoin(stockLocations, eq(stockLocations.id, inventorySerials.locationId))
    .leftJoin(caseLabelPrints, eq(caseLabelPrints.serial, inventorySerials.serial))
    .where(and(isNull(inventorySerials.parentId), where))
    .orderBy(desc(inventorySerials.receivedAt))
    .limit(500)
  return rows
    .map((s) => ({
      serial: s.serial,
      kind: s.kind,
      productName: s.productName,
      nameLines: invWrapLabelName(s.productName),
      sku: s.sku,
      upc: s.upc,
      boxes: s.kind === 'case' ? Math.max(1, s.boxesPerCase ?? 1) : 1,
      receivedAt: s.receivedAt,
      sourceLabel: s.sourceLabel,
      locationName: s.locationName,
      printedTimes: s.printedTimes ?? 0,
      printedAt: s.printedAt ?? null
    }))
    .sort((a, b) => invCompareSerials(a.serial, b.serial))
}

export function registerSerialRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  r.route({
    method: 'GET',
    url: '/inventory/serials',
    feature: 'inventory.catalog',
    permission: 'inventory.view',
    handler: async (ctx, req) => {
      const q = parse(z.object({ q: z.string().max(120).default(''), productId: z.string().optional(), status: z.enum(['on_hand', 'gone', 'all']).default('all') }), req.query)
      const text = q.q.trim()
      const parsed = invParseSerial(text)
      const conds = []
      if (parsed) conds.push(or(eq(inventorySerials.serial, parsed.serial), sql`${inventorySerials.serial} like ${parsed.caseSerial + '-%'}`))
      else if (text) conds.push(ilike(inventoryProducts.name, `%${text.replace(/[%_\\]/g, '')}%`))
      if (q.productId) conds.push(eq(inventorySerials.productId, uuidOrNil(q.productId)))
      if (q.status !== 'all') conds.push(eq(inventorySerials.status, q.status))
      if (!conds.length) return { serials: [] }
      const rows = await ctx.tx
        .select(SERIAL_COLUMNS)
        .from(inventorySerials)
        .innerJoin(inventoryProducts, eq(inventoryProducts.id, inventorySerials.productId))
        .leftJoin(stockLocations, eq(stockLocations.id, inventorySerials.locationId))
        .where(and(...conds))
        .orderBy(desc(inventorySerials.receivedAt))
        .limit(300)
      const last = await lastEvents(ctx, rows.map((s) => s.id))
      rows.sort((a, b) => invCompareSerials(a.serial, b.serial))
      return { serials: rows.map((s) => ({ ...s, where: invSerialStatusWords(s.status, last.get(s.id)) })) }
    }
  })

  r.route({
    method: 'GET',
    url: '/inventory/serials/:serialId',
    feature: 'inventory.catalog',
    permission: 'inventory.view',
    handler: async (ctx, req) => {
      const { serialId } = req.params as { serialId: string }
      const s = await requireSerial(ctx, serialId)
      const family = await ctx.tx
        .select(SERIAL_COLUMNS)
        .from(inventorySerials)
        .innerJoin(inventoryProducts, eq(inventoryProducts.id, inventorySerials.productId))
        .leftJoin(stockLocations, eq(stockLocations.id, inventorySerials.locationId))
        .where(or(eq(inventorySerials.parentId, s.parentId ?? s.id), eq(inventorySerials.id, s.parentId ?? s.id)))
      const last = await lastEvents(ctx, family.map((f) => f.id).concat(s.id))
      const events = await ctx.tx.select().from(inventorySerialEvents).where(eq(inventorySerialEvents.serialId, s.id)).orderBy(asc(inventorySerialEvents.at), asc(inventorySerialEvents.id))
      const [lot] = s.lotId
        ? await ctx.tx
            .select({ receivedAt: inventoryLots.receivedAt, sourceLabel: inventoryLots.sourceLabel, vendor: inventoryLots.vendor, qtyReceived: inventoryLots.qtyReceived, costReceivedCents: inventoryLots.costReceivedCents })
            .from(inventoryLots)
            .where(eq(inventoryLots.id, s.lotId))
        : []
      // Boxes of the same product that can stand in for this one in a correction.
      const swaps = await ctx.tx
        .select({ id: inventorySerials.id, serial: inventorySerials.serial, status: inventorySerials.status })
        .from(inventorySerials)
        .where(
          and(
            eq(inventorySerials.productId, s.productId),
            eq(inventorySerials.status, s.status === 'on_hand' ? 'gone' : 'on_hand'),
            sql`not exists (select 1 from inventory_serials c where c.parent_id = ${inventorySerials.id})`
          )
        )
        .orderBy(desc(inventorySerials.receivedAt))
        .limit(200)
      swaps.sort((a, b) => invCompareSerials(a.serial, b.serial))
      return forViewer(ctx, {
        serial: { ...s, where: invSerialStatusWords(s.status, last.get(s.id)) },
        parent: family.find((f) => f.id === s.parentId) ?? null,
        boxes: family
          .filter((f) => f.parentId === (s.parentId ?? s.id))
          .sort((a, b) => invCompareSerials(a.serial, b.serial))
          .map((f) => ({ ...f, where: invSerialStatusWords(f.status, last.get(f.id)) })),
        // Cost of this one serial: a whole case for a case number, one box otherwise.
        lot: lot
          ? {
              ...lot,
              unitCostCents: lot.qtyReceived
                ? invProrateCents(lot.costReceivedCents, s.kind === 'case' ? Math.max(1, s.boxesPerCase ?? 1) : 1, lot.qtyReceived)
                : 0
            }
          : null,
        events: events.map((e) => ({ id: e.id, kind: e.kind, at: e.at, refKind: e.refKind, refId: e.refId, refLabel: e.refLabel, note: e.note, actorName: e.actorName })),
        canCorrect: !(await hasChildren(ctx, s.id)),
        swaps
      })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/serials/:serialId/correct',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { serialId } = req.params as { serialId: string }
      const s = await requireSerial(ctx, serialId)
      const b = parse(z.object({ swapWithId: z.string().min(1, 'Pick the box it should swap with.'), note: z.string().trim().max(500).optional().default('') }), req.body)
      const o = await requireSerial(ctx, b.swapWithId)
      if (o.id === s.id) throw new StockError('Pick a different box.', 'same_box')
      if (o.productId !== s.productId) throw new StockError('Both boxes must be the same product.', 'different_product')
      if (o.status === s.status) throw new StockError(s.status === 'on_hand' ? 'Both boxes are on the shelf. Pick one that is recorded as gone.' : 'Both boxes are recorded as gone. Pick one on the shelf.', 'same_status')
      if ((await hasChildren(ctx, s.id)) || (await hasChildren(ctx, o.id))) throw new StockError('Correct the boxes inside a case, not the case itself.', 'is_case')
      await stampActor(ctx.tx, ctx.user.name)
      // The two swap places: status, layer and shelf.
      await ctx.tx.update(inventorySerials).set({ status: o.status, lotId: o.lotId, locationId: o.locationId }).where(eq(inventorySerials.id, s.id))
      await ctx.tx.update(inventorySerials).set({ status: s.status, lotId: s.lotId, locationId: s.locationId }).where(eq(inventorySerials.id, o.id))
      // The box now gone inherits where the other one was recorded as going (the
      // same movement), so reversing that movement later brings back the right box.
      const goneNow = s.status === 'on_hand' ? s : o
      const backNow = s.status === 'on_hand' ? o : s
      const last = (await lastEvents(ctx, [backNow.id])).get(backNow.id)
      const viaTxn = last?.refKind === 'txn' ? last : null
      const note = b.note || null
      await ctx.tx.insert(inventorySerialEvents).values([
        {
          orgId: ctx.org.id,
          serialId: goneNow.id,
          kind: 'corrected',
          refKind: viaTxn ? 'txn' : 'serial',
          refId: viaTxn ? viaTxn.refId : backNow.id,
          refLabel: last?.refLabel ?? `Went instead of ${backNow.serial}`,
          note,
          actorId: ctx.user.id,
          actorName: ACTOR_NAME
        },
        { orgId: ctx.org.id, serialId: backNow.id, kind: 'restored', refKind: 'serial', refId: goneNow.id, refLabel: `Still on the shelf; ${goneNow.serial} went instead`, note, actorId: ctx.user.id, actorName: ACTOR_NAME }
      ])
      await settleParent(ctx, s.parentId)
      if (o.parentId !== s.parentId) await settleParent(ctx, o.parentId)
      await ctx.audit({ action: 'inventory.serial.correct', entity: 'inventory_serial', entityId: s.id, before: { [s.serial]: s.status, [o.serial]: o.status }, after: { [s.serial]: o.status, [o.serial]: s.status, note } })
      return { ok: true }
    }
  })

  // Labels -------------------------------------------------------------------

  r.route({
    method: 'GET',
    url: '/inventory/labels',
    feature: 'inventory.labels',
    permission: 'inventory.view',
    handler: async (ctx, req) => {
      const q = parse(
        z.object({
          serials: z.string().max(4000).optional(),
          lotId: z.string().optional(),
          days: z.coerce.number().int().min(1).max(365).default(14),
          unprinted: z.enum(['1', '0']).optional()
        }),
        req.query
      )
      let where
      if (q.serials) {
        const list = q.serials
          .split(/[\s,]+/)
          .map((x) => invParseSerial(x)?.caseSerial)
          .filter((x): x is string => !!x)
        if (!list.length) return { labels: [] }
        where = inArray(inventorySerials.serial, [...new Set(list)].slice(0, 500))
      } else if (q.lotId) where = eq(inventorySerials.lotId, uuidOrNil(q.lotId))
      else where = sql`${inventorySerials.receivedAt} > now() - make_interval(days => ${q.days})`
      let labels = await labelRows(ctx, and(where))
      if (q.unprinted === '1') labels = labels.filter((l) => l.printedTimes === 0)
      return { labels }
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/labels/printed',
    feature: 'inventory.labels',
    permission: ['inventory.view', 'inventory.manage'],
    handler: async (ctx, req) => {
      const b = parse(z.object({ serials: z.array(z.string().max(40)).min(1).max(500) }), req.body)
      const known = await ctx.tx.select({ serial: inventorySerials.serial }).from(inventorySerials).where(and(inArray(inventorySerials.serial, b.serials), isNull(inventorySerials.parentId)))
      const list = [...new Set(known.map((k) => k.serial))]
      if (!list.length) return { printed: 0 }
      await stampActor(ctx.tx, ctx.user.name)
      await ctx.tx
        .insert(caseLabelPrints)
        .values(list.map((serial) => ({ orgId: ctx.org.id, serial, actorId: ctx.user.id, actorName: ACTOR_NAME })))
        .onConflictDoUpdate({
          target: [caseLabelPrints.orgId, caseLabelPrints.serial],
          set: { times: sql`${caseLabelPrints.times} + 1`, printedAt: sql`now()`, actorId: ctx.user.id, actorName: ACTOR_NAME }
        })
      await ctx.audit({ action: 'inventory.labels.print', entity: 'case_label', entityId: null, after: { serials: list } })
      return { printed: list.length }
    }
  })
}
