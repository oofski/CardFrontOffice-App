import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { INV_COUNT_FIELDS, type InvCountField, type InvCountPlan } from '@cfo/domain'
import { Badge, Button, Card, Checkbox, Field, Input, Notice, Select, Textarea } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { money, useInv, useInvAccess, useInvRefresh } from './shared'

interface Preview {
  header: string[] | null
  sample: string[][]
  rowCount: number
  columns: number
  mapping: InvCountField[]
  problems: string[]
  plan: InvCountPlan | null
}

interface CountRun {
  id: string
  source: string
  rowsTotal: number
  rowsApplied: number
  rowsSkipped: number
  shelvesZeroed: number
  unitsBefore: number
  unitsAfter: number
  costBeforeCents?: number
  costAfterCents?: number
  createdByName: string | null
  createdAt: string
}

const STATUS: Record<string, { label: string; tone: 'success' | 'neutral' | 'danger' | 'warning' }> = {
  change: { label: 'Changes', tone: 'success' },
  same: { label: 'Already right', tone: 'neutral' },
  unmatched: { label: 'No match', tone: 'danger' },
  ambiguous: { label: 'Two matches', tone: 'warning' },
  invalid: { label: 'Cannot read', tone: 'danger' }
}

/**
 * STOCK COUNT FROM A SHEET. Paste or upload a count (one row per product per
 * location), check what each column is, read exactly what will change, then
 * apply. A row that cannot be matched to one product stops the whole count.
 */
