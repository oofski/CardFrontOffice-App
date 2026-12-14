import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { invBoxesPerCase, invFormatBoxSerial, formatSeriesNumber } from '@cfo/domain'
import { inventorySerialEvents, inventorySerials, nextNumber, type OrgTx } from '@cfo/db'

/**
 * BOX AND CASE NUMBERS ON THE SHELF (RM's db/serials.ts).
 *
 * A receipt numbers what arrived: one number per whole case and one per box in
 * it (10042-01 …), or one per box for a box product. A departure marks the
 * oldest unsold numbers of the layers it took as gone, with an event saying
 * where they went. Numbers are a trail, not the stock: every helper here runs
 * inside a savepoint, and a failure is swallowed so it can never stop stock
 * from moving (RM's rule).
 */

const ACTOR = sql`nullif(current_setting('app.user_id', true), '')::uuid`
const ACTOR_NAME = sql`nullif(current_setting('cfo.actor_name', true), '')`

async function quietly<T>(tx: OrgTx, fn: (sp: OrgTx) => Promise<T>, fallback: T): Promise<T> {
  try {
    return await tx.transaction(async (sp) => fn(sp as unknown as OrgTx))
  } catch {
    return fallback
  }
}

export interface SerialProduct {
  unitType: string
  boxesPerCase: number | null
}

/** Number the units a receipt layer brought in. Returns the case (or box) numbers minted. */
export async function mintSerialsForLot(
  tx: OrgTx,
  orgId: string,
  args: { lotId: string; productId: string; product: SerialProduct; locationId: string; units: number; looseUnits: number; receivedAt: Date; label: string | null }
): Promise<string[]> {
  const { product } = args
  if (product.unitType !== 'case' && product.unitType !== 'box') return []
  return quietly(
    tx,
    async (sp) => {
      const per = invBoxesPerCase(product)
      const minted: string[] = []
      const base = { orgId, productId: args.productId, lotId: args.lotId, locationId: args.locationId, status: 'on_hand', receivedAt: args.receivedAt, sourceLabel: args.label }
      const tops = product.unitType === 'case' && per > 1 ? Math.floor((args.units - args.looseUnits) / per) : args.units
      for (let u = 0; u < tops; u++) {
        const serial = formatSeriesNumber('case_serial', await nextNumber(sp, 'case_serial'))
        const kind = product.unitType === 'case' ? 'case' : 'box'
        const [top] = await sp.insert(inventorySerials).values({ ...base, serial, kind }).returning({ id: inventorySerials.id })
        const rows = [{ orgId, serialId: top!.id, kind: 'received', refLabel: args.label }]
        if (kind === 'case' && per > 1) {
          const boxes = []
          for (let b = 1; b <= per; b++) boxes.push({ ...base, serial: invFormatBoxSerial(serial, b, per)!, kind: 'box', parentId: top!.id, boxIndex: b })
          const made = await sp.insert(inventorySerials).values(boxes).returning({ id: inventorySerials.id })
          for (const m of made) rows.push({ orgId, serialId: m.id, kind: 'received', refLabel: args.label })
        }
        await sp.insert(inventorySerialEvents).values(rows.map((r) => ({ ...r, actorId: ACTOR, actorName: ACTOR_NAME })))
        minted.push(serial)
      }
      return minted
    },
    []
  )
}

interface Leaf {
  id: string
  parentId: string | null
}

/** The on-hand leaves (boxes, or childless cases) of a layer, loose (from opened cases) first or sealed first. */
async function leavesOf(sp: OrgTx, lotId: string, units: number, loose: number | null): Promise<Leaf[]> {
  if (units < 1) return []
  const opened = sql`(s.parent_id is null or exists (select 1 from inventory_serials b where b.parent_id = s.parent_id and b.status <> 'on_hand'))`
  const pick = async (cond: ReturnType<typeof sql> | null, limit: number, not: string[]): Promise<Leaf[]> => {
    if (limit < 1) return []
    const r = await sp.execute<{ id: string; parent_id: string | null }>(sql`
      select s.id, s.parent_id from inventory_serials s
       where s.lot_id = ${lotId} and s.status = 'on_hand'
         and not exists (select 1 from inventory_serials c where c.parent_id = s.id)
         ${cond ? sql`and ${cond}` : sql``}
         ${not.length ? sql`and s.id not in (${sql.join(not.map((n) => sql`${n}`), sql`, `)})` : sql``}
       order by s.received_at asc, s.serial asc
       limit ${limit}`)
    return r.rows.map((x) => ({ id: x.id, parentId: x.parent_id }))
  }
  if (loose === null) return pick(null, units, [])
  const l = Math.max(0, Math.min(units, loose))
  const out = await pick(opened, l, [])
  out.push(...(await pick(sql`not ${opened}`, units - l, out.map((o) => o.id))))
  if (out.length < units) out.push(...(await pick(null, units - out.length, out.map((o) => o.id))))
  return out
}

