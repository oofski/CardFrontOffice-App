/**
 * Carriers, services, tracking links and payment timing for a purchase order
 * (RM's freight.ts). Tracking numbers are recognised by shape only; nothing
 * here calls a carrier.
 */

export type PoCarrier = 'fedex' | 'ups' | 'usps' | 'dhl' | 'local'

export interface PoCarrierDef {
  id: PoCarrier
  label: string
  services: readonly string[]
}

export const PO_CARRIERS: readonly PoCarrierDef[] = [
  { id: 'usps', label: 'USPS', services: ['Priority Mail Express', 'Priority Mail', 'Ground Advantage', 'First-Class Mail'] },
  {
    id: 'fedex',
    label: 'FedEx',
    services: ['SameDay', 'SameDay City', 'First Overnight', 'Priority Overnight', 'Standard Overnight', '2Day A.M.', '2Day', 'Express Saver', 'Ground', 'Home Delivery', 'Ground Economy']
  },
  {
    id: 'ups',
    label: 'UPS',
    services: ['Next Day Air Early', 'Next Day Air', 'Next Day Air Saturday', 'Next Day Air Saver', '2nd Day Air A.M.', '2nd Day Air', '2nd Day Air Saturday', '3 Day Select', 'Ground']
  },
  { id: 'dhl', label: 'DHL', services: ['Express'] },
  { id: 'local', label: 'Pickup / hand delivery', services: ['Pickup', 'Hand delivery'] }
]

export function poCarrierLabel(id: string | null | undefined): string {
  return PO_CARRIERS.find((c) => c.id === id)?.label ?? ''
}

export function poServicesFor(carrier: string | null | undefined): readonly string[] {
  return PO_CARRIERS.find((c) => c.id === carrier)?.services ?? []
}

export function poAsCarrier(v: unknown): PoCarrier | null {
  return PO_CARRIERS.some((c) => c.id === v) ? (v as PoCarrier) : null
}

/** The carrier a tracking number's shape points to, or null when it could be anyone's. */
export function poDetectCarrier(tracking: string | null | undefined): PoCarrier | null {
  const t = (tracking ?? '').replace(/[\s-]/g, '').toUpperCase()
  if (!t) return null
  if (/^1Z[0-9A-Z]{16}$/.test(t)) return 'ups'
  if (/^(94|93|92|95)\d{18,20}$/.test(t)) return 'usps'
  if (/^\d{22}$/.test(t)) return 'usps'
  if (/^\d{10}$/.test(t)) return 'dhl'
  if (/^JJ?D\d{9,}$/.test(t)) return 'dhl'
  if (/^\d{12}$/.test(t) || /^\d{15}$/.test(t)) return 'fedex'
  return null
}

/** The carrier's public tracking page, or null for a local hand-off or an unknown shape. */
export function poTrackingUrl(carrier: string | null | undefined, tracking: string | null | undefined): string | null {
  const t = (tracking ?? '').trim()
  if (!t) return null
  const id = carrier || poDetectCarrier(t)
  const n = encodeURIComponent(t)
  switch (id) {
    case 'fedex':
      return `https://www.fedex.com/fedextrack/?trknbr=${n}`
    case 'ups':
      return `https://www.ups.com/track?loc=en_US&tracknum=${n}`
    case 'usps':
      return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`
    case 'dhl':
      return `https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=${n}`
    default:
      return null
  }
}

export function poLooksLikeTracking(tracking: string | null | undefined): boolean {
  const t = (tracking ?? '').replace(/[\s-]/g, '')
  return t.length >= 8 && /^[0-9A-Za-z]+$/.test(t)
}

export type PoPaymentTiming = 'front' | 'delivery'

export const PO_PAYMENT_TIMINGS: ReadonlyArray<{ id: PoPaymentTiming; label: string; hint: string }> = [
  { id: 'front', label: 'Front', hint: 'Paid before it ships' },
  { id: 'delivery', label: 'Upon delivery', hint: 'Paid when it arrives' }
]

export function poPaymentLabel(timing: string | null | undefined): string {
  return PO_PAYMENT_TIMINGS.find((p) => p.id === timing)?.label ?? ''
}

export function poAsPaymentTiming(v: unknown): PoPaymentTiming | null {
  return v === 'front' || v === 'delivery' ? v : null
}