export function StockCount() {
  const { url, key, ws } = useInv()
  const access = useInvAccess()
  const refresh = useInvRefresh()
  const [text, setText] = useState('')
  const [source, setSource] = useState('')
  const [whole, setWhole] = useState(false)
  const [mapping, setMapping] = useState<InvCountField[] | null>(null)
  const [done, setDone] = useState<CountRun | null>(null)
  const history = useQuery({ queryKey: key('counts'), queryFn: () => api.get<{ counts: CountRun[] }>(url('/counts')) })
  const preview = useMutation({
    mutationFn: (m: InvCountField[] | null) => api.post<Preview>(url('/counts/preview'), { text, wholeWarehouse: whole, ...(m ? { mapping: m } : {}) }),
    onSuccess: (p) => setMapping(p.mapping)
  })
  const apply = useMutation({
    mutationFn: () => api.post<{ reset: CountRun }>(url('/counts/apply'), { text, wholeWarehouse: whole, mapping, source: source || 'Pasted sheet' }),
    onSuccess: (r) => {
      setDone(r.reset)
      setText('')
      setMapping(null)
      preview.reset()
      void refresh()
    }
  })
  const readFile = async (f: File | undefined) => {
    if (!f) return
    setSource(f.name)
    setText(await f.text())
    setMapping(null)
    preview.reset()
  }
  const p = preview.data
  const plan = p?.plan
  const changes = plan?.rows.filter((r) => r.status === 'change').length ?? 0
  const columns = p ? Array.from({ length: p.columns }, (_, i) => i) : []

  return (
    <div className="stack">
      {done ? (
        <Notice tone="success">
          Count applied: {done.rowsApplied} shelves set{done.shelvesZeroed ? `, ${done.shelvesZeroed} set to zero` : ''}. Units {done.unitsBefore.toLocaleString('en-US')} → {done.unitsAfter.toLocaleString('en-US')}
          {access.costs ? `, at cost ${money(done.costBeforeCents)} → ${money(done.costAfterCents)}` : ''}.
        </Notice>
      ) : null}
      <Card
        title="Count from a sheet"
        actions={
          <a className="btn btn-ghost btn-sm" href={url('/counts-sheet')} download>
            Download today&apos;s count
          </a>
        }
      >
        <div className="stack">
          <p className="muted small">
            One row per product per location: its name, SKU or barcode, the location, and how many (in cases for a case product; 1.5 is a case and a half). A cost column, when there is one, re-bases that shelf at that cost each.
          </p>
          <Field label="Choose a file (CSV or tab-separated)" htmlFor="inv-count-file">
            <input id="inv-count-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={(e) => void readFile(e.target.files?.[0])} />
          </Field>
          <Field label="Or paste the rows" htmlFor="inv-count-text">
            <Textarea id="inv-count-text" rows={6} value={text} onChange={(e) => { setText(e.target.value); setMapping(null); preview.reset() }} placeholder={'SKU\tLocation\tQuantity\nDEMO-01\tFront Shelf\t3'} />
          </Field>
          <Checkbox label="The sheet is the whole warehouse" hint="Every shelf the sheet does not name is set to zero." checked={whole} onChange={(e) => { setWhole(e.target.checked); preview.reset() }} />
          {preview.isError ? <Notice tone="error">{errorMessage(preview.error)}</Notice> : null}
          <div className="row">
            <Button disabled={!text.trim()} loading={preview.isPending} onClick={() => preview.mutate(mapping)}>
              Preview
            </Button>
          </div>
        </div>
      </Card>
      {p ? (
        <Card title={`${p.rowCount} rows`}>
          <div className="stack">
            <div className="inv-map">
              {columns.map((i) => (
                <div className="inv-map-col" key={i}>
                  <strong className="small">{p.header?.[i] || `Column ${i + 1}`}</strong>
                  <span className="inv-sub">{p.sample.map((r) => r[i]).filter(Boolean).slice(0, 2).join(', ') || '—'}</span>
                  <Select
                    aria-label={`Column ${i + 1} is`}
                    value={(mapping ?? p.mapping)[i] ?? 'ignore'}
                    onChange={(e) => {
                      const next = [...(mapping ?? p.mapping)]
                      next[i] = e.target.value as InvCountField
                      setMapping(next)
                      preview.mutate(next)
                    }}
                  >
                    {INV_COUNT_FIELDS.filter((f) => f.id !== 'costEach' || access.costs).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </Select>
                </div>
              ))}
            </div>
            {p.problems.map((m) => (
              <Notice key={m} tone="warning">
                {m}
              </Notice>
            ))}
            {plan?.blocking.map((m) => (
              <Notice key={m} tone="error">
                {m}
              </Notice>
            ))}
            {plan?.warnings.map((m) => (
              <Notice key={m} tone="warning">
                {m}
              </Notice>
            ))}
          </div>
        </Card>
      ) : null}
      {plan ? (
        <Card title={`${changes} change${changes === 1 ? '' : 's'}`} flush>
          <div className="table-scroll">
            <table className="table compact inv-cards" data-testid="count-plan">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Product</th>
                  <th>Location</th>
                  <th className="inv-num">Now</th>
                  <th className="inv-num">Counted</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((r) => (
                  <tr key={r.row}>
                    <td className="mono" data-label="Row">
                      {r.row}
                    </td>
                    <td>
                      {r.productName ?? r.label}
                      {r.problem ? <span className="inv-sub inv-neg">{r.problem}</span> : null}
                    </td>
                    <td data-label="Location">{r.locationName ?? '—'}</td>
                    <td className="inv-num" data-label="Now">
                      {r.beforeUnits}
                    </td>
                    <td className="inv-num" data-label="Counted">
                      {r.units ?? '—'}
                      {r.costEachCents !== null && access.costs ? <span className="inv-sub">at {money(r.costEachCents)} each</span> : null}
                    </td>
                    <td>
                      <Badge tone={STATUS[r.status]!.tone}>{STATUS[r.status]!.label}</Badge>
                    </td>
                  </tr>
                ))}
                {whole
                  ? plan.missing.map((m) => (
                      <tr key={`${m.productId}-${m.locationId}`}>
                        <td className="mono">—</td>
                        <td>{m.productName}</td>
                        <td data-label="Location">{m.locationName}</td>
                        <td className="inv-num" data-label="Now">
                          {m.beforeUnits}
                        </td>
                        <td className="inv-num" data-label="Counted">
                          0
                        </td>
                        <td>
                          <Badge tone="warning">Not on the sheet</Badge>
                        </td>
                      </tr>
                    ))
                  : null}
              </tbody>
            </table>
          </div>
          <div className="card-body row between">
            <span className="muted small">Counts are in units: boxes for a case counted in boxes.</span>
            <div className="row">
              {apply.isError ? <span className="inv-neg small">{errorMessage(apply.error)}</span> : null}
              <Field label="Name this count" htmlFor="inv-count-source">
                <Input id="inv-count-source" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Year-end count" maxLength={200} />
              </Field>
              <Button variant="primary" disabled={!!plan.blocking.length || (!changes && !(whole && plan.missing.length))} loading={apply.isPending} onClick={() => apply.mutate()}>
                Apply count
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
      <Card title="Earlier counts" flush>
        {history.data?.counts.length ? (
          <ul className="feed">
            {history.data.counts.map((c) => (
              <li key={c.id}>
                <span className="feed-dot" />
                <span className="grow">
                  <span className="feed-what">{c.source || 'Stock count'}</span>
                  <span className="muted small">
                    {c.rowsApplied} set{c.shelvesZeroed ? `, ${c.shelvesZeroed} zeroed` : ''} · units {c.unitsBefore} → {c.unitsAfter}
                    {access.costs && c.costBeforeCents !== undefined ? ` · ${money(c.costBeforeCents)} → ${money(c.costAfterCents)}` : ''} · {[c.createdByName, formatInstant(c.createdAt, ws.org.timeZone)].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="card-body muted small">No counts yet.</div>
        )}
      </Card>
    </div>
  )
}

