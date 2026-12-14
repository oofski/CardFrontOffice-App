/**
 * What a night on the floor takes in packing supplies, and what that costs.
 *
 * Every break needs one pack per team on its slate. From that: a 2×1 label per
 * pack, top sleeves for 95% and toploaders for half of them, a team bag per
 * pack plus five spares for tears. Every package needs a 4×6 label; a package
 * with cards takes two bubble mailers (one inside another), a giveaway-only
 * package one. Rates are whole percentages so the arithmetic stays in integers.
 */

export type ShipSupplyRole = 'break_label_2x1' | 'top_sleeve' | 'toploader' | 'team_bag' | 'shipping_label_4x6' | 'bubble_mailer'
export const SHIP_SUPPLY_ROLES: ShipSupplyRole[] = ['break_label_2x1', 'top_sleeve', 'toploader', 'team_bag', 'shipping_label_4x6', 'bubble_mailer']
export const SHIP_SUPPLY_ROLE_LABELS: Record<ShipSupplyRole, string> = {
  break_label_2x1: '2×1 break labels',
  top_sleeve: 'Top sleeves',
  toploader: 'Toploaders',
  team_bag: 'Team bags',
  shipping_label_4x6: '4×6 shipping labels',
  bubble_mailer: 'Bubble mailers'
}
export function isShipSupplyRole(v: unknown): v is ShipSupplyRole {
  return typeof v === 'string' && (SHIP_SUPPLY_ROLES as string[]).includes(v)
}

export const SHIP_TOP_SLEEVE_PERCENT = 95
export const SHIP_TOPLOADER_PERCENT = 50
export const SHIP_TEAM_BAG_SPARES = 5
export const SHIP_MAILERS_PER_CARDED_ORDER = 2
export const SHIP_MAILERS_PER_GIVEAWAY_ORDER = 1

/** n × percent / 100, rounded up, in integers. */
function percentUp(n: number, percent: number): number {
  return Math.max(0, Math.floor((n * percent + 99) / 100))
}

export interface ShipSupplyLine {
  role: ShipSupplyRole
  label: string
  quantity: number
  basis: string
}

export interface ShipSupplyPlan {
  packs: number
  breakCount: number
  orderCount: number
  cardedOrders: number
  giveawayOnlyOrders: number
  emptyOrders: number
  lines: ShipSupplyLine[]
}

export function shipSupplyPlan(input: {
  breaks: Array<{ slateSize: number }>
  orders: Array<{ cardCount: number; giveawayCount: number }>
}): ShipSupplyPlan {
  const whole = (v: number) => (Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0)
  const breakCount = input.breaks.length
  const packs = input.breaks.reduce((n, b) => n + whole(b.slateSize), 0)
  let cardedOrders = 0
  let giveawayOnlyOrders = 0
  let emptyOrders = 0
  for (const o of input.orders) {
    const cards = whole(o.cardCount)
    const giveaways = Math.min(cards, whole(o.giveawayCount))
    if (cards === 0) emptyOrders += 1
    else if (giveaways >= cards) giveawayOnlyOrders += 1
    else cardedOrders += 1
  }
  const orderCount = input.orders.length
  const mailers = cardedOrders * SHIP_MAILERS_PER_CARDED_ORDER + (giveawayOnlyOrders + emptyOrders) * SHIP_MAILERS_PER_GIVEAWAY_ORDER
  const lines: ShipSupplyLine[] = [
    { role: 'break_label_2x1', label: SHIP_SUPPLY_ROLE_LABELS.break_label_2x1, quantity: packs, basis: `one per pack · ${breakCount} break${breakCount === 1 ? '' : 's'} = ${packs} packs` },
    { role: 'top_sleeve', label: SHIP_SUPPLY_ROLE_LABELS.top_sleeve, quantity: percentUp(packs, SHIP_TOP_SLEEVE_PERCENT), basis: `${SHIP_TOP_SLEEVE_PERCENT}% of ${packs} packs, rounded up` },
    { role: 'toploader', label: SHIP_SUPPLY_ROLE_LABELS.toploader, quantity: percentUp(packs, SHIP_TOPLOADER_PERCENT), basis: `${SHIP_TOPLOADER_PERCENT}% of ${packs} packs, rounded up` },
    { role: 'team_bag', label: SHIP_SUPPLY_ROLE_LABELS.team_bag, quantity: packs > 0 ? packs + SHIP_TEAM_BAG_SPARES : 0, basis: `${packs} packs + ${SHIP_TEAM_BAG_SPARES} spare for tears` },
    { role: 'shipping_label_4x6', label: SHIP_SUPPLY_ROLE_LABELS.shipping_label_4x6, quantity: orderCount, basis: `one per package · ${orderCount} package${orderCount === 1 ? '' : 's'}` },
    {
      role: 'bubble_mailer',
      label: SHIP_SUPPLY_ROLE_LABELS.bubble_mailer,
      quantity: mailers,
      basis: `${SHIP_MAILERS_PER_CARDED_ORDER} × ${cardedOrders} with cards + ${SHIP_MAILERS_PER_GIVEAWAY_ORDER} × ${giveawayOnlyOrders + emptyOrders} giveaway-only`
    }
  ]
  return { packs, breakCount, orderCount, cardedOrders, giveawayOnlyOrders, emptyOrders, lines }
}

