import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Badge, Button, Card, CenterLoader, Empty, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatInstant } from '../../lib/format'
import { SubLink, useSubPath } from '../kit'
import { money, useInv, useInvAccess, useInvRefresh } from './shared'

interface SerialRow {
  id: string
  serial: string
  kind: string
  parentId: string | null
  productId: string
  productName: string
  sku: string
  locationName: string | null
  status: 'on_hand' | 'gone'
  receivedAt: string
  sourceLabel: string | null
  where: string
}

interface SerialDetail {
  serial: SerialRow
  parent: SerialRow | null
  boxes: SerialRow[]
  lot: { receivedAt: string; sourceLabel: string | null; vendor: string | null; unitCostCents?: number } | null
  events: Array<{ id: string; kind: string; at: string; refLabel: string | null; note: string | null; actorName: string | null }>
  canCorrect: boolean
  swaps: Array<{ id: string; serial: string; status: string }>
}

const EVENT_WORDS: Record<string, string> = { received: 'Received', sold: 'Sold', used: 'Used', adjusted: 'Counted off', moved: 'Moved', restored: 'Back on the shelf', corrected: 'Corrected', counted: 'Counted off' }

/** FIND A BOX: look up a case or box by its number, see where it is and its whole history, and correct a wrong guess. */
export function Boxes() {
  const sub = useSubPath()
  const id = sub[1] ?? null
  return id ? <BoxDetail key={id} id={id} /> : <BoxSearch />
}

