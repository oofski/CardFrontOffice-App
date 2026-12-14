import { PageHead } from '@cfo/ui'
import { usePermission, useEntitlements } from '../../lib/session'
import { ModuleTabs, SubLink, useSubPath } from '../kit'
import { BoardScreen } from './Board'
import { NewOrderScreen } from './NewOrder'
import { OrderScreen } from './OrderPage'
import { PrintOrderScreen } from './PrintOrder'
import { HistoryScreen, InTransitScreen, IncomingScreen, PaidBetweenScreen } from './Lists'
import { LabelsScreen } from './Labels'
import './purchasing.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

/**
 * Purchasing: what we ordered from suppliers, receiving it at the right cost,
 * and what we owe. Sub-pages: the board (''), new, orders/:id (and its print
 * page), incoming, in-transit, history, paid, labels.
 */
export default function PurchasingModule() {
  const sub = useSubPath()
  const canView = usePermission('purchasing.view')
  const canReceive = usePermission('inventory.receive')
  const canCosts = usePermission('costs.view')
  const ent = useEntitlements()
  const page = sub[0] ?? ''

  if (page === 'orders' && sub[1] && sub[2] === 'print') return <PrintOrderScreen id={sub[1]} />
  if (page === 'labels' && sub[1] === 'sheet') return <LabelsScreen sheet />

  const tabs = (
    <ModuleTabs
      tabs={[
        { to: '', label: 'Purchase orders', hidden: !canView },
        { to: 'incoming', label: 'On its way' },
        { to: 'in-transit', label: 'In transit' },
        { to: 'labels', label: 'Case labels', hidden: !ent.can('purchasing.receiving') || !(canView || canReceive) },
        { to: 'paid', label: 'Paid between', hidden: !canView || !canCosts || !ent.can('purchasing.supplierPayments') },
        { to: 'history', label: 'History', hidden: !canView }
      ]}
    />
  )

  let body
  if (page === 'orders' && sub[1]) body = <OrderScreen id={sub[1]} />
  else if (page === 'new') body = <NewOrderScreen />
  else if (page === 'incoming' || (page === '' && !canView)) body = <IncomingScreen />
  else if (page === 'in-transit') body = <InTransitScreen />
  else if (page === 'labels') body = <LabelsScreen />
  else if (page === 'paid') body = <PaidBetweenScreen />
  else if (page === 'history') body = <HistoryScreen />
  else body = <BoardScreen />

  const onOrder = page === 'orders' || page === 'new'
  return (
    <div className="page wide po">
      {onOrder ? (
        <div className="po-back">
          <SubLink to="" exact>
            ← Purchase orders
          </SubLink>
        </div>
      ) : (
        <>
          <PageHead title="Purchase orders" sub="What we ordered from suppliers, receiving it at the right cost, and what we owe." />
          {tabs}
        </>
      )}
      {body}
    </div>
  )
}
