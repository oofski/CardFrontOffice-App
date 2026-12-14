import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { PoAging, PoColumn, PoPaidEntry, PoStatus, PoWaitSummary, PoLabelPage } from '@cfo/domain'
import { api, orgApi } from '../../lib/api'
import { useWorkspace } from '../../lib/session'

/** What the purchasing routes answer. Money fields are absent for people without costs.view. */

export interface OrderRow {
  id: string
  number: string
  displayNumber: string
  orderKind: 'stock' | 'drop' | 'mixed'
  status: PoStatus
  column: PoColumn
  supplier: { id: string; name: string } | null
  destination: string
  orderedAt: string
  orderedDay: string
  paidAt: string | null
  receivedAt: string | null
  cancelledAt: string | null
  totalCents?: number
  paidCents?: number
  owedCents?: number
  lineCount: number
  pendingPriceCount: number
  products: string[]
  progress: { ordered: number; received: number; percent: number; state: 'none' | 'partial' | 'complete' | 'over'; summary: string }
  ageDays: number | null
  ageTone: 'fresh' | 'due' | 'late' | null
  parcelCount: number
  paymentTiming: string | null
  paymentLabel: string
  buyerLabel: boolean
  fold: PoWaitSummary
}

export interface Board {
  orders: OrderRow[]
  figures: { openCount: number; owedCount: number; owedCents?: number }
  aging: PoAging
}

export interface LineView {
  id: string
  productId: string
  productName: string
  sku: string
  unitType: string
  boxesPerCase: number | null
  quantity: number
  looseUnits: number | null
  qtyText: string
  unitPriceCents?: number
  pricePending: boolean
  lineTotalCents?: number
  qtyReceived: number
  receivedText: string
  outstanding: number
  outstandingText: string
  drop: boolean
  dropContactId: string | null
  locationId: string | null
  destination: string
  hasReceipts: boolean
}

export interface ParcelView {
  id: string
  trackingNumber: string | null
  carrier: string | null
  carrierLabel: string
  service: string | null
  labelCostCents?: number | null
  trackingUrl: string | null
}

export interface OrderDetail extends OrderRow {
  notes: string | null
  shippingCostCents?: number | null
  locationId: string | null
  dropContactId: string | null
  buyerLabelAt: string | null
  buyerLabelBy: string | null
  supplierContact: { id: string; name: string; email: string | null; phone: string | null; addressLines: string[] } | null
  shipTo: { kind: 'customer' | 'location'; name: string; addressLines: string[] }
  money?: { goodsCents: number; shippingCents: number | null; adjustmentsCents: number; totalCents: number; paidCents: number; owedCents: number; splitLabel: string | null }
  lines: LineView[]
  receipts: Array<{ id: string; lineId: string; productName: string; quantity: number; qtyText: string; costCents?: number; location: string; serials: string[]; at: string }>
  adjustments?: Array<{ id: string; amountCents: number; note: string | null; lineId: string | null; on: string | null; at: string }>
  payments?: Array<{ id: string; amountCents: number; note: string | null; by: string | null; at: string; day: string }>
  parcels: ParcelView[]
  events: Array<{ id: string; kind: string; fromStage: string | null; toStage: string | null; detail: string | null; by: string | null; at: string }>
  canDelete: boolean
  unitsOnShelf: number
}

export interface Incoming {
  products: Array<{ productId: string; name: string; sku: string; units: number; qtyText: string; orders: Array<{ poId: string; number: string; supplier: string | null; units: number; qtyText: string; orderedDay: string; destination: string }> }>
}

export interface InTransit {
  parcels: Array<ParcelView & { poId: string; number: string; supplier: string | null; orderedDay: string }>
}

export interface PaidBetween {
  from: string
  to: string
  entries: PoPaidEntry[]
  summary: { orders: number; paidOn: number; stillPaid: number; takenBack: number; moneyCents: number }
}

export interface LabelOrders {
  orders: Array<{ poId: string; number: string; supplier: string | null; orderedDay: string; cases: Array<{ serial: string; productId: string; productName: string; sku: string; onHand: boolean; printedDay: string | null }> }>
}

export interface LabelSheet {
  batchId: string
  pages: PoLabelPage[]
}

export function usePoApi() {
  const ws = useWorkspace()
  return (path: string) => orgApi(ws.org.slug, `/purchasing${path}`)
}

export function useBoard() {
  const url = usePoApi()
  return useQuery({ queryKey: ['purchasing', 'board'], queryFn: () => api.get<Board>(url('/orders')) })
}

export function useOrder(id: string | undefined) {
  const url = usePoApi()
  return useQuery({ queryKey: ['purchasing', 'order', id], queryFn: () => api.get<OrderDetail>(url(`/orders/${id}`)), enabled: !!id })
}

/** A write against one order: the answer is the order as it now stands. */
export function useOrderWrite(id: string) {
  const url = usePoApi()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ method, path, body }: { method: 'post' | 'patch' | 'del'; path: string; body?: unknown }) =>
      method === 'del' ? api.del<OrderDetail>(url(`/orders/${id}${path}`)) : api[method]<OrderDetail>(url(`/orders/${id}${path}`), body),
    onSuccess: (d) => {
      qc.setQueryData(['purchasing', 'order', id], d)
      void qc.invalidateQueries({ queryKey: ['purchasing'], refetchType: 'active' })
      void qc.invalidateQueries({ queryKey: ['inventory'] })
    }
  })
}

/** Go to a page inside Purchasing. */
export function usePoNavigate() {
  const navigate = useNavigate()
  const ws = useWorkspace()
  return (to: string) => void navigate({ to: '/$orgSlug/$module/$', params: { orgSlug: ws.org.slug, module: 'purchasing', _splat: to } })
}