export interface ShipSupplyLineCosted extends ShipSupplyLine {
  supplyId: string | null
  supplyName: string | null
  onHand: number
  unitCostCents: number
  lineCostCents: number
  shortBy: number
}

export interface ShipSupplyPlanCosted extends Omit<ShipSupplyPlan, 'lines'> {
  lines: ShipSupplyLineCosted[]
  totalCostCents: number
  unmappedRoles: ShipSupplyRole[]
  shortRoles: ShipSupplyRole[]
}

/** Price the plan against the supplies linked to each line; show what is short. */
export function shipCostSupplyPlan(
  plan: ShipSupplyPlan,
  bySupplyRole: (role: ShipSupplyRole) => { id: string; name: string; quantity: number; unitCostCents: number } | null
): ShipSupplyPlanCosted {
  const unmappedRoles: ShipSupplyRole[] = []
  const shortRoles: ShipSupplyRole[] = []
  let totalCostCents = 0
  const lines = plan.lines.map((line): ShipSupplyLineCosted => {
    const supply = bySupplyRole(line.role)
    if (!supply) {
      unmappedRoles.push(line.role)
      return { ...line, supplyId: null, supplyName: null, onHand: 0, unitCostCents: 0, lineCostCents: 0, shortBy: 0 }
    }
    const lineCostCents = line.quantity * supply.unitCostCents
    totalCostCents += lineCostCents
    const shortBy = Math.max(0, line.quantity - supply.quantity)
    if (shortBy > 0) shortRoles.push(line.role)
    return { ...line, supplyId: supply.id, supplyName: supply.name, onHand: supply.quantity, unitCostCents: supply.unitCostCents, lineCostCents, shortBy }
  })
  return { ...plan, lines, totalCostCents, unmappedRoles, shortRoles }
}

/** A supply is low when what is on the shelf is at or under its reorder point. */
export function shipSupplyIsLow(s: { quantity: number; reorderPoint: number }): boolean {
  return s.reorderPoint > 0 && s.quantity <= s.reorderPoint
}

/** Buying N units of M items each at a total price: items added and the per-item cost. */
export function shipSupplyPurchase(units: number, itemsPerUnit: number, totalCents: number): { items: number; unitCostCents: number } {
  const items = Math.max(0, Math.trunc(units)) * Math.max(1, Math.trunc(itemsPerUnit))
  return { items, unitCostCents: items > 0 ? Math.round(totalCents / items) : 0 }
}

export type ShipSupplyOrderStatus = 'ordered' | 'in_transit' | 'delivered' | 'cancelled'
export const SHIP_SUPPLY_ORDER_STATUSES: ShipSupplyOrderStatus[] = ['ordered', 'in_transit', 'delivered', 'cancelled']
export const SHIP_SUPPLY_ORDER_LABELS: Record<ShipSupplyOrderStatus, string> = {
  ordered: 'Ordered',
  in_transit: 'In transit',
  delivered: 'Delivered',
  cancelled: 'Cancelled'
}

/** Delivered and cancelled are final; anything else may move forward or be cancelled. */
export function shipSupplyOrderMoveRefusal(from: ShipSupplyOrderStatus, to: ShipSupplyOrderStatus): string | null {
  if (from === to) return 'The order is already at that status.'
  if (from === 'delivered') return 'This order was delivered and is already on the shelf.'
  if (from === 'cancelled') return 'This order was cancelled.'
  if (from === 'in_transit' && to === 'ordered') return 'An order in transit cannot go back to ordered.'
  return null
}
