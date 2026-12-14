import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { shipBreaks, shipBreakTeamBags, shipShows, shipTeamSlots } from '@cfo/db'
import {
  isShipSport,
  shipAuditOneBreak,
  shipBagBlockedReason,
  shipBenchDetail,
  shipBreakSummaries,
  shipCanStartStep,
  shipCreateTeamMatcher,
  shipDeriveStage,
  shipIsBreakReady,
  shipSpotPartners,
  shipStepBlockedReason,
  shipStepViews,
  shipStepsClearedBy,
  type ShipFloor
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { parse } from '../../platform/validate'
import { activeShowOf, loadFloor, logWork, recomputeBreakStatus, requireBreak, requireSlot } from './store'

/**
 * Breaks on the bench: the three steps (sleeve, sort, bag team by team), the
 * pick list, and a lead's status, league and clear. Bagging is refused until
 * a break is sleeved and sorted; a loose card (no break) is never held up.
 */

function breakView(floor: ShipFloor, breakId: string) {
  const summary = shipBreakSummaries(floor).find((b) => b.id === breakId)
  const bench = shipBenchDetail(floor, breakId)
  if (!summary || !bench) throw notFound('That break')
  const customers = new Map(floor.customers.map((c) => [c.id, c]))
  const shipments = new Map(floor.shipments.map((s) => [s.customerId, s]))
  const slots = floor.slots.filter((s) => s.breakId === breakId)
  const partners = shipSpotPartners(slots)
  return {
    break: summary,
    bench: { ...bench, steps: shipStepViews(bench.shipGate) },
    slots: slots
      .map((s) => {
        const c = customers.get(s.customerId)
        const sh = shipments.get(s.customerId)
        return {
          id: s.id,
          teamName: s.teamName,
          customerId: s.customerId,
          shipmentId: sh?.id ?? null,
          handle: c?.handle ?? '',
          realName: c?.realName ?? '',
          isNew: c?.isNew ?? false,
          orderRef: s.orderRef,
          priceCents: s.priceCents,
          isGiveaway: s.isGiveaway,
          bagged: !!s.baggedAt,
          baggedAt: s.baggedAt,
          baggedByName: s.baggedBy ? (floor.names[s.baggedBy] ?? null) : null,
          topSleeved: !!s.topSleevedAt,
          picked: !!s.pickedAt,
          onHold: sh?.onHold ?? false,
          stage: sh ? shipDeriveStage(sh) : 'to_pick',
          spotWith: partners.get(s.id) ?? []
        }
      })
      .sort((a, b) => a.teamName.localeCompare(b.teamName) || a.handle.localeCompare(b.handle))
  }
}

/** Cards with no break, by buyer: the loose giveaways list. */
function looseCards(floor: ShipFloor, showId: string | null) {
  const customers = new Map(floor.customers.map((c) => [c.id, c]))
  const byBuyer = new Map<string, { customerId: string; handle: string; realName: string; cards: Array<{ id: string; teamName: string; isGiveaway: boolean; bagged: boolean; looseKind: string | null; priceCents: number }> }>()
  for (const s of floor.slots) {
    if (s.breakId || (showId && s.showId !== showId)) continue
    const c = customers.get(s.customerId)
    const entry = byBuyer.get(s.customerId) ?? { customerId: s.customerId, handle: c?.handle ?? '', realName: c?.realName ?? '', cards: [] }
    entry.cards.push({ id: s.id, teamName: s.teamName, isGiveaway: s.isGiveaway, bagged: !!s.baggedAt, looseKind: s.looseKind, priceCents: s.priceCents })
    byBuyer.set(s.customerId, entry)
  }
  return [...byBuyer.values()].sort((a, b) => a.handle.localeCompare(b.handle))
}

const stepBody = z.object({ step: z.enum(['sleeve', 'sort']), done: z.boolean() })
const bagBody = z.object({ slotId: z.string().optional(), teamName: z.string().max(200).optional(), bagged: z.boolean() })
const onBody = z.object({ on: z.boolean() })
const bagAllBody = z.object({ bagged: z.boolean() })
const pickBody = z.object({ picked: z.boolean() })
const breakPatch = z.object({ status: z.enum(['pending', 'picking', 'packed', 'shipped']).optional(), sport: z.enum(['nfl', 'mlb', 'nba', 'nhl', 'show']).optional() })

async function detail(ctx: OrgCtx, breakId: string) {
  return breakView(await loadFloor(ctx), breakId)
}

export function registerBreakRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/shipping/breaks',
    feature: 'shipping.pickLists',
    permission: 'shipping.view',
    handler: async (ctx, req) => {
      const q = req.query as { showId?: string; all?: string }
      const floor = await loadFloor(ctx)
      const { active } = await activeShowOf(ctx, floor.shows)
      const showId = q.all === '1' ? null : (floor.shows.find((s) => s.id === q.showId)?.id ?? active?.id ?? null)
      return { showId, breaks: shipBreakSummaries(floor, showId), loose: looseCards(floor, showId) }
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/breaks/:shipBreakId',
    feature: 'shipping.pickLists',
    permission: 'shipping.view',
    handler: async (ctx, req) => {
      const { shipBreakId } = req.params as { shipBreakId: string }
      await requireBreak(ctx.tx, shipBreakId)
      return detail(ctx, shipBreakId)
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/breaks/:shipBreakId/step',
    feature: 'shipping.pickLists',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipBreakId } = req.params as { shipBreakId: string }
      const br = await requireBreak(ctx.tx, shipBreakId)
      const body = parse(stepBody, req.body)
      const floor = await loadFloor(ctx, { showId: br.showId })
      const bench = shipBenchDetail(floor, br.id)!
      if (body.done && !shipCanStartStep(body.step, bench.state)) throw badRequest(shipStepBlockedReason(body.step, bench.state) ?? 'That step cannot be started yet.', 'step_locked')
      const now = new Date()
      const set: Partial<typeof shipBreaks.$inferInsert> =
        body.step === 'sleeve' ? { sleevedAt: body.done ? now : null, sleevedBy: body.done ? ctx.user.id : null } : { sortedAt: body.done ? now : null, sortedBy: body.done ? ctx.user.id : null }
      if (!body.done) for (const later of shipStepsClearedBy(body.step)) if (later === 'sort') Object.assign(set, { sortedAt: null, sortedBy: null })
      await ctx.tx.update(shipBreaks).set(set).where(eq(shipBreaks.id, br.id))
      if (body.done) await logWork(ctx, { kind: body.step, subjectId: br.id, showId: br.showId, breakLabel: br.breakLabel, userId: ctx.user.id })
      await ctx.audit({
        action: `shipping.break.${body.step}`,
        entity: 'ship_break',
        entityId: br.id,
        before: { sleevedAt: br.sleevedAt, sortedAt: br.sortedAt },
        after: { step: body.step, done: body.done }
      })
      return detail(ctx, br.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/breaks/:shipBreakId/bag',
    feature: 'shipping.pickLists',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipBreakId } = req.params as { shipBreakId: string }
      const br = await requireBreak(ctx.tx, shipBreakId)
      const body = parse(bagBody, req.body)
      const floor = await loadFloor(ctx, { showId: br.showId })
      if (body.bagged) {
        const blocked = shipBagBlockedReason(floor, br.id)
        if (blocked) throw badRequest(blocked, 'step_locked')
      }
      const now = body.bagged ? new Date() : null
      const by = body.bagged ? ctx.user.id : null
      if (body.slotId) {
        const slot = floor.slots.find((s) => s.id === body.slotId && s.breakId === br.id)
        if (!slot) throw badRequest('That row is no longer on this break. Reopen it and try again.', 'stale_row')
        await ctx.tx.update(shipTeamSlots).set({ baggedAt: now, baggedBy: by }).where(eq(shipTeamSlots.id, slot.id))
      } else {
        const team = (body.teamName ?? '').trim()
        if (!(br.audit as { missingTeams?: string[] } | null)?.missingTeams?.includes(team)) throw badRequest('That team is not one nobody bought in this break.', 'not_unsold')
        await ctx.tx
          .insert(shipBreakTeamBags)
          .values({ orgId: ctx.org.id, breakId: br.id, teamName: team, baggedAt: now, baggedBy: by })
          .onConflictDoUpdate({ target: [shipBreakTeamBags.orgId, shipBreakTeamBags.breakId, shipBreakTeamBags.teamName], set: { baggedAt: now, baggedBy: by } })
      }
      await recomputeBreakStatus(ctx.tx, br.id)
      if (body.bagged) await logWork(ctx, { kind: 'bag', subjectId: body.slotId ?? br.id, showId: br.showId, breakLabel: br.breakLabel, userId: ctx.user.id })
      const wasReady = shipIsBreakReady(shipBenchDetail(floor, br.id)!.state)
      const after = await detail(ctx, br.id)
      if (body.bagged && after.break.ready && !wasReady) {
        await logWork(ctx, { kind: 'break_done', subjectId: br.id, showId: br.showId, breakLabel: br.breakLabel, userId: ctx.user.id, units: after.break.totalTeams })
      }
      await ctx.audit({ action: 'shipping.break.bag', entity: 'ship_break', entityId: br.id, after: { slotId: body.slotId ?? null, teamName: body.teamName ?? null, bagged: body.bagged } })
      return after
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/breaks/:shipBreakId/bag-all',
    feature: 'shipping.pickLists',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipBreakId } = req.params as { shipBreakId: string }
      const br = await requireBreak(ctx.tx, shipBreakId)
      const body = parse(bagAllBody, req.body)
      if (body.bagged) {
        const blocked = shipBagBlockedReason(await loadFloor(ctx, { showId: br.showId }), br.id)
        if (blocked) throw badRequest(blocked, 'step_locked')
        const now = new Date()
        await ctx.tx.update(shipTeamSlots).set({ baggedAt: now, baggedBy: ctx.user.id }).where(and(eq(shipTeamSlots.breakId, br.id), isNull(shipTeamSlots.baggedAt)))
        for (const team of (br.audit as { missingTeams?: string[] } | null)?.missingTeams ?? []) {
          await ctx.tx
            .insert(shipBreakTeamBags)
            .values({ orgId: ctx.org.id, breakId: br.id, teamName: team, baggedAt: now, baggedBy: ctx.user.id })
            .onConflictDoUpdate({ target: [shipBreakTeamBags.orgId, shipBreakTeamBags.breakId, shipBreakTeamBags.teamName], set: { baggedAt: now, baggedBy: ctx.user.id } })
        }
      } else {
        // Un-bag all takes the ticks off the sold teams; the house's bags stay bagged.
        await ctx.tx.update(shipTeamSlots).set({ baggedAt: null, baggedBy: null }).where(eq(shipTeamSlots.breakId, br.id))
      }
      await recomputeBreakStatus(ctx.tx, br.id)
      await ctx.audit({ action: body.bagged ? 'shipping.break.bag_all' : 'shipping.break.unbag_all', entity: 'ship_break', entityId: br.id, before: { status: br.status }, after: { bagged: body.bagged } })
      return detail(ctx, br.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/breaks/:shipBreakId/clear',
    feature: 'shipping.pickLists',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipBreakId } = req.params as { shipBreakId: string }
      const br = await requireBreak(ctx.tx, shipBreakId)
      const bagged = await ctx.tx.select({ id: shipTeamSlots.id }).from(shipTeamSlots).where(and(eq(shipTeamSlots.breakId, br.id), isNotNull(shipTeamSlots.baggedAt)))
      await ctx.tx.update(shipTeamSlots).set({ baggedAt: null, baggedBy: null }).where(eq(shipTeamSlots.breakId, br.id))
      await ctx.tx.update(shipBreaks).set({ status: 'pending' }).where(eq(shipBreaks.id, br.id))
      await ctx.audit({ action: 'shipping.break.clear', entity: 'ship_break', entityId: br.id, before: { status: br.status, baggedCards: bagged.length }, after: { status: 'pending', baggedCards: 0 } })
      return detail(ctx, br.id)
    }
  })

  r.route({
    method: 'PATCH',
    url: '/shipping/breaks/:shipBreakId',
    feature: 'shipping.pickLists',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipBreakId } = req.params as { shipBreakId: string }
      const br = await requireBreak(ctx.tx, shipBreakId)
      const body = parse(breakPatch, req.body)
      if (body.status) await ctx.tx.update(shipBreaks).set({ status: body.status }).where(eq(shipBreaks.id, br.id))
      if (body.sport) {
        // Re-read the team names against the chosen league and re-check the slate.
        const [show] = await ctx.tx.select({ sport: shipShows.sport }).from(shipShows).where(eq(shipShows.id, br.showId))
        const sport = body.sport === 'show' ? null : body.sport
        const league = sport ?? (isShipSport(show?.sport) ? show.sport : 'nfl')
        if (!isShipSport(league)) throw badRequest('Pick a league.', 'bad_league')
        const matcher = shipCreateTeamMatcher(league)
        const slots = await ctx.tx.select().from(shipTeamSlots).where(eq(shipTeamSlots.breakId, br.id))
        for (const s of slots) {
          const canonical = matcher.canonical(s.teamName)
          if (canonical && canonical !== s.teamName) await ctx.tx.update(shipTeamSlots).set({ teamName: canonical }).where(eq(shipTeamSlots.id, s.id))
        }
        const fresh = await ctx.tx.select({ teamName: shipTeamSlots.teamName, customerId: shipTeamSlots.customerId }).from(shipTeamSlots).where(eq(shipTeamSlots.breakId, br.id))
        const audit = shipAuditOneBreak(br.breakLabel, br.breakNumber, fresh.map((s) => ({ teamName: s.teamName, handle: s.customerId })), matcher)
        await ctx.tx.update(shipBreaks).set({ sport, audit }).where(eq(shipBreaks.id, br.id))
      }
      await ctx.audit({ action: 'shipping.break.update', entity: 'ship_break', entityId: br.id, before: { status: br.status, sport: br.sport }, after: body })
      return detail(ctx, br.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/breaks/:shipBreakId/top-sleeve-all',
    feature: 'shipping.pickLists',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipBreakId } = req.params as { shipBreakId: string }
      const br = await requireBreak(ctx.tx, shipBreakId)
      const body = parse(onBody, req.body)
      await ctx.tx
        .update(shipTeamSlots)
        .set({ topSleevedAt: body.on ? new Date() : null, topSleevedBy: body.on ? ctx.user.id : null })
        .where(eq(shipTeamSlots.breakId, br.id))
      await ctx.audit({ action: 'shipping.break.top_sleeve_all', entity: 'ship_break', entityId: br.id, after: { on: body.on } })
      return detail(ctx, br.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/slots/:shipSlotId/top-sleeve',
    feature: 'shipping.pickLists',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipSlotId } = req.params as { shipSlotId: string }
      const slot = await requireSlot(ctx.tx, shipSlotId)
      const body = parse(onBody, req.body)
      await ctx.tx.update(shipTeamSlots).set({ topSleevedAt: body.on ? new Date() : null, topSleevedBy: body.on ? ctx.user.id : null }).where(eq(shipTeamSlots.id, slot.id))
      await ctx.audit({ action: 'shipping.slot.top_sleeve', entity: 'ship_team_slot', entityId: slot.id, before: { topSleeved: !!slot.topSleevedAt }, after: { topSleeved: body.on } })
      return { ok: true }
    }
  })

  /** Tick a card as found and bagged: a loose giveaway, or one card of a break's pick list. */
  r.route({
    method: 'POST',
    url: '/shipping/slots/:shipSlotId/bag',
    feature: 'shipping.pickLists',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipSlotId } = req.params as { shipSlotId: string }
      const slot = await requireSlot(ctx.tx, shipSlotId)
      const body = parse(bagAllBody, req.body)
      if (body.bagged && slot.breakId) {
        const blocked = shipBagBlockedReason(await loadFloor(ctx, { showId: slot.showId }), slot.breakId)
        if (blocked) throw badRequest(blocked, 'step_locked')
      }
      await ctx.tx.update(shipTeamSlots).set({ baggedAt: body.bagged ? new Date() : null, baggedBy: body.bagged ? ctx.user.id : null }).where(eq(shipTeamSlots.id, slot.id))
      await recomputeBreakStatus(ctx.tx, slot.breakId)
      if (body.bagged) await logWork(ctx, { kind: 'bag', subjectId: slot.id, showId: slot.showId, breakLabel: slot.breakLabel, userId: ctx.user.id })
      await ctx.audit({ action: 'shipping.slot.bag', entity: 'ship_team_slot', entityId: slot.id, before: { bagged: !!slot.baggedAt }, after: { bagged: body.bagged } })
      return { ok: true }
    }
  })

  /** Tick a card as gathered into the buyer's package (step 4). */
  r.route({
    method: 'POST',
    url: '/shipping/slots/:shipSlotId/pick',
    feature: 'shipping.pickLists',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipSlotId } = req.params as { shipSlotId: string }
      const slot = await requireSlot(ctx.tx, shipSlotId)
      const body = parse(pickBody, req.body)
      if (body.picked && slot.breakId) {
        const blocked = shipBagBlockedReason(await loadFloor(ctx, { showId: slot.showId }), slot.breakId)
        if (blocked) throw badRequest(blocked, 'step_locked')
      }
      await ctx.tx.update(shipTeamSlots).set({ pickedAt: body.picked ? new Date() : null, pickedBy: body.picked ? ctx.user.id : null }).where(eq(shipTeamSlots.id, slot.id))
      await ctx.audit({ action: 'shipping.slot.pick', entity: 'ship_team_slot', entityId: slot.id, before: { picked: !!slot.pickedAt }, after: { picked: body.picked } })
      return { ok: true }
    }
  })
}

export async function breakIdsOf(ctx: OrgCtx, customerId: string): Promise<string[]> {
  const rows = await ctx.tx.select({ breakId: shipTeamSlots.breakId }).from(shipTeamSlots).where(eq(shipTeamSlots.customerId, customerId))
  return [...new Set(rows.map((r) => r.breakId).filter((b): b is string => !!b))]
}

