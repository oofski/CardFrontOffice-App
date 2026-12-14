import { Button, CenterLoader, Notice } from '@cfo/ui'
import { formatCents } from '@cfo/domain'
import { errorMessage } from '../../lib/api'
import { usePermission, useWorkspace } from '../../lib/session'
import { formatDay } from '../../lib/format'
import { SubLink } from '../kit'
import { useOrder } from './api'
import { priceWord } from './NewOrder'

/**
 * The purchase order as a page to print or save as PDF (RM's poPdf): who it
 * is from and to, where it ships, the lines and the total. Prices only for
 * people who may see costs.
 */
export function PrintOrderScreen({ id }: { id: string }) {
  const ws = useWorkspace()
  const q = useOrder(id)
  const canCosts = usePermission('costs.view')
  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <Notice tone="error">{q.error ? errorMessage(q.error) : 'That purchase order was not found.'}</Notice>
  const po = q.data
  const showMoney = canCosts && !!po.money
  const units = po.lines.reduce((n, l) => n + l.quantity / (l.boxesPerCase && l.unitType === 'case' ? l.boxesPerCase : 1), 0)
  return (
    <div className="po-print-page">
      <div className="po-print-bar po-noprint">
        <SubLink to={`orders/${po.id}`}>← Back to {po.displayNumber}</SubLink>
        <Button size="sm" onClick={() => window.print()} data-testid="po-print-now">
          Print
        </Button>
      </div>
      <article className="po-sheet" data-testid="po-sheet">
        {po.orderKind === 'drop' ? <div className="po-sheet-banner">Drop ship</div> : null}
        <header className="po-sheet-head">
          <div>
            <div className="po-sheet-from">{ws.org.name}</div>
            <div className="muted">Purchase order</div>
          </div>
          <div className="po-sheet-number">
            <div className="strong">{po.displayNumber}</div>
            <div className="muted">{formatDay(po.orderedDay)}</div>
          </div>
        </header>
        <section className="po-sheet-parties">
          <div>
            <div className="po-sheet-label">Supplier</div>
            {po.supplierContact ? (
              <>
                <div className="strong">{po.supplierContact.name}</div>
                {po.supplierContact.addressLines.map((l) => (
                  <div key={l}>{l}</div>
                ))}
                {po.supplierContact.email ? <div>{po.supplierContact.email}</div> : null}
              </>
            ) : (
              <div className="muted">—</div>
            )}
          </div>
          <div>
            <div className="po-sheet-label">Ship to</div>
            <div className="strong">{po.shipTo.kind === 'location' ? ws.org.name : po.shipTo.name}</div>
            {po.shipTo.kind === 'location' ? <div>{po.shipTo.name}</div> : po.shipTo.addressLines.map((l) => <div key={l}>{l}</div>)}
          </div>
          {po.paymentLabel ? (
            <div>
              <div className="po-sheet-label">Payment</div>
              <div>{po.paymentLabel}</div>
            </div>
          ) : null}
        </section>
        <table className="po-sheet-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Item</th>
              <th className="num">Qty</th>
              {showMoney ? <th className="num">Unit</th> : null}
              {showMoney ? <th className="num">Amount</th> : null}
            </tr>
          </thead>
          <tbody>
            {po.lines.map((l, i) => (
              <tr key={l.id}>
                <td>{i + 1}</td>
                <td>
                  {l.productName}
                  {l.sku ? <span className="muted"> · {l.sku}</span> : null}
                  {l.drop && po.orderKind !== 'drop' ? <div className="muted">Ships to {l.destination}</div> : null}
                </td>
                <td className="num">{l.qtyText}</td>
                {showMoney ? <td className="num">{l.pricePending ? 'TBD' : `${formatCents(l.unitPriceCents ?? 0)} / ${priceWord(l)}`}</td> : null}
                {showMoney ? <td className="num">{l.pricePending ? 'TBD' : formatCents(l.lineTotalCents ?? 0)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
        <section className="po-sheet-totals">
          <div>
            <span>Units</span>
            <span>{Math.round(units * 100) / 100}</span>
          </div>
          {showMoney && po.money ? (
            <>
              {po.money.shippingCents !== null ? (
                <div>
                  <span>Shipping</span>
                  <span>{formatCents(po.money.shippingCents)}</span>
                </div>
              ) : null}
              {po.money.adjustmentsCents ? (
                <div>
                  <span>Adjustments</span>
                  <span>{formatCents(po.money.adjustmentsCents)}</span>
                </div>
              ) : null}
              <div className="strong">
                <span>Total</span>
                <span>{formatCents(po.money.totalCents)}</span>
              </div>
            </>
          ) : null}
        </section>
        {po.notes ? <p className="po-sheet-notes">{po.notes}</p> : null}
      </article>
    </div>
  )
}
