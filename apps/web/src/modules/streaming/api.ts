import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { StreamBreakSplit, StreamDayFigures, StreamMonthDrift, StreamMonthSnapshot, StreamNightEffects, StreamBreakObservation } from '@cfo/domain'
import { formatCents } from '@cfo/domain'
import { api, orgApi } from '../../lib/api'
import { useEntitlements, usePermission, useWorkspace } from '../../lib/session'

/** Response shapes from apps/api/src/modules/streaming. Cost fields are absent for people without costs.view. */

export interface Show {
  id: string
  title: string
  startedAt: string
  endedAt: string | null
  streamDate: string
  status: 'live' | 'ended'
  source: 'live' | 'manual'
  hostUserId: string | null
  hostName: string | null
  crew: Array<{ userId: string; name: string }>
  note: string
  statedGrossCents: number | null
  durationMinutes: number | null
  breakLines: number
  giveawayLines: number
  costCents?: number
  ledgerRowsMoved?: number
}

export interface Planned {
  id: string
  title: string
  streamDate: string
  startTime: string
  startsAt: string
  hostUserId: string | null
  hostName: string | null
  note: string
  status: string
  sessionId: string | null
}

export interface Overview {
  live: Show | null
  upcoming: Planned[]
  today: string
  timeZone: string
  canCrew: boolean
  canGiveaways: boolean
  hasCatalog: boolean
}

export interface ShowItem {
  id: string
  kind: 'break' | 'giveaway'
  productId: string | null
  productName: string
  breakNumber: number | null
  recipient: string
  quantity: number
  locationName: string
  costFrom: 'stock' | 'price' | 'none'
  costCents?: number | null
  enteredUnitPriceCents?: number | null
  tookStock: boolean
  note: string
  createdAt: string
}

export interface ShowDetail {
  show: Show
  items: ShowItem[]
  ledger: { rows: number; netCents: number } | null
  profit: { figures: StreamDayFigures; breaks: StreamBreakSplit; statedGrossCents: number | null; ledgerGrossCents: number } | null
}

export interface LedgerImport {
  id: string
  filename: string
  rowsParsed: number
  rowsImported: number
  rowsDuplicate: number
  rowsRepaired: number
  rowsQuarantined: number
  firstOccurredAt: string | null
  lastOccurredAt: string | null
  warnings: string[]
  hasFile: boolean
  fileBytes: number
  uploads: number
  createdByName: string
  createdAt: string
  folded?: boolean
  rowsNew?: number
}

export interface LedgerRow {
  id: string
  occurredAt: string
  amountCents: number
  message: string
  txnType: string
  bucket: string
  bucketLabel: string
  sessionId: string | null
  streamDate: string | null
  attribution: string
  breakNumber: number | null
  repaired: boolean
}

export interface DayProfit {
  date: string
  titles: string[]
  sessionIds: string[]
  figures: StreamDayFigures
  breaks: StreamBreakSplit
}

export interface ProfitResponse {
  from: string
  to: string
  days: DayProfit[]
  totals: StreamDayFigures
  waiting: { rowCount: number; cents: number; days: Array<{ date: string; rowCount: number; cents: number }> }
  canSeeCosts: boolean
}

export interface MonthCloseResponse {
  month: string
  live: StreamMonthSnapshot
  close: { id: string; state: string; closedAt: string; closedByName: string; reopenedAt: string | null; reopenedByName: string | null; reopenReason: string | null; snapshot: StreamMonthSnapshot | null } | null
  drift: StreamMonthDrift | null
  recent: Array<{ id: string; month: string; state: string; netProfitCents: number; closedAt: string; closedByName: string }>
}

export interface PlannerProduct {
  productId: string
  productName: string
  category: string
  observations: StreamBreakObservation[]
  boxesAvailable: number
  describeOnHand: string
  perBoxCents: number | null
}

export interface PlannerBoard {
  from: string
  to: string
  products: PlannerProduct[]
  nights: StreamNightEffects
  identity: { entered: number; title: number; combined: number; ambiguous: number; unmatched: number }
  boxesUnreadable: number
}

export const money = (cents: number | null | undefined): string => (cents === null || cents === undefined ? '—' : formatCents(cents))

/** The streaming API prefix for this workspace. */
export function useStreamApi(): (path: string) => string {
  const ws = useWorkspace()
  return (path: string) => orgApi(ws.org.slug, `/streaming${path}`)
}

export function useOverview() {
  const url = useStreamApi()
  return useQuery({ queryKey: ['streaming', 'overview'], queryFn: () => api.get<Overview>(url('/overview')), refetchInterval: 30_000 })
}

/** Everything that reads shows, items or the ledger, refreshed together after a write. */
export function useRefreshStreaming(): () => Promise<void> {
  const qc = useQueryClient()
  return async () => {
    await qc.invalidateQueries({ queryKey: ['streaming'] })
    await qc.invalidateQueries({ queryKey: ['inventory'] })
  }
}

export function useStreamAccess() {
  const ent = useEntitlements()
  const manage = usePermission('streaming.manage')
  const financeView = usePermission('finance.view')
  const financeManage = usePermission('finance.manage')
  const costs = usePermission('costs.view')
  const inventoryView = usePermission('inventory.view')
  return {
    manage,
    costs,
    ledger: financeView && ent.can('streaming.whatnotLedger'),
    ledgerManage: financeManage && ent.can('streaming.whatnotLedger'),
    profit: financeView && ent.can('streaming.breakProfit'),
    monthClose: financeView && costs && ent.can('finance.monthClose'),
    monthCloseManage: financeManage,
    planner: manage && costs && ent.can('streaming.planner'),
    giveaways: ent.can('streaming.giveaways'),
    crew: ent.can('team.crewOnShows'),
    catalog: ent.can('inventory.catalog') && inventoryView
  }
}
