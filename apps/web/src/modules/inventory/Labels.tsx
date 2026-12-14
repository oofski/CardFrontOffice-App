import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Badge, Button, Card, CenterLoader, Empty, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatInstant } from '../../lib/format'
import { SubLink, useSubPath } from '../kit'
import { useInv, useInvRefresh } from './shared'

interface LabelRow {
  serial: string
  kind: string
  productName: string
  nameLines: string[]
  sku: string
  upc: string | null
  boxes: number
  receivedAt: string
  sourceLabel: string | null
  locationName: string | null
  printedTimes: number
  printedAt: string | null
}

/** CASE LABELS: the cases received lately, ticked and printed as a sheet. The sheet records each print. */
export function Labels() {
  const sub = useSubPath()
  if (sub[1] === 'print') return <LabelSheet serials={(sub[2] ?? '').split(',').filter(Boolean)} />
  return <LabelPicker />
}

function LabelPicker() {
  const { url, key, slug } = useInv()
  const navigate = useNavigate()
  const [days, setDays] = useState('14')
  const [onlyNew, setOnlyNew] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const list = useQuery({ queryKey: key('labels', days, onlyNew), queryFn: () => api.get<{ labels: LabelRow[] }>(url(`/labels?days=${days}${onlyNew ? '&unprinted=1' : ''}`)) })
  const rows = list.data?.labels ?? []
  const all = rows.length > 0 && rows.every((r) => picked.includes(r.serial))
  const print = (serials: string[]) => void navigate({ to: '/$orgSlug/$module/$', params: { orgSlug: slug, module: 'inventory', _splat: `labels/print/${serials.join(',')}` } })
  return (
    <div className="stack">
      <div className="inv-toolbar">
        <Select aria-label="Received in" value={days} onChange={(e) => setDays(e.target.value)}>
          <option value="3">Received in the last 3 days</option>
          <option value="14">Received in the last 2 weeks</option>
          <option value="60">Received in the last 2 months</option>
          <option value="365">Received this past year</option>
        </Select>
        <div className="seg" role="tablist" aria-label="Which">
          <button type="button" role="tab" aria-selected={!onlyNew} onClick={() => setOnlyNew(false)}>
            All
          </button>
          <button type="button" role="tab" aria-selected={onlyNew} onClick={() => setOnlyNew(true)}>
            Not printed yet
          </button>
        </div>
        <span className="inv-grow" />
        <Button variant="primary" disabled={!picked.length} onClick={() => print(picked)}>
          Print {picked.length || ''} label{picked.length === 1 ? '' : 's'}
        </Button>
      </div>
      <Card flush>
        {list.isLoading ? (
          <CenterLoader />
        ) : list.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(list.error)}</Notice>
          </div>
        ) : !rows.length ? (
          <Empty title="No cases received in that time">Each case received is numbered; its label shows here.</Empty>
        ) : (
          <table className="table inv-cards" data-testid="labels-table">
            <thead>
              <tr>
                <th style={{ width: 34 }}>
                  <input type="checkbox" aria-label="Tick all" checked={all} onChange={() => setPicked(all ? [] : rows.map((r) => r.serial))} />
                </th>
                <th>Number</th>
                <th>Product</th>
                <th>Received</th>
                <th>Printed</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.serial}>
                  <td className="inv-cell-photo">
                    <input type="checkbox" aria-label={`Tick ${r.serial}`} checked={picked.includes(r.serial)} onChange={() => setPicked(picked.includes(r.serial) ? picked.filter((x) => x !== r.serial) : [...picked, r.serial])} />
                  </td>
                  <td className="mono">{r.serial}</td>
                  <td data-label="Product">
                    {r.productName}
                    <span className="inv-sub">{r.kind === 'case' ? `Case of ${r.boxes}` : 'Box'}</span>
                  </td>
                  <td data-label="Received" className="nowrap">
                    {formatDate(r.receivedAt)}
                    {r.locationName ? <span className="inv-sub">{r.locationName}</span> : null}
                  </td>
                  <td data-label="Printed">{r.printedTimes ? <Badge>{r.printedTimes === 1 ? `Printed ${formatInstant(r.printedAt)}` : `Printed ${r.printedTimes} times`}</Badge> : <Badge tone="brand">New</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}

/** The printable sheet: one label per case, with its number large enough to read across a room. */
function LabelSheet({ serials }: { serials: string[] }) {
  const { url, key } = useInv()
  const refresh = useInvRefresh()
  const list = useQuery({ queryKey: key('labels', 'sheet', serials.join(',')), queryFn: () => api.get<{ labels: LabelRow[] }>(url(`/labels?serials=${encodeURIComponent(serials.join(','))}`)), enabled: serials.length > 0 })
  const printed = useMutation({ mutationFn: () => api.post(url('/labels/printed'), { serials }), onSuccess: () => void refresh() })
  const rows = list.data?.labels ?? []
  return (
    <div className="stack">
      <div className="inv-print-bar">
        <SubLink to="labels">Back to case labels</SubLink>
        <div className="row">
          {printed.isSuccess ? <span className="muted small">Recorded as printed.</span> : null}
          <Button
            variant="primary"
            disabled={!rows.length}
            onClick={() => {
              window.print()
              printed.mutate()
            }}
          >
            Print
          </Button>
        </div>
      </div>
      {list.isLoading ? <CenterLoader /> : null}
      <div className="inv-label-sheet" data-testid="label-sheet">
        {rows.map((r) => (
          <div className="inv-label" key={r.serial}>
            <span className="inv-label-serial">{r.serial}</span>
            <span className="inv-label-name">
              {r.nameLines.map((l, i) => (
                <span key={i}>
                  {l}
                  <br />
                </span>
              ))}
            </span>
            <span className="inv-label-meta">
              {[r.kind === 'case' ? `Case of ${r.boxes} · boxes ${r.serial}-01 to -${String(r.boxes).padStart(2, '0')}` : 'Box', r.sku].filter(Boolean).join(' · ')}
            </span>
            <span className="inv-label-meta">
              Received {formatDate(r.receivedAt)}
              {r.sourceLabel ? ` · ${r.sourceLabel}` : ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
