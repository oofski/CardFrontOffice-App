import type { FastifyRequest } from 'fastify'
import { and, asc, count, desc, eq, gt, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  INV_PRODUCT_CATEGORIES,
  INV_UNIT_TYPES,
  invCountUnit,
  invMatchesPriceBand,
  invNormalizeUpc,
  invProductMatches,
  invTidyCategory,
  newId
} from '@cfo/domain'
import { inventoryLots, inventoryProductImages, inventoryProducts, inventoryTransactions, type OrgTx } from '@cfo/db'
import type { OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { HttpError, badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { orgKey, sniffImage } from '../../storage'
import { fillZeroCostLayers, receiveStock, resettleProduct } from './stock'
import { forViewer, loadLocations, loadProduct, loadProducts, type ProductRow } from './view'

/**
 * THE CATALOG: products with their categories, stock units (case / box /
 * pack / single / other, with boxes per case and packs per box), SKU and
 * barcode, photos, low-stock point, default sale price and high bid.
 */

const PHOTO_MAX_BYTES = 5 * 1024 * 1024

const optText = (max: number) => z.string().trim().max(max).nullable().optional()
const cents = z.number().int().min(0).max(1_000_000_000_00)

export const productBody = z.object({
  name: z.string().trim().min(1, 'A product name is required.').max(300),
  sku: z.string().trim().max(80).optional(),
  upc: optText(48),
  category: z.string().trim().max(80).optional(),
  brand: z.string().trim().max(120).optional(),
  setName: z.string().trim().max(200).optional(),
  year: z.string().trim().max(20).optional(),
  unitType: z.enum(INV_UNIT_TYPES).optional(),
  boxesPerCase: z.number().int().min(1).max(1000).nullable().optional(),
  packsPerBox: z.number().int().min(1).max(1000).nullable().optional(),
  reorderPoint: z.number().int().min(0).max(1_000_000).optional(),
  salePriceCents: cents.nullable().optional(),
  highBidCents: cents.nullable().optional(),
  notes: optText(5000),
  serial: optText(80),
  /** Cost of one stock unit (a case, or a box): the fallback for stock with no cost, and the opening stock's cost. */
  avgCostCents: cents.optional()
})

const createBody = productBody.extend({
  opening: z
    .object({
      /** Units: boxes for a case product with boxes per case. */
      quantity: z.number().int().min(1).max(1_000_000),
      locationId: z.string().optional()
    })
    .nullable()
    .optional()
})

const listQuery = z.object({
  q: z.string().max(200).optional(),
  category: z.string().max(80).optional(),
  locationId: z.string().optional(),
  stock: z.enum(['all', 'in', 'out', 'low']).optional(),
  photo: z.enum(['all', 'with', 'without']).optional(),
  band: z.string().max(20).optional(),
  missing: z.enum(['sku', 'upc', 'either', 'both']).optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional()
})

const productAudit = (p: ProductRow | null) =>
  p && {
    name: p.name,
    sku: p.sku,
    upc: p.upc,
    category: p.category,
    brand: p.brand,
    setName: p.setName,
    year: p.year,
    unitType: p.unitType,
    boxesPerCase: p.boxesPerCase,
    packsPerBox: p.packsPerBox,
    reorderPoint: p.reorderPoint,
    salePriceCents: p.salePriceCents,
    highBidCents: p.highBidCents,
    avgCostCents: p.avgCostCents,
    notes: p.notes,
    serial: p.serial
  }

/** Things other modules hold that stop a product being deleted (an open purchase order line …). */
export type ProductDeleteGuard = (tx: OrgTx, productId: string) => Promise<string | null>
const deleteGuards: ProductDeleteGuard[] = []
export function registerProductDeleteGuard(fn: ProductDeleteGuard): void {
  if (!deleteGuards.includes(fn)) deleteGuards.push(fn)
}

async function upcHolder(tx: OrgTx, upcNorm: string | null, exceptId?: string): Promise<{ id: string; name: string } | null> {
  if (!upcNorm) return null
  const [hit] = await tx.select({ id: inventoryProducts.id, name: inventoryProducts.name }).from(inventoryProducts).where(eq(inventoryProducts.upcNorm, upcNorm))
  return hit && hit.id !== exceptId ? hit : null
}

export async function requireProduct(tx: OrgTx, id: string) {
  const [p] = await tx.select().from(inventoryProducts).where(eq(inventoryProducts.id, uuidOrNil(id)))
  if (!p) throw notFound('That product')
  return p
}

/** Product search for pickers and lists: name, SKU, barcode, category, set, year. */
export async function searchProducts(tx: OrgTx, q: z.infer<typeof listQuery>): Promise<ProductRow[]> {
  const locationId = q.locationId ? uuidOrNil(q.locationId) : null
  let rows = await loadProducts(tx, { locationId })
  const query = (q.q ?? '').trim()
  if (query) {
    const norm = invNormalizeUpc(query)
    const exact = rows.filter((p) => (norm && p.upc && invNormalizeUpc(p.upc) === norm) || p.sku.toLowerCase() === query.toLowerCase() || (p.serial && p.serial.toLowerCase() === query.toLowerCase()))
    const rest = rows.filter((p) => !exact.includes(p) && invProductMatches(query, p))
    rows = [...exact, ...rest]
  }
  if (q.category) rows = rows.filter((p) => (q.category === '__none' ? !p.category : p.category === q.category))
  if (q.stock === 'in') rows = rows.filter((p) => p.onHand > 0)
  if (q.stock === 'out') rows = rows.filter((p) => p.onHand <= 0)
  if (q.stock === 'low') rows = rows.filter((p) => p.lowStock)
  if (q.photo === 'with') rows = rows.filter((p) => p.photoCount > 0)
  if (q.photo === 'without') rows = rows.filter((p) => p.photoCount === 0)
  if (q.band) rows = rows.filter((p) => invMatchesPriceBand(p.highBidCents, q.band!))
  if (q.missing === 'sku') rows = rows.filter((p) => p.identifierGap === 'sku' || p.identifierGap === 'both')
  if (q.missing === 'upc') rows = rows.filter((p) => p.identifierGap === 'upc' || p.identifierGap === 'both')
  if (q.missing === 'either') rows = rows.filter((p) => p.identifierGap !== null)
  if (q.missing === 'both') rows = rows.filter((p) => p.identifierGap === 'both')
  return rows.slice(0, q.limit ?? 5000)
}

export function registerProductRoutes(r: OrgRouter, deps: ModuleDeps): void {
  r.route({
    method: 'GET',
    url: '/inventory/products',
    feature: 'inventory.catalog',
    permission: ['inventory.view', 'inventory.receive'],
    handler: async (ctx, req) => {
      const q = parse(listQuery, req.query)
      const rows = await searchProducts(ctx.tx, q)
      return forViewer(ctx, { products: rows, total: rows.length })
    }
  })

  r.route({
    method: 'GET',
    url: '/inventory/categories',
    feature: 'inventory.catalog',
    permission: ['inventory.view', 'inventory.receive'],
    handler: async (ctx) => {
      const used = await ctx.tx
        .select({ category: inventoryProducts.category, n: count() })
        .from(inventoryProducts)
        .groupBy(inventoryProducts.category)
        .orderBy(desc(count()))
      const inUse = used.filter((u) => u.category).map((u) => ({ name: u.category, products: Number(u.n) }))
      const names = [...new Set([...inUse.map((u) => u.name), ...INV_PRODUCT_CATEGORIES])]
      return { inUse, all: names }
    }
  })

  r.route({
    method: 'GET',
    url: '/inventory/products/:productId',
    feature: 'inventory.catalog',
    permission: ['inventory.view', 'inventory.receive'],
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const p = await loadProduct(ctx.tx, uuidOrNil(productId))
      if (!p) throw notFound('That product')
      const photos = await ctx.tx
        .select({ id: inventoryProductImages.id, position: inventoryProductImages.position })
        .from(inventoryProductImages)
        .where(eq(inventoryProductImages.productId, p.id))
        .orderBy(asc(inventoryProductImages.position), asc(inventoryProductImages.id))
      const sources = await ctx.tx
        .select({
          sourceLabel: inventoryLots.sourceLabel,
          vendor: inventoryLots.vendor,
          source: inventoryLots.source,
          quantity: sql<number>`sum(${inventoryLots.qtyRemaining})::int`,
          costRemainingCents: sql<string>`sum(${inventoryLots.costRemainingCents})::text`,
          firstAt: sql<Date>`min(${inventoryLots.receivedAt})`
        })
        .from(inventoryLots)
        .where(and(eq(inventoryLots.productId, p.id), gt(inventoryLots.qtyRemaining, 0)))
        .groupBy(inventoryLots.sourceLabel, inventoryLots.vendor, inventoryLots.source)
        .orderBy(sql`min(${inventoryLots.receivedAt})`)
      const locations = await loadLocations(ctx.tx)
      return forViewer(ctx, {
        ...p,
        photos: photos.map((ph) => ph.id),
        locations,
        sources: sources.map((s) => ({ ...s, costRemainingCents: Number(s.costRemainingCents), firstAt: new Date(s.firstAt).toISOString() }))
      })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/products',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const body = parse(createBody, req.body)
      const upcNorm = invNormalizeUpc(body.upc ?? null)
      const holder = await upcHolder(ctx.tx, upcNorm)
      if (holder) throw new HttpError(409, 'upc_taken', `That barcode is already on ${holder.name}.`, { productId: holder.id })
      if (body.avgCostCents !== undefined && !ctx.can('costs.view')) throw badRequest('You cannot set costs.', 'costs_hidden')
      const [p] = await ctx.tx
        .insert(inventoryProducts)
        .values({
          orgId: ctx.org.id,
          name: body.name,
          sku: body.sku ?? '',
          upc: body.upc || null,
          upcNorm,
          category: invTidyCategory(body.category),
          brand: body.brand ?? '',
          setName: body.setName ?? '',
          year: body.year ?? '',
          unitType: body.unitType ?? 'case',
          boxesPerCase: body.boxesPerCase ?? null,
          packsPerBox: body.packsPerBox ?? null,
          reorderPoint: body.reorderPoint ?? 0,
          salePriceCents: body.salePriceCents ?? null,
          highBidCents: body.highBidCents ?? null,
          highBidAt: body.highBidCents ? new Date() : null,
          avgCostCents: body.avgCostCents ?? 0,
          notes: body.notes || null,
          serial: body.serial || null,
          createdBy: ctx.user.id
        })
        .returning({ id: inventoryProducts.id })
      let opening = null
      if (body.opening) {
        opening = await receiveStock(ctx.tx, ctx.org.id, {
          productId: p!.id,
          locationId: body.opening.locationId ? uuidOrNil(body.opening.locationId) : null,
          quantity: body.opening.quantity,
          sourceKind: 'opening',
          sourceId: p!.id,
          sourceLabel: 'Opening stock',
          lotSource: 'opening',
          mintSerials: false
        })
      }
      const after = await loadProduct(ctx.tx, p!.id)
      await ctx.audit({ action: 'inventory.product.create', entity: 'inventory_product', entityId: p!.id, after: { ...productAudit(after), opening: opening && { quantity: body.opening!.quantity, locationId: opening.locationId, costCents: opening.costCents } } })
      return forViewer(ctx, after)
    }
  })

  r.route({
    method: 'PATCH',
    url: '/inventory/products/:productId',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const existing = await requireProduct(ctx.tx, productId)
      const body = parse(productBody.partial(), req.body)
      const before = await loadProduct(ctx.tx, existing.id)
      const set: Partial<typeof inventoryProducts.$inferInsert> = { updatedAt: new Date() }
      if (body.name !== undefined) set.name = body.name
      if (body.sku !== undefined) set.sku = body.sku
      if (body.upc !== undefined) {
        const upcNorm = invNormalizeUpc(body.upc ?? null)
        const holder = await upcHolder(ctx.tx, upcNorm, existing.id)
        if (holder) throw new HttpError(409, 'upc_taken', `That barcode is already on ${holder.name}.`, { productId: holder.id })
        set.upc = body.upc || null
        set.upcNorm = upcNorm
      }
      if (body.category !== undefined) set.category = invTidyCategory(body.category)
      for (const k of ['brand', 'setName', 'year'] as const) if (body[k] !== undefined) set[k] = body[k] ?? ''
      if (body.notes !== undefined) set.notes = body.notes || null
      if (body.serial !== undefined) set.serial = body.serial || null
      if (body.reorderPoint !== undefined) set.reorderPoint = body.reorderPoint
      if (body.salePriceCents !== undefined) set.salePriceCents = body.salePriceCents
      if (body.highBidCents !== undefined) {
        set.highBidCents = body.highBidCents || null
        set.highBidAt = body.highBidCents ? new Date() : null
      }
      if (body.avgCostCents !== undefined) {
        if (!ctx.can('costs.view')) throw badRequest('You cannot set costs.', 'costs_hidden')
        set.avgCostCents = body.avgCostCents
      }
      const nextUnits = {
        unitType: body.unitType ?? existing.unitType,
        boxesPerCase: body.boxesPerCase !== undefined ? body.boxesPerCase : existing.boxesPerCase,
        packsPerBox: body.packsPerBox !== undefined ? body.packsPerBox : existing.packsPerBox
      }
      const unitsChange = invCountUnit(nextUnits) !== invCountUnit(existing)
      if (unitsChange) {
        const [held] = await ctx.tx.select({ n: sql<number>`coalesce(sum(${inventoryLots.qtyRemaining}), 0)::int` }).from(inventoryLots).where(eq(inventoryLots.productId, existing.id))
        if ((held?.n ?? 0) > 0) {
          throw new HttpError(
            409,
            'units_in_use',
            `${existing.name} has stock counted in ${invCountUnit(existing) === 'box' ? 'boxes' : `${invCountUnit(existing)}s`}. Sell, move or count it to zero before changing what one unit means.`
          )
        }
      }
      set.unitType = nextUnits.unitType
      set.boxesPerCase = nextUnits.boxesPerCase
      set.packsPerBox = nextUnits.packsPerBox
      await ctx.tx.update(inventoryProducts).set(set).where(eq(inventoryProducts.id, existing.id))
      if (body.boxesPerCase !== undefined && body.boxesPerCase !== existing.boxesPerCase) await resettleProduct(ctx.tx, existing.id)
      // A cost typed while some layers carry $0.00 fills those in (it never reprices a layer bought at a real price).
      if (body.avgCostCents) await fillZeroCostLayers(ctx.tx, ctx.org.id, existing.id, body.avgCostCents)
      const after = await loadProduct(ctx.tx, existing.id)
      await ctx.audit({ action: 'inventory.product.update', entity: 'inventory_product', entityId: existing.id, before: productAudit(before), after: productAudit(after) })
      return forViewer(ctx, after)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/inventory/products/:productId',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const p = await requireProduct(ctx.tx, productId)
      for (const guard of deleteGuards) {
        const why = await guard(ctx.tx, p.id)
        if (why) throw new HttpError(409, 'in_use', why)
      }
      const before = await loadProduct(ctx.tx, p.id)
      const images = await ctx.tx.select({ key: inventoryProductImages.storageKey }).from(inventoryProductImages).where(eq(inventoryProductImages.productId, p.id))
      const [moves] = await ctx.tx.select({ n: count() }).from(inventoryTransactions).where(eq(inventoryTransactions.productId, p.id))
      await ctx.tx.delete(inventoryProducts).where(eq(inventoryProducts.id, p.id))
      await ctx.audit({ action: 'inventory.product.delete', entity: 'inventory_product', entityId: p.id, before: { ...productAudit(before), onHand: before?.onHand, movements: Number(moves?.n ?? 0) } })
      for (const i of images) await deps.storage.delete(i.key).catch(() => undefined)
      return { ok: true }
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/products/:productId/recost',
    feature: 'inventory.fifo',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      if (!ctx.can('costs.view')) throw badRequest('You cannot set costs.', 'costs_hidden')
      const { productId } = req.params as { productId: string }
      const p = await requireProduct(ctx.tx, productId)
      const body = parse(z.object({ unitCostCents: cents.refine((v) => v > 0, 'Enter a cost above zero.') }), req.body)
      const before = await loadProduct(ctx.tx, p.id)
      const changed = await fillZeroCostLayers(ctx.tx, ctx.org.id, p.id, body.unitCostCents)
      const after = await loadProduct(ctx.tx, p.id)
      await ctx.audit({ action: 'inventory.product.recost', entity: 'inventory_product', entityId: p.id, before: { costCents: before?.costCents, uncostedUnits: before?.uncostedUnits }, after: { costCents: after?.costCents, uncostedUnits: after?.uncostedUnits, layers: changed, unitCostCents: body.unitCostCents } })
      return forViewer(ctx, { product: after, layers: changed })
    }
  })

  // Photos ------------------------------------------------------------------

  r.route<{ body: Buffer; contentType: string } | { error: HttpError }>({
    method: 'POST',
    url: '/inventory/products/:productId/photos',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    prepare: async (req: FastifyRequest) => {
      // Never throw here: the product is looked up first, so another workspace's id answers 404.
      try {
        if (!req.isMultipart()) return { error: badRequest('Choose an image to upload.', 'no_file') }
        const file = await req.file({ limits: { fileSize: PHOTO_MAX_BYTES, files: 1 } })
        if (!file) return { error: badRequest('Choose an image to upload.', 'no_file') }
        const body = await file.toBuffer()
        if (file.file.truncated) return { error: badRequest('That image is over 5 MB. Try a smaller one.', 'file_too_large') }
        const contentType = sniffImage(body)
        if (!contentType) return { error: badRequest('Use a PNG, JPEG or WebP image.', 'bad_image') }
        return { body, contentType }
      } catch {
        return { error: badRequest('That image is over 5 MB. Try a smaller one.', 'file_too_large') }
      }
    },
    handler: async (ctx, req, _reply, file) => {
      const { productId } = req.params as { productId: string }
      const p = await requireProduct(ctx.tx, productId)
      if ('error' in file) throw file.error
      const [last] = await ctx.tx.select({ n: sql<number>`coalesce(max(${inventoryProductImages.position}), -1)::int` }).from(inventoryProductImages).where(eq(inventoryProductImages.productId, p.id))
      const id = newId()
      const key = orgKey(ctx.org.id, 'inventory', 'products', p.id, `${id}.${file.contentType.split('/')[1]}`)
      await deps.storage.put(key, file.body, file.contentType)
      await ctx.tx.insert(inventoryProductImages).values({ id, orgId: ctx.org.id, productId: p.id, storageKey: key, contentType: file.contentType, bytes: file.body.length, position: (last?.n ?? -1) + 1, createdBy: ctx.user.id })
      await ctx.audit({ action: 'inventory.product.photo.add', entity: 'inventory_product', entityId: p.id, after: { photoId: id, bytes: file.body.length } })
      return { id }
    }
  })

  r.route({
    method: 'GET',
    url: '/inventory/products/:productId/photos/:photoId',
    feature: 'inventory.catalog',
    permission: ['inventory.view', 'inventory.receive'],
    handler: async (ctx, req, reply) => {
      const { productId, photoId } = req.params as { productId: string; photoId: string }
      const [ph] = await ctx.tx
        .select({ key: inventoryProductImages.storageKey })
        .from(inventoryProductImages)
        .where(and(eq(inventoryProductImages.id, uuidOrNil(photoId)), eq(inventoryProductImages.productId, uuidOrNil(productId))))
      if (!ph) throw notFound('That photo')
      const url = await deps.storage.signedUrl(ph.key)
      reply.header('cache-control', 'private, max-age=240')
      return reply.redirect(url, 302)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/inventory/products/:productId/photos/:photoId',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { productId, photoId } = req.params as { productId: string; photoId: string }
      const [ph] = await ctx.tx
        .select()
        .from(inventoryProductImages)
        .where(and(eq(inventoryProductImages.id, uuidOrNil(photoId)), eq(inventoryProductImages.productId, uuidOrNil(productId))))
      if (!ph) throw notFound('That photo')
      await ctx.tx.delete(inventoryProductImages).where(eq(inventoryProductImages.id, ph.id))
      await ctx.audit({ action: 'inventory.product.photo.remove', entity: 'inventory_product', entityId: ph.productId, before: { photoId: ph.id, bytes: ph.bytes } })
      await deps.storage.delete(ph.storageKey).catch(() => undefined)
      return { ok: true }
    }
  })

  /** Several products deleted at once; any that cannot go are named in `kept`. */
  r.route({
    method: 'POST',
    url: '/inventory/products-delete',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const body = parse(z.object({ ids: z.array(z.string()).min(1).max(500) }), req.body)
      const ids = [...new Set(body.ids.map(uuidOrNil))]
      const found = await ctx.tx.select({ id: inventoryProducts.id, name: inventoryProducts.name }).from(inventoryProducts).where(inArray(inventoryProducts.id, ids))
      const kept: Array<{ id: string; name: string; reason: string }> = []
      const gone: string[] = []
      for (const p of found) {
        let why: string | null = null
        for (const guard of deleteGuards) why = why ?? (await guard(ctx.tx, p.id))
        if (why) kept.push({ ...p, reason: why })
        else gone.push(p.id)
      }
      const images = gone.length ? await ctx.tx.select({ key: inventoryProductImages.storageKey }).from(inventoryProductImages).where(inArray(inventoryProductImages.productId, gone)) : []
      if (gone.length) await ctx.tx.delete(inventoryProducts).where(inArray(inventoryProducts.id, gone))
      await ctx.audit({ action: 'inventory.product.delete_many', entity: 'inventory_product', before: { products: found.filter((p) => gone.includes(p.id)) }, after: { deleted: gone.length, kept: kept.length } })
      for (const i of images) await deps.storage.delete(i.key).catch(() => undefined)
      return { deleted: gone.length, kept }
    }
  })

}
