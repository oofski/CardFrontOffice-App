import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { invDescribeQty } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Empty, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay, formatInstant } from '../../lib/format'
import { SubLink } from '../kit'
import { ProductPicker, type ProductPick } from './ProductPicker'
import { centsOf, money, MoneyInput, QtyFields, unitsFrom, useInv, useInvAccess, useInvRefresh, useLocations } from './shared'

interface IncomingRow {
  id: string
  productId: string
  productName: string
  sku: string
  unitType: string
  boxesPerCase: number | null
  locationId: string
  locationName: string
  quantity: number
  unitCostCents?: number | null
  totalCostCents?: number | null
  reference: string | null
  expectedDate: string | null
  status: 'expected' | 'received' | 'cancelled'
  note: string | null
  receivedAt: string | null
  createdAt: string
  late: boolean
}

/** Shipments on their way that are not on a purchase order: log one, then receive or cancel it. */
export function Incoming() {
  const { url, key, ws } = useInv()
  const access = useInvAccess()
  const refresh = useInvRefresh()
  const locations = useLocations()
  const [status, setStatus] = useState<'expected' | 'received' | 'cancelled'>('expected')
  const [logging, setLogging] = useState(false)
  const [product, setProduct] = useState<ProductPick | null>(null)
  const [locationId, setLocationId] = useState('')
  const [cases, setCases] = useState('')
  const [boxes, setBoxes] = useState('')
  const [cost, setCost] = useState('')
  const [reference, setReference] = useState('')
  const [expected, setExpected] = useState('')
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const list = useQuery({ queryKey: key('incoming', status), queryFn: () => api.get<{ incoming: IncomingRow[] }>(url(`/incoming?status=${status}`)) })
  const active = (locations.data?.locations ?? []).filter((l) => !l.retired)
  const log = useMutation({
    mutationFn: (body: unknown) => api.post<{ message: string }>(url('/incoming'), body),
    onSuccess: (r) => {
      setFlash(r.message)
      setLogging(false)
      setProduct(null)
      setCases('')
      setBoxes('')
      setCost('')
      setReference('')
      setExpected('')
      setNote('')
      void refresh()
    }
  })
  const act = useMutation({
    mutationFn: (a: { row: IncomingRow; verb: 'receive' | 'cancel' }) => api.post(url(`/incoming/${a.row.id}/${a.verb}`)),
    onSuccess: (_r, a) => {
      setFlash(a.verb === 'receive' ? `Received ${invDescribeQty(a.row, a.row.quantity)} of ${a.row.productName} at ${a.row.locationName}.` : `Cancelled incoming ${a.row.productName}.`)
      void refresh()
    },
    onError: (e) => setFlash(errorMessage(e))
  })

  const submit = () => {
    setProblem(null)
    if (!product) return setProblem('Pick the product.')
    const units = unitsFrom(product, cases, boxes)
    if (!units || units < 0) return setProblem('Enter how many are coming.')
    const c = access.costs ? centsOf(cost) : null
    if (Number.isNaN(c)) return setProblem('The cost is an amount like 120.00.')
    log.mutate({
      productId: product.id,
      locationId: locationId || active[0]?.id,
      quantity: units,
      // Per case for a case product, as typed; the server shares it over the boxes exactly.
      unitCostCents: c,
      reference: reference.trim() || null,
      expectedDate: expected || null,
      note: note.trim() || null
    })
  }

  const rows = list.data?.incoming ?? []
  return (
    <div className="stack">
      <div className="inv-toolbar">
        <div className="seg" role="tablist" aria-label="Show">
          {(['expected', 'received', 'cancelled'] as const).map((s) => (
            <button key={s} type="button" role="tab" aria-selected={status === s} onClick={() => setStatus(s)}>
              {s === 'expected' ? 'On the way' : s === 'received' ? 'Received' : 'Cancelled'}
            </button>
          ))}
        </div>
        <span className="inv-grow" />
        {access.manage ? (
          <Button variant="primary" onClick={() => setLogging(true)}>
            Log a shipment
          </Button>
        ) : null}
      </div>
      {flash ? <div className="inv-flash">{flash}</div> : null}
      <Card flush>
        {list.isLoading ? (
          <CenterLoader />
        ) : list.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(list.error)}</Notice>
          </div>
        ) : !rows.length ? (
          <Empty title={status === 'expected' ? 'Nothing on its way' : status === 'received' ? 'Nothing received yet' : 'Nothing cancelled'}>
            {status === 'expected' ? 'Shipments on a purchase order show in Purchasing; log anything else here.' : null}
          </Empty>
        ) : (
          <table className="table inv-cards" data-testid="incoming-table">
            <thead>
              <tr>
                <th>Product</th>
                <th className="inv-num">Coming</th>
                <th>To</th>
                <th>{status === 'expected' ? 'Due' : status === 'received' ? 'Received' : 'Logged'}</th>
                <th>Reference</th>
                {access.costs ? <th className="inv-num">Cost</th> : null}
                {status === 'expected' && access.receive ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <SubLink to={`products/${r.productId}`} className="inv-name">
                      {r.productName}
                    </SubLink>
                    {r.note ? <span className="inv-sub">{r.note}</span> : null}
                  </td>
                  <td className="inv-num" data-label="Coming">
                    {invDescribeQty(r, r.quantity)}
                  </td>
                  <td data-label="To">{r.locationName}</td>
                  <td data-label={status === 'expected' ? 'Due' : 'When'} className="nowrap">
                    {status === 'received' ? formatInstant(r.receivedAt, ws.org.timeZone) : status === 'cancelled' ? formatInstant(r.createdAt, ws.org.timeZone) : r.expectedDate ? formatDay(r.expectedDate) : 'No ETA'}{' '}
                    {r.late ? <Badge tone="warning">Late</Badge> : null}
                  </td>
                  <td data-label="Reference">{r.reference ?? '—'}</td>
                  {access.costs ? (
                    <td className="inv-num" data-label="Cost">
                      {money(r.totalCostCents)}
                    </td>
                  ) : null}
                  {status === 'expected' && access.receive ? (
                    <td className="inv-cell-action nowrap" style={{ textAlign: 'right' }}>
                      <Button size="sm" variant="primary" loading={act.isPending && act.variables?.row.id === r.id && act.variables.verb === 'receive'} onClick={() => act.mutate({ row: r, verb: 'receive' })}>
                        Receive
                      </Button>{' '}
                      {access.manage ? (
                        <Button size="sm" variant="ghost" title="Cancel shipment" onClick={() => act.mutate({ row: r, verb: 'cancel' })}>
                          Cancel
                        </Button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {logging ? (
        <Modal
          title="Log incoming shipment"
          onClose={() => setLogging(false)}
          footer={
            <>
              <Button onClick={() => setLogging(false)}>Cancel</Button>
              <Button variant="primary" loading={log.isPending} onClick={submit}>
                Log incoming
              </Button>
            </>
          }
        >
          <div className="stack inv-modal-scroll">
            {problem ? <Notice tone="error">{problem}</Notice> : null}
            {log.isError ? <Notice tone="error">{errorMessage(log.error)}</Notice> : null}
            <Field label="Product">
              <ProductPicker value={product} onChange={setProduct} autoFocus />
            </Field>
            <Field label="Destination" htmlFor="inv-in-loc">
              <Select id="inv-in-loc" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                {active.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
            {product ? <QtyFields product={product} cases={cases} boxes={boxes} onChange={(c, b) => { setCases(c); setBoxes(b) }} label="Quantity coming in" /> : null}
            <Field label="Expected date (optional)" htmlFor="inv-in-date">
              <Input id="inv-in-date" type="date" value={expected} onChange={(e) => setExpected(e.target.value)} />
            </Field>
            {access.costs ? (
              <Field label={`Unit cost (optional, per ${product?.unitType === 'case' ? 'case' : (product?.unitType ?? 'unit')})`} htmlFor="inv-in-cost" hint="Used when it is received.">
                <MoneyInput id="inv-in-cost" value={cost} onChange={setCost} />
              </Field>
            ) : null}
            <Field label="Reference (optional)" htmlFor="inv-in-ref" hint="A tracking number, an invoice …">
              <Input id="inv-in-ref" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
            </Field>
            <Field label="Note (optional)" htmlFor="inv-in-note">
              <Input id="inv-in-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
            </Field>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
