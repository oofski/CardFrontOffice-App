/** Inventory as the API sends it (see apps/api/src/modules/inventory/view.ts). Cost fields are absent for people without "See purchase costs". */
export interface ShelfCount {
  locationId: string
  quantity: number
  looseUnits: number
}

export interface ProductRow {
  id: string
  name: string
  sku: string
  upc: string | null
  category: string
  brand: string
  setName: string
  year: string
  unitType: string
  boxesPerCase: number | null
  packsPerBox: number | null
  reorderPoint: number
  salePriceCents: number | null
  highBidCents: number | null
  highBidAt: string | null
  notes: string | null
  serial: string | null
  onHand: number
  looseUnits: number
  sealedCases: number | null
  qtyText: string
  byLocation: ShelfCount[]
  lowStock: boolean
  identifierGap: 'sku' | 'upc' | 'both' | null
  photoId: string | null
  photoCount: number
  marketCents: number | null
  createdAt: string
  updatedAt: string
  avgCostCents?: number
  costCents?: number
  uncostedUnits?: number
  spreadCents?: number
  spreadPercent?: string | null
}

export interface LocationRow {
  id: string
  name: string
  pinned: boolean
  retired: boolean
  position: number
  units?: number
  products?: number
  valueCents?: number
}

export interface ProductDetail extends ProductRow {
  photos: string[]
  locations: LocationRow[]
  sources: Array<{ sourceLabel: string | null; vendor: string | null; source: string; quantity: number; costRemainingCents?: number; firstAt: string }>
}

export interface LotRow {
  id: string
  locationId: string
  locationName: string
  qtyRemaining: number
  qtyText: string
  looseUnits: number | null
  receivedAt: string
  sourceLabel: string | null
  vendor: string | null
  source: string
  costRemainingCents?: number
  unitCostCents?: number
}

export interface TxnRow {
  id: string
  createdAt: string
  type: string
  typeLabel: string
  productId: string
  productName: string
  locationId: string | null
  locationName: string | null
  quantityChange: number
  qtyText: string
  looseChange: number | null
  costCents?: number | null
  unitPriceCents: number | null
  counterparty: string | null
  contactId: string | null
  sourceKind: string | null
  sourceLabel: string | null
  sourceId: string | null
  reason: string | null
  groupId: string | null
  reversesId: string | null
  reversedById: string | null
  actorName: string | null
}
