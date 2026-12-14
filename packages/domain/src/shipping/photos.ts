/**
 * Pack photos: before a package is sealed, one picture of everything going in
 * it laid out ("Products"), then pictures of the packed box ("Box"), one per
 * parcel when a buyer's cards go in more than one. A workspace can ask for
 * them on every package; then packing without them needs a written reason.
 */

export type ShipPhotoKind = 'products' | 'box'
export const SHIP_PHOTO_KINDS: ShipPhotoKind[] = ['products', 'box']
export function isShipPhotoKind(v: unknown): v is ShipPhotoKind {
  return v === 'products' || v === 'box'
}
export const SHIP_PHOTO_STEPS: ReadonlyArray<{ kind: ShipPhotoKind; label: string; ask: string }> = [
  { kind: 'products', label: 'Products', ask: 'Lay out everything going in this package where the camera can see all of it.' },
  { kind: 'box', label: 'Box', ask: 'Now pack it, and photograph everything inside the box before it is closed.' }
]
export const SHIP_PHOTO_BOX_MAX = 20
export const SHIP_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const SHIP_PHOTO_MAX_BYTES = 5 * 1024 * 1024
export const SHIP_PHOTO_OVERRIDE_MAX = 300

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
export function shipPhotoExtension(contentType: string): string {
  return EXT[contentType] ?? 'jpg'
}

/** "package-2.jpg": the second parcel's box photo. */
export function shipBoxPhotoName(pkg: number, contentType: string): string {
  return `package-${Math.max(1, Math.floor(pkg))}.${shipPhotoExtension(contentType)}`
}

/** Why another photo of this kind cannot be added, or null. */
export function shipPhotoAddRefusal(kind: ShipPhotoKind, have: { products: number; box: number }): string | null {
  if (kind === 'products' && have.products >= 1) return 'There is already a products photo. Remove it first to take another.'
  if (kind === 'box' && have.box >= SHIP_PHOTO_BOX_MAX) return `A package can have at most ${SHIP_PHOTO_BOX_MAX} box photos.`
  return null
}

/** When photos are asked for, packing needs one of each, or a reason why not. */
export function shipPackPhotoRefusal(required: boolean, have: { products: number; box: number }, override: string | null | undefined): string | null {
  if (!required) return null
  if (have.products >= 1 && have.box >= 1) return null
  if ((override ?? '').trim()) return null
  const missing = [have.products < 1 ? 'a products photo' : null, have.box < 1 ? 'a box photo' : null].filter(Boolean).join(' and ')
  return `This package still needs ${missing}. Take it, or say why it is being packed without one.`
}