function BoxSearch() {
  const { url, key } = useInv()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const list = useQuery({
    queryKey: key('serials', q, status),
    queryFn: () => api.get<{ serials: SerialRow[] }>(url(`/serials?q=${encodeURIComponent(q)}&status=${status}`)),
    enabled: q.trim().length >= 3
  })
  const rows = list.data?.serials ?? []
  return (
    <div className="stack">
      <div className="inv-toolbar">
        <div className="inv-grow">
          <Input type="search" aria-label="Box or case number" placeholder="Box or case number (10042, 10042-07) or a product name" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        </div>
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">On the shelf or gone</option>
          <option value="on_hand">On the shelf</option>
          <option value="gone">Gone</option>
        </Select>
      </div>
      <Card flush>
        {q.trim().length < 3 ? (
          <Empty title="Type a box number">Every case received is numbered, and each box in it is the case number and its place: 10042-07.</Empty>
        ) : list.isLoading ? (
          <CenterLoader />
        ) : list.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(list.error)}</Notice>
          </div>
        ) : !rows.length ? (
          <Empty title="No box has that number" />
        ) : (
          <table className="table inv-cards" data-testid="serials-table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Product</th>
                <th>Where</th>
                <th>Received</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className={s.status === 'gone' ? 'dim' : ''}>
                  <td className="mono">
                    <SubLink to={`boxes/${s.id}`} className="inv-name">
                      {s.serial}
                    </SubLink>{' '}
                    {s.kind === 'case' ? <Badge>Case</Badge> : null}
                  </td>
                  <td data-label="Product">{s.productName}</td>
                  <td data-label="Where">
                    {s.where}
                    {s.status === 'on_hand' && s.locationName ? ` at ${s.locationName}` : ''}
                  </td>
                  <td data-label="Received" className="nowrap">
                    {formatDate(s.receivedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}

function BoxDetail({ id }: { id: string }) {
  const { url, key, ws } = useInv()
  const access = useInvAccess()
  const refresh = useInvRefresh()
  const [correcting, setCorrecting] = useState(false)
  const [swapWith, setSwapWith] = useState('')
  const [note, setNote] = useState('')
  const one = useQuery({ queryKey: key('serial', id), queryFn: () => api.get<SerialDetail>(url(`/serials/${id}`)) })
  const fix = useMutation({
    mutationFn: () => api.post(url(`/serials/${id}/correct`), { swapWithId: swapWith, note }),
    onSuccess: () => {
      setCorrecting(false)
      setSwapWith('')
      setNote('')
      void refresh()
    }
  })
  if (one.isLoading) return <CenterLoader />
  if (one.isError || !one.data) return <Notice tone="error">{errorMessage(one.error)}</Notice>
  const d = one.data
  const s = d.serial
  const family = d.parent ? [d.parent, ...d.boxes] : d.boxes
  return (
    <div className="stack">
      <p className="muted small">
        <SubLink to="boxes">Find a box</SubLink>
      </p>
      <Card
        title={
          <span>
            <span className="mono">{s.serial}</span> {s.kind === 'case' ? 'case' : 'box'} of {s.productName}
          </span>
        }
        actions={
          access.manage && d.canCorrect && d.swaps.length ? (
            <Button size="sm" onClick={() => setCorrecting(true)}>
              Correct
            </Button>
          ) : null
        }
      >
        <dl className="inv-kv">
          <dt>Where it is</dt>
          <dd data-testid="serial-where">
            {s.where}
            {s.status === 'on_hand' && s.locationName ? ` at ${s.locationName}` : ''}
          </dd>
          <dt>Product</dt>
          <dd>
            <SubLink to={`products/${s.productId}`}>{s.productName}</SubLink>
          </dd>
          <dt>Received</dt>
          <dd>
            {formatDate(s.receivedAt)}
            {d.lot?.sourceLabel ? ` · ${d.lot.sourceLabel}` : ''}
          </dd>
          {access.costs && d.lot?.unitCostCents !== undefined ? (
            <>
              <dt>Cost</dt>
              <dd>
                {money(d.lot.unitCostCents)} {d.serial.kind === 'case' ? 'for the case' : 'for this box'}
              </dd>
            </>
          ) : null}
        </dl>
      </Card>
      {family.length ? (
        <Card title={d.parent ? 'The rest of its case' : 'Boxes in this case'}>
          <div className="inv-serials">
            {family.map((b) => (
              <SubLink key={b.id} to={`boxes/${b.id}`} className={`inv-serial${b.status === 'gone' ? ' gone' : ''}${b.id === s.id ? ' here' : ''}`} title={b.where}>
                {b.serial}
              </SubLink>
            ))}
          </div>
        </Card>
      ) : null}
      <Card title="History" flush>
        <ul className="inv-timeline">
          {d.events.map((e) => (
            <li key={e.id}>
              <strong>
                {EVENT_WORDS[e.kind] ?? e.kind}
                {e.refLabel ? ` — ${e.refLabel}` : ''}
              </strong>
              <span className="muted small">{[formatInstant(e.at, ws.org.timeZone, { withYear: true }), e.actorName, e.note].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      </Card>
      {correcting ? (
        <Modal
          title={`Correct ${s.serial}`}
          onClose={() => setCorrecting(false)}
          footer={
            <>
              <Button onClick={() => setCorrecting(false)}>Cancel</Button>
              <Button variant="primary" disabled={!swapWith} loading={fix.isPending} onClick={() => fix.mutate()}>
                Correct
              </Button>
            </>
          }
        >
          <div className="stack">
            {fix.isError ? <Notice tone="error">{errorMessage(fix.error)}</Notice> : null}
            <p>
              {s.status === 'on_hand'
                ? `${s.serial} is recorded as on the shelf. If it actually went, pick the box recorded as gone that is really still here: the two swap places.`
                : `${s.serial} is recorded as gone. If it is actually still here, pick the box that really went: the two swap places.`}{' '}
              The count does not change.
            </p>
            <Field label={s.status === 'on_hand' ? 'The box still here' : 'The box that went'} htmlFor="inv-swap">
              <Select id="inv-swap" value={swapWith} onChange={(e) => setSwapWith(e.target.value)}>
                <option value="">Pick a box</option>
                {d.swaps.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.serial}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Note (optional)" htmlFor="inv-swap-note">
              <Input id="inv-swap-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
            </Field>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
