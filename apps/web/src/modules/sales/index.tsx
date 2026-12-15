import { PageHead } from '@cfo/ui'
import { useEntitlements, usePermission } from '../../lib/session'
import { ModuleTabs, SubLink, useSubPath } from '../kit'
import { AllOrders } from './AllOrders'
import { Board } from './Board'
import { ConsignmentForm, ConsignmentList, ConsignmentRecord } from './Consignment'
import { OrderForm } from './OrderForm'
import { OrderRecord } from './OrderRecord'
import { SalesSettingsScreen } from './Settings'
import './sales.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

/**
 * SALES ORDERS: ported from RM's Sales Orders.
 *
 *   /sales                      the board (Draft, Invoiced, Ready to ship, Completed)
 *   /sales/all                  every order, searchable, with a CSV export
 *   /sales/new                  write an order
 *   /sales/o/<id>               one order: invoice, payments, parcels, returns, history
 *   /sales/o/<id>/edit          change it
 *   /sales/consignment[/new|/<id>]
 *   /sales/settings             payment instructions and the card fee
 */
export default function SalesModule() {
  const sub = useSubPath()
  const { can } = useEntitlements()
  const write = usePermission('orders.write')
  const writeOwn = usePermission('orders.writeOwn')
  const pay = usePermission('payments.manage')
  const view = usePermission('orders.view')
  const inventory = usePermission('inventory.manage')
  const page = sub[0] ?? ''
  const consignment = can('sales.consignment') && (view || write || inventory)
  const settings = write || pay

  let body
  if (page === 'new' && (write || writeOwn)) body = <OrderForm />
  else if (page === 'o' && sub[1] && sub[2] === 'edit') body = <OrderForm orderId={sub[1]} />
  else if (page === 'o' && sub[1]) body = <OrderRecord orderId={sub[1]} />
  else if (page === 'all') body = <AllOrders />
  else if (page === 'consignment' && consignment && sub[1] === 'new') body = <ConsignmentForm />
  else if (page === 'consignment' && consignment && sub[1]) body = <ConsignmentRecord consignmentId={sub[1]} />
  else if (page === 'consignment' && consignment) body = <ConsignmentList />
  else if (page === 'settings' && settings) body = <SalesSettingsScreen />
  else body = <Board />

  return (
    <div className="page wide sales">
      <PageHead
        title="Sales orders"
        sub="Orders, invoices, payments and parcels."
        actions={
          (write || writeOwn) && page !== 'new' ? (
            <SubLink to="new" className="btn btn-primary">
              New order
            </SubLink>
          ) : null
        }
      />
      <ModuleTabs
        tabs={[
          { to: '', label: 'Board' },
          { to: 'all', label: 'All orders' },
          { to: 'consignment', label: 'Consignment', hidden: !consignment },
          { to: 'settings', label: 'Settings', hidden: !settings }
        ]}
      />
      {body}
    </div>
  )
}
