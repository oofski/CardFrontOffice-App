import { asc, eq } from 'drizzle-orm'
import type { FastifyRequest } from 'fastify'
import { shipPackPhotos } from '@cfo/db'
import { SHIP_PHOTO_MAX_BYTES, isShipPhotoKind, newId, shipPhotoAddRefusal, shipPhotoExtension, type ShipPhotoKind } from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { HttpError, badRequest, notFound } from '../../platform/errors'
import { uuidOrNil } from '../../platform/validate'
import { orgKey, sniffImage, type Storage } from '../../storage'
import { requireShipment } from './store'

/**
 * Pack photos: one "Products" picture of everything laid out, then "Box"
 * pictures of the packed parcel. Kept in object storage under the workspace's
 * own prefix and only ever handed out as short-lived signed links.
 */

interface PhotoUpload {
  kind: ShipPhotoKind
  bytes: Buffer
  contentType: 'image/png' | 'image/jpeg' | 'image/webp'
  fileName: string
}

/**
 * Read the upload before the transaction opens. A bad upload is not thrown
 * here: the handler looks the package up first, so a package from another
 * workspace answers 404 whatever was sent.
 */
async function readPhoto(req: FastifyRequest): Promise<PhotoUpload | HttpError> {
  try {
    return await readPhotoParts(req)
  } catch (err) {
    if (err instanceof HttpError) return err
    throw err
  }
}

async function readPhotoParts(req: FastifyRequest): Promise<PhotoUpload> {
  if (!req.isMultipart()) throw badRequest('Send the photo as a file upload.', 'not_multipart')
  let kind: string | null = null
  let file: { bytes: Buffer; name: string } | null = null
  for await (const part of req.parts({ limits: { fileSize: SHIP_PHOTO_MAX_BYTES, files: 1, fields: 5 } })) {
    if (part.type === 'file') {
      const bytes = await part.toBuffer()
      if (part.file.truncated) throw badRequest('That photo is larger than 5 MB.', 'too_large')
      file = { bytes, name: (part.filename || 'photo').slice(0, 120) }
    } else if (part.fieldname === 'kind') {
      kind = String(part.value ?? '')
    }
  }
  if (!isShipPhotoKind(kind)) throw badRequest('Say whether this is the products photo or a box photo.', 'bad_kind')
  if (!file || !file.bytes.length) throw badRequest('Choose a photo.', 'no_file')
  const contentType = sniffImage(file.bytes)
  if (!contentType) throw badRequest('Photos must be JPEG, PNG or WebP.', 'bad_type')
  return { kind, bytes: file.bytes, contentType, fileName: file.name }
}

async function photoList(ctx: OrgCtx, storage: Storage, shipmentId: string) {
  const rows = await ctx.tx.select().from(shipPackPhotos).where(eq(shipPackPhotos.shipmentId, shipmentId)).orderBy(asc(shipPackPhotos.createdAt))
  return Promise.all(
    rows.map(async (p) => ({
      id: p.id,
      kind: p.kind as ShipPhotoKind,
      fileName: p.fileName,
      byteSize: p.byteSize,
      createdAt: p.createdAt.toISOString(),
      url: await storage.signedUrl(p.storageKey)
    }))
  )
}

export function registerPhotoRoutes(r: OrgRouter, storage: Storage): void {
  r.route({
    method: 'GET',
    url: '/shipping/orders/:shipmentId/photos',
    feature: 'shipping.packingBench',
    permission: 'shipping.view',
    handler: async (ctx, req) => {
      const { shipmentId } = req.params as { shipmentId: string }
      const sh = await requireShipment(ctx.tx, shipmentId)
      return { photos: await photoList(ctx, storage, sh.id), photoOverride: sh.photoOverride }
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/orders/:shipmentId/photos',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    prepare: readPhoto,
    handler: async (ctx, req, _reply, photo) => {
      const { shipmentId } = req.params as { shipmentId: string }
      const sh = await requireShipment(ctx.tx, shipmentId)
      if (photo instanceof HttpError) throw photo
      const have = { products: 0, box: 0 }
      for (const p of await ctx.tx.select({ kind: shipPackPhotos.kind }).from(shipPackPhotos).where(eq(shipPackPhotos.shipmentId, sh.id))) {
        if (p.kind === 'products') have.products++
        else have.box++
      }
      const refusal = shipPhotoAddRefusal(photo.kind, have)
      if (refusal) throw badRequest(refusal, 'photo_limit')
      const id = newId()
      const ext = shipPhotoExtension(photo.contentType)
      const key = orgKey(ctx.org.id, 'shipping', 'photos', sh.id, `${id}.${ext}`)
      await storage.put(key, photo.bytes, photo.contentType)
      const fileName = photo.kind === 'products' ? `products.${ext}` : `box-${have.box + 1}.${ext}`
      await ctx.tx.insert(shipPackPhotos).values({
        id,
        orgId: ctx.org.id,
        shipmentId: sh.id,
        kind: photo.kind,
        storageKey: key,
        contentType: photo.contentType,
        byteSize: photo.bytes.length,
        fileName,
        createdBy: ctx.user.id
      })
      await ctx.audit({ action: 'shipping.photo.add', entity: 'ship_pack_photo', entityId: id, after: { shipmentId: sh.id, kind: photo.kind, byteSize: photo.bytes.length } })
      return { photos: await photoList(ctx, storage, sh.id) }
    }
  })

  r.route({
    method: 'DELETE',
    url: '/shipping/photos/:shipPhotoId',
    feature: 'shipping.packingBench',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipPhotoId } = req.params as { shipPhotoId: string }
      const [p] = await ctx.tx.select().from(shipPackPhotos).where(eq(shipPackPhotos.id, uuidOrNil(shipPhotoId)))
      if (!p) throw notFound('That photo')
      await ctx.tx.delete(shipPackPhotos).where(eq(shipPackPhotos.id, p.id))
      await storage.delete(p.storageKey).catch(() => undefined)
      await ctx.audit({ action: 'shipping.photo.delete', entity: 'ship_pack_photo', entityId: p.id, before: { shipmentId: p.shipmentId, kind: p.kind } })
      return { photos: await photoList(ctx, storage, p.shipmentId) }
    }
  })
}