async function settleParents(sp: OrgTx, parentIds: Set<string>): Promise<void> {
  for (const id of parentIds) {
    await sp.execute(sql`
      update inventory_serials p set status = case when exists (select 1 from inventory_serials c where c.parent_id = p.id and c.status = 'on_hand') then 'on_hand' else 'gone' end,
             lot_id = coalesce((select c.lot_id from inventory_serials c where c.parent_id = p.id and c.status = 'on_hand' limit 1), p.lot_id),
             location_id = coalesce((select c.location_id from inventory_serials c where c.parent_id = p.id and c.status = 'on_hand' limit 1), p.location_id)
       where p.id = ${id}`)
  }
}

/** Mark the units a departure took as gone, oldest first, with where they went. */
export async function assignSerials(
  tx: OrgTx,
  orgId: string,
  slices: Array<{ lotId: string; quantity: number; looseUnits: number | null }>,
  dest: { kind: string; txnId: string; label: string | null; note?: string | null }
): Promise<number> {
  if (!slices.length) return 0
  return quietly(
    tx,
    async (sp) => {
      let taken = 0
      const parents = new Set<string>()
      for (const s of slices) {
        const leaves = await leavesOf(sp, s.lotId, s.quantity, s.looseUnits)
        if (!leaves.length) continue
        await sp.update(inventorySerials).set({ status: 'gone' }).where(inArray(inventorySerials.id, leaves.map((l) => l.id)))
        await sp.insert(inventorySerialEvents).values(
          leaves.map((l) => ({ orgId, serialId: l.id, kind: dest.kind, refKind: 'txn', refId: dest.txnId, refLabel: dest.label, note: dest.note ?? null, actorId: ACTOR, actorName: ACTOR_NAME }))
        )
        for (const l of leaves) if (l.parentId) parents.add(l.parentId)
        taken += leaves.length
      }
      await settleParents(sp, parents)
      return taken
    },
    0
  )
}

/** Move the units a transfer took onto the layers it opened at the other shelf. */
export async function relocateSerials(
  tx: OrgTx,
  orgId: string,
  moves: Array<{ fromLotId: string; toLotId: string; toLocationId: string; quantity: number; looseUnits: number | null }>,
  txnId: string,
  label: string | null
): Promise<void> {
  await quietly(
    tx,
    async (sp) => {
      const parents = new Set<string>()
      for (const m of moves) {
        const leaves = await leavesOf(sp, m.fromLotId, m.quantity, m.looseUnits)
        if (!leaves.length) continue
        await sp.update(inventorySerials).set({ lotId: m.toLotId, locationId: m.toLocationId }).where(inArray(inventorySerials.id, leaves.map((l) => l.id)))
        await sp.insert(inventorySerialEvents).values(leaves.map((l) => ({ orgId, serialId: l.id, kind: 'moved', refKind: 'txn', refId: txnId, refLabel: label, actorId: ACTOR, actorName: ACTOR_NAME })))
        for (const l of leaves) if (l.parentId) parents.add(l.parentId)
      }
      await settleParents(sp, parents)
    },
    undefined
  )
}

/** Put back the numbers a departure marked gone (the departure was reversed). */
export async function restoreSerials(tx: OrgTx, orgId: string, txnId: string, reversalId: string): Promise<void> {
  await quietly(
    tx,
    async (sp) => {
      const r = await sp.execute<{ serial_id: string; parent_id: string | null }>(sql`
        select e.serial_id, s.parent_id from inventory_serial_events e join inventory_serials s on s.id = e.serial_id
         where e.ref_kind = 'txn' and e.ref_id = ${txnId} and e.kind <> 'received' and s.status = 'gone'`)
      if (!r.rows.length) return
      const ids = r.rows.map((x) => x.serial_id)
      await sp.update(inventorySerials).set({ status: 'on_hand' }).where(inArray(inventorySerials.id, ids))
      await sp.insert(inventorySerialEvents).values(ids.map((id) => ({ orgId, serialId: id, kind: 'restored', refKind: 'txn', refId: reversalId, refLabel: 'Movement reversed', actorId: ACTOR, actorName: ACTOR_NAME })))
      await settleParents(sp, new Set(r.rows.map((x) => x.parent_id).filter((x): x is string => !!x)))
    },
    undefined
  )
}

/** A receipt undone: the numbers it minted never arrived. Only those still on the shelf go. */
export async function dropLotSerials(tx: OrgTx, lotId: string): Promise<void> {
  await quietly(
    tx,
    async (sp) => {
      await sp.delete(inventorySerials).where(and(eq(inventorySerials.lotId, lotId), eq(inventorySerials.status, 'on_hand')))
    },
    undefined
  )
}

/** The numbers on a layer, for the product panel and labels. */
export async function serialsOnLot(tx: OrgTx, lotId: string): Promise<Array<{ serial: string; kind: string; status: string }>> {
  return tx
    .select({ serial: inventorySerials.serial, kind: inventorySerials.kind, status: inventorySerials.status })
    .from(inventorySerials)
    .where(eq(inventorySerials.lotId, lotId))
    .orderBy(asc(inventorySerials.serial))
}
