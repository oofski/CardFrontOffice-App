import { Card, Empty, PageHead } from '@cfo/ui'
import { useEntitlements, usePermission } from '../../lib/session'
import { ModuleTabs, useSubPath } from '../kit'
import { Bench } from './Bench'
import { ScopeProvider } from './common'
import { useShip, type FloorResponse } from './data'
import { Orders } from './Orders'
import { Reports } from './Reports'
import { Slips } from './Slips'
import { Supplies } from './Supplies'
import { Today } from './Today'
import './shipping.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

/**
 * Shipping: a show's packing slips become pick lists and a package queue,
 * worked at the bench (bag, pick, pack, photograph) and handed to the
 * carrier. Tabs: Today, Orders, Bench, Packing slips, Reports, Supplies.
 */
export default function ShippingModule() {
  const sub = useSubPath()
  const ent = useEntitlements()
  const manage = usePermission('shipping.manage')
  const floor = useShip<FloorResponse>(ent.can('shipping.pickLists') ? '/floor' : null, { refetchMs: 30_000 })
  const here = sub[0] ?? ''
  const t = floor.data?.totals
  const tabs = [
    { to: '', label: 'Today', hidden: !ent.can('shipping.pickLists') },
    { to: 'orders', label: 'Orders', hidden: !ent.can('shipping.pickLists'), badge: t?.cardsToBag || undefined },
    { to: 'bench', label: 'Bench', hidden: !ent.can('shipping.packingBench') },
    { to: 'slips', label: 'Packing slips', hidden: !ent.can('shipping.packingSlips'), badge: (manage && t?.openWarnings) || undefined },
    { to: 'reports', label: 'Reports', hidden: !ent.can('shipping.showReports') },
    { to: 'supplies', label: 'Supplies', hidden: !ent.can('shipping.packingSlips') }
  ]
  const shown = tabs.find((x) => x.to === here)
  const open = shown && !shown.hidden

  return (
    <ScopeProvider>
      <div className="page wide ship">
        <PageHead title="Shipping" sub="Packing slips to pick lists to the bench to the carrier." />
        <ModuleTabs tabs={tabs} />
        {!open ? (
          <Card>
            <Empty title={shown ? 'Not in your plan' : 'Nothing here'}>{shown ? 'This part of Shipping comes with a bigger plan.' : 'That page does not exist.'}</Empty>
          </Card>
        ) : here === '' ? (
          <Today />
        ) : here === 'orders' ? (
          <Orders />
        ) : here === 'bench' ? (
          <Bench />
        ) : here === 'slips' ? (
          <Slips />
        ) : here === 'reports' ? (
          <Reports />
        ) : (
          <Supplies />
        )}
      </div>
    </ScopeProvider>
  )
}
