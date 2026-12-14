import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { parseMoneyToCents, streamPercentToPpm, streamPpmPercent, STREAM_STATEMENT_FIELDS, type StreamFeePeriod } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Empty, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay, formatInstant } from '../../lib/format'
import { money, useOverview, useRefreshStreaming, useStreamAccess, useStreamApi, type LedgerImport, type LedgerRow } from './api'

interface ImportsResponse {
  standing: string
  imports: LedgerImport[]
  trash: Array<{ id: string; filename: string; rowsRemoved: number; removedCents: number; rowsKept: number; deletedAt: string; deletedByName: string }>
  waiting: { rows: number; cents: number }
  staleRows: number
}

/** The Whatnot ledger: upload, what each upload said, the trash, rows waiting for a show, fee rates and statements. */
export function LedgerTab() {
  const url = useStreamApi()
  const access = useStreamAccess()
  const overview = useOverview()
  const refresh = useRefreshStreaming()
  const data = useQuery({ queryKey: ['streaming', 'ledger'], queryFn: () => api.get<ImportsResponse>(url('/ledger/imports')) })
  const fileRef = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState<LedgerImport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const [showWaiting, setShowWaiting] = useState(false)
  const tz = overview.data?.timeZone

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try {
      await fn()
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const uploadFile = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return setError('Choose the ledger CSV first.')
    const form = new FormData()
    form.append('file', file)
    await act('upload', async () => {
      setResult(await api.post<LedgerImport>(url('/ledger/imports'), form))
      if (fileRef.current) fileRef.current.value = ''
    })
  }

  const download = async (id: string) => {
    await act(`dl${id}`, async () => {
      const r = await api.get<{ url: string }>(url(`/ledger/imports/${id}/file`))
      window.open(r.url, '_blank', 'noopener')
    })
  }

  if (data.isLoading) return <CenterLoader />
  if (data.error || !data.data) return <Notice tone="error">{errorMessage(data.error)}</Notice>
  const d = data.data
  return (
    <div className="stack">
      {access.ledgerManage ? (
        <Card title="Upload the Whatnot ledger">
          <div className="stack">
            <p className="muted small">
              In Whatnot, download the ledger (transactions) CSV for a week or a month and upload it here. Rows already uploaded are recognised and skipped, so overlapping files are safe. Each row
              is filed to the show whose times hold it.
            </p>
            <div className="row st-upload">
              <input ref={fileRef} type="file" accept=".csv,text/csv" aria-label="Ledger CSV" data-testid="ledger-file" />
              <Button variant="primary" loading={busy === 'upload'} onClick={uploadFile} data-testid="ledger-upload">
                Upload
              </Button>
            </div>
            {result ? (
              <Notice tone={result.warnings.length ? 'warning' : 'success'}>
                <strong>{result.filename}</strong>: {result.rowsNew ?? result.rowsImported} new row{(result.rowsNew ?? result.rowsImported) === 1 ? '' : 's'}, {result.rowsDuplicate} already held
                {result.rowsQuarantined ? `, ${result.rowsQuarantined} could not be read` : ''}.
                {result.warnings.length ? (
                  <ul className="st-warnings">
                    {result.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                ) : null}
              </Notice>
            ) : null}
          </div>
        </Card>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      <Card
        title="Uploads"
        actions={
          access.ledgerManage ? (
            <Button size="sm" loading={busy === 'reattr'} onClick={() => act('reattr', () => api.post(url('/ledger/reattribute')))} title="File every row to its show again">
              Re-attribute
            </Button>
          ) : null
        }
        flush
      >
        <p className="muted small st-pad">{d.standing}</p>
        {d.waiting.rows ? (
          <div className="st-pad">
            <Notice tone="warning">
              {d.waiting.rows} row{d.waiting.rows === 1 ? '' : 's'} ({money(d.waiting.cents)}) waiting for a show.{' '}
              <Button size="sm" variant="ghost" onClick={() => setShowWaiting(true)}>
                See them
              </Button>
            </Notice>
          </div>
        ) : null}
        {d.staleRows ? <p className="muted small st-pad">{d.staleRows} rows were read by an older version of the rules; Re-attribute refreshes where they are filed.</p> : null}
        {d.imports.length === 0 ? (
          <Empty title="No uploads yet" />
        ) : (
          <table className="table st-cards" data-testid="ledger-imports">
            <thead>
              <tr>
                <th>File</th>
                <th>Covers</th>
                <th className="num">Rows</th>
                <th>Uploaded</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.imports.map((i) => (
                <tr key={i.id}>
                  <td data-label="File" className="st-card-head">
                    {i.filename} {i.warnings.length ? <Badge tone="warning">{i.warnings.length} warning{i.warnings.length === 1 ? '' : 's'}</Badge> : null}
                    {i.rowsQuarantined ? <Badge tone="danger">{i.rowsQuarantined} unreadable</Badge> : null}
                  </td>
                  <td data-label="Covers">
                    {i.firstOccurredAt ? `${formatInstant(i.firstOccurredAt, tz, { withYear: false })} – ${formatInstant(i.lastOccurredAt, tz, { withYear: false })}` : '—'}
                  </td>
                  <td data-label="Rows" className="num">
                    {i.rowsImported}
                  </td>
                  <td data-label="Uploaded">
                    {formatInstant(i.createdAt, tz)} · {i.createdByName}
                    {i.uploads > 1 ? ` (${i.uploads} times)` : ''}
                  </td>
                  <td className="st-cell-action">
                    <span className="row">
                      <Button size="sm" variant="ghost" onClick={() => setViewing(i.id)}>
                        Details
                      </Button>
                      {i.hasFile ? (
                        <Button size="sm" variant="ghost" loading={busy === `dl${i.id}`} onClick={() => download(i.id)}>
                          File
                        </Button>
                      ) : null}
                      {access.ledgerManage ? (
                        <Button size="sm" variant="ghost" loading={busy === `del${i.id}`} onClick={() => act(`del${i.id}`, () => api.del(url(`/ledger/imports/${i.id}`)))}>
                          Delete
                        </Button>
                      ) : null}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {d.trash.length ? (
        <Card title="Deleted uploads" flush>
          <table className="table st-cards">
            <thead>
              <tr>
                <th>File</th>
                <th className="num">Rows removed</th>
                <th>Deleted</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.trash.map((t) => (
                <tr key={t.id}>
                  <td data-label="File" className="st-card-head">
                    {t.filename}
                  </td>
                  <td data-label="Rows removed" className="num">
                    {t.rowsRemoved} ({money(t.removedCents)})
                  </td>
                  <td data-label="Deleted">
                    {formatInstant(t.deletedAt, tz)} · {t.deletedByName}
                  </td>
                  <td className="st-cell-action">
                    {access.ledgerManage ? (
                      <Button size="sm" loading={busy === `res${t.id}`} onClick={() => act(`res${t.id}`, () => api.post(url(`/ledger/trash/${t.id}/restore`)))}>
                        Restore
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      <FeePeriods />
      <Statements />
      {viewing ? <ImportDetail id={viewing} onClose={() => setViewing(null)} /> : null}
      {showWaiting ? <WaitingRows onClose={() => setShowWaiting(false)} /> : null}
    </div>
  )
}

function ImportDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const url = useStreamApi()
  const q = useQuery({
    queryKey: ['streaming', 'ledger', id],
    queryFn: () => api.get<LedgerImport & { quarantine: Array<{ lineNumber: number; raw: string; reason: string }>; buckets: Array<{ bucket: string; label: string; rows: number; cents: number }> }>(url(`/ledger/imports/${id}`))
  })
  return (
    <Modal title={q.data?.filename ?? 'Upload'} onClose={onClose}>
      {!q.data ? (
        <CenterLoader />
      ) : (
        <div className="stack">
          <p className="muted small">
            {q.data.rowsParsed} lines read · {q.data.rowsImported} rows brought in · {q.data.rowsDuplicate} already held · {q.data.rowsRepaired} repaired · {q.data.rowsQuarantined} unreadable
          </p>
          {q.data.warnings.length ? (
            <Notice tone="warning">
              <ul className="st-warnings">
                {q.data.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
          <dl className="kv">
            {q.data.buckets.map((b) => (
              <Line key={b.bucket} label={`${b.label} (${b.rows})`} value={money(b.cents)} />
            ))}
          </dl>
          {q.data.quarantine.length ? (
            <div>
              <strong>Lines that could not be read</strong>
              <ul className="st-quarantine">
                {q.data.quarantine.map((l) => (
                  <li key={l.lineNumber}>
                    <span className="muted small">
                      Line {l.lineNumber}: {l.reason}
                    </span>
                    <code>{l.raw}</code>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
    </>
  )
}

function WaitingRows({ onClose }: { onClose: () => void }) {
  const url = useStreamApi()
  const overview = useOverview()
  const q = useQuery({ queryKey: ['streaming', 'ledger', 'waiting'], queryFn: () => api.get<{ rows: LedgerRow[] }>(url('/ledger/rows?waiting=1')) })
  return (
    <Modal title="Waiting for a show" onClose={onClose}>
      <p className="muted small">These rows fall outside every logged show. Log the show they belong to (Shows → Log a show) and they are filed to it.</p>
      {!q.data ? (
        <CenterLoader />
      ) : (
        <ul className="st-quarantine">
          {q.data.rows.map((r) => (
            <li key={r.id}>
              <span className="muted small">
                {formatInstant(r.occurredAt, overview.data?.timeZone)} · {r.bucketLabel} · {money(r.amountCents)}
              </span>
              <span>{r.message}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

/** The fee rates in force: the gross and the fees are worked back from each payout with them. */
function FeePeriods() {
  const url = useStreamApi()
  const access = useStreamAccess()
  const refresh = useRefreshStreaming()
  const q = useQuery({ queryKey: ['streaming', 'fee-periods'], queryFn: () => api.get<{ periods: StreamFeePeriod[] }>(url('/fee-periods')) })
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!q.data) return null
  const remove = async (id: string) => {
    try {
      await api.del(url(`/fee-periods/${id}`))
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  return (
    <Card
      title="Whatnot fee rates"
      actions={
        access.ledgerManage ? (
          <Button size="sm" onClick={() => setAdding(true)}>
            Add rates
          </Button>
        ) : null
      }
      flush
    >
      <p className="muted small st-pad">Without a period, the standard rates are used: 8% commission, 2.9% + 30¢ processing on the order with 5.18% tax.</p>
      {q.data.periods.length ? (
        <table className="table st-cards">
          <thead>
            <tr>
              <th>From</th>
              <th>To</th>
              <th>Applies to</th>
              <th className="num">Commission</th>
              <th className="num">Processing</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {q.data.periods.map((p) => (
              <tr key={p.id}>
                <td data-label="From" className="st-card-head">
                  {formatDay(p.fromDate)}
                </td>
                <td data-label="To">{p.toDate ? formatDay(p.toDate) : 'onwards'}</td>
                <td data-label="Applies to">{p.scope === 'all' ? 'Everything' : p.scope === 'break_spots' ? 'Break spots' : 'Whole products'}</td>
                <td data-label="Commission" className="num">
                  {streamPpmPercent(p.commissionPpm)}
                </td>
                <td data-label="Processing" className="num">
                  {streamPpmPercent(p.processingPpm)} + {p.processingFlatCents}¢
                </td>
                <td className="st-cell-action">
                  {access.ledgerManage ? (
                    <Button size="sm" variant="ghost" onClick={() => remove(p.id)}>
                      Remove
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {adding ? <FeePeriodModal onClose={() => setAdding(false)} /> : null}
    </Card>
  )
}

function FeePeriodModal({ onClose }: { onClose: () => void }) {
  const url = useStreamApi()
  const refresh = useRefreshStreaming()
  const [form, setForm] = useState({ fromDate: '', toDate: '', commission: '8', tax: '5.18', processing: '2.9', flat: '30', scope: 'all' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })
  const save = async () => {
    setError(null)
    const c = streamPercentToPpm(form.commission)
    const t = streamPercentToPpm(form.tax)
    const p = streamPercentToPpm(form.processing)
    if (c === null || t === null || p === null || !/^\d{1,3}$/.test(form.flat)) return setError('Enter each rate as a percentage, and the flat charge in cents.')
    setBusy(true)
    try {
      await api.post(url('/fee-periods'), { fromDate: form.fromDate, toDate: form.toDate || null, commissionPpm: c, taxPpm: t, processingPpm: p, processingFlatCents: Number(form.flat), scope: form.scope })
      await refresh()
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title="Whatnot fee rates"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="st-times">
          <Field label="From">
            <Input type="date" value={form.fromDate} onChange={set('fromDate')} />
          </Field>
          <Field label="To" hint="Blank: onwards.">
            <Input type="date" value={form.toDate} onChange={set('toDate')} />
          </Field>
        </div>
        <Field label="Applies to">
          <Select value={form.scope} onChange={set('scope')}>
            <option value="all">Everything</option>
            <option value="break_spots">Break spots</option>
            <option value="whole_products">Whole products</option>
          </Select>
        </Field>
        <div className="st-times">
          <Field label="Commission %">
            <Input inputMode="decimal" value={form.commission} onChange={set('commission')} />
          </Field>
          <Field label="Sales tax %">
            <Input inputMode="decimal" value={form.tax} onChange={set('tax')} />
          </Field>
        </div>
        <div className="st-times">
          <Field label="Processing %">
            <Input inputMode="decimal" value={form.processing} onChange={set('processing')} />
          </Field>
          <Field label="Flat charge (cents)">
            <Input inputMode="numeric" value={form.flat} onChange={set('flat')} />
          </Field>
        </div>
        {error ? <Notice tone="error">{error}</Notice> : null}
      </div>
    </Modal>
  )
}

interface Statement {
  id: string
  fromDate: string
  toDate: string
  note: string
  grossSalesCents: number | null
  feesCents: number | null
  tipsCents: number | null
  shippingCents: number | null
  refundsCents: number | null
  payoutCents: number | null
  ledger: Record<string, number>
}

/** Whatnot's own statement, typed in, against what the ledger says for the same days. */
function Statements() {
  const url = useStreamApi()
  const access = useStreamAccess()
  const q = useQuery({ queryKey: ['streaming', 'statements'], queryFn: () => api.get<{ statements: Statement[] }>(url('/statements')) })
  const [adding, setAdding] = useState(false)
  if (!q.data) return null
  return (
    <Card
      title="Statements"
      actions={
        access.ledgerManage ? (
          <Button size="sm" onClick={() => setAdding(true)}>
            Add a statement
          </Button>
        ) : null
      }
    >
      {q.data.statements.length === 0 ? (
        <p className="muted small">Type in the totals from a Whatnot statement to check the uploaded ledger covers the same money.</p>
      ) : (
        <div className="stack">
          {q.data.statements.map((s) => (
            <div key={s.id} className="st-statement-card">
              <strong>
                {formatDay(s.fromDate)} – {formatDay(s.toDate)}
              </strong>
              <table className="table st-cards">
                <thead>
                  <tr>
                    <th>Figure</th>
                    <th className="num">Statement</th>
                    <th className="num">Ledger</th>
                    <th className="num">Gap</th>
                  </tr>
                </thead>
                <tbody>
                  {STREAM_STATEMENT_FIELDS.filter((f) => s[f.key] !== null).map((f) => {
                    const stated = s[f.key] as number
                    const ledger = s.ledger[f.key] ?? 0
                    return (
                      <tr key={f.key}>
                        <td data-label="Figure" className="st-card-head">
                          {f.label}
                        </td>
                        <td data-label="Statement" className="num">
                          {money(stated)}
                        </td>
                        <td data-label="Ledger" className="num">
                          {money(ledger)}
                        </td>
                        <td data-label="Gap" className={`num ${ledger - stated !== 0 ? 'st-neg' : ''}`}>
                          {money(ledger - stated)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
      {adding ? <StatementModal onClose={() => setAdding(false)} /> : null}
    </Card>
  )
}

function StatementModal({ onClose }: { onClose: () => void }) {
  const url = useStreamApi()
  const refresh = useRefreshStreaming()
  const [fromDate, setFrom] = useState('')
  const [toDate, setTo] = useState('')
  const [vals, setVals] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setError(null)
    const body: Record<string, unknown> = { fromDate, toDate }
    for (const f of STREAM_STATEMENT_FIELDS) {
      const v = (vals[f.key] ?? '').trim()
      if (!v) continue
      const neg = v.startsWith('-') || v.startsWith('(')
      const c = parseMoneyToCents(v.replace(/[()-]/g, ''))
      if (c === null) return setError(`${f.label} is not an amount.`)
      body[f.key] = neg ? -c : c
    }
    setBusy(true)
    try {
      await api.post(url('/statements'), body)
      await refresh()
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title="Add a statement"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="st-times">
          <Field label="From">
            <Input type="date" value={fromDate} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <Input type="date" value={toDate} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        <div className="grid-2">
          {STREAM_STATEMENT_FIELDS.map((f) => (
            <Field key={f.key} label={f.label}>
              <Input inputMode="decimal" value={vals[f.key] ?? ''} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} placeholder="leave blank if not shown" />
            </Field>
          ))}
        </div>
        {error ? <Notice tone="error">{error}</Notice> : null}
      </div>
    </Modal>
  )
}
