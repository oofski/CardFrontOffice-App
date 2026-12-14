import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Card, Field, Notice, PageHead, Textarea } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { SubLink } from '../kit'
import './contacts.css'

type Kind = 'customers' | 'suppliers'

interface Preview {
  lines: Array<{ row: { row: number; name: string; email: string | null; warnings: string[] }; action: 'add' | 'update' | 'unchanged'; existingName: string | null; note: string | null }>
  counts: { add: number; update: number; unchanged: number }
  skipped: Array<{ row: number; label: string; reason: string }>
  rowsSeen: number
}

const ACTION_WORDS = { add: 'New', update: 'Fills in', unchanged: 'Already there' } as const

/**
 * IMPORT a spreadsheet of customers or suppliers (CSV, or rows copied from a
 * sheet). Nothing is saved until the preview has been read and Import pressed;
 * a name already in the directory is filled in, never duplicated.
 */
export function ImportContacts() {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const [kind, setKind] = useState<Kind>('customers')
  const [text, setText] = useState('')
  const [source, setSource] = useState('')
  const [done, setDone] = useState<string | null>(null)
  const history = useQuery({ queryKey: ['ws', ws.org.slug, 'contacts', 'imports'], queryFn: () => api.get<Array<{ id: string; kind: Kind; source: string; createdAt: string; summary: string }>>(orgApi(ws.org.slug, '/contacts-import')) })
  const preview = useMutation({ mutationFn: () => api.post<Preview>(orgApi(ws.org.slug, '/contacts-import/preview'), { kind, source, text }) })
  const run = useMutation({
    mutationFn: () => api.post<{ summary: string }>(orgApi(ws.org.slug, '/contacts-import'), { kind, source, text }),
    onSuccess: (r) => {
      setDone(r.summary)
      setText('')
      preview.reset()
      void qc.invalidateQueries({ queryKey: ['ws', ws.org.slug, 'contacts'] })
    }
  })
  const readFile = async (f: File | undefined) => {
    if (!f) return
    setSource(f.name)
    setText(await f.text())
    preview.reset()
    setDone(null)
  }
  const p = preview.data

  return (
    <div className="page">
      <PageHead title="Import contacts" sub={<SubLink to="">Back to contacts</SubLink>} />
      <div className="stack">
        <Card>
          <div className="stack">
            {done ? <Notice tone="success">Imported: {done}</Notice> : null}
            <fieldset className="choice-group">
              <legend>These are</legend>
              {(['customers', 'suppliers'] as const).map((k) => (
                <label key={k} className={`choice${kind === k ? ' is-on' : ''}`}>
                  <input type="radio" name="kind" checked={kind === k} onChange={() => { setKind(k); preview.reset() }} />
                  <span>
                    <strong>{k === 'customers' ? 'Customers' : 'Suppliers'}</strong>
                    <span className="muted small">{k === 'customers' ? 'Rows with no email, phone or address are skipped.' : 'A name on its own is enough.'}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="ct-drop">
              <Field label="Choose a CSV file" htmlFor="ct-file" hint="The first row should name the columns: Name, Email, Phone, Street, City, State, ZIP …">
                <input id="ct-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={(e) => void readFile(e.target.files?.[0])} />
              </Field>
              <Field label="Or paste the rows" htmlFor="ct-paste">
                <Textarea id="ct-paste" rows={6} value={text} onChange={(e) => { setText(e.target.value); setSource('Pasted rows'); preview.reset() }} placeholder={'Name,Email,Phone\nDemo Breaks,orders@example.test,555-010-0100'} />
              </Field>
            </div>
            {preview.isError ? <Notice tone="error">{errorMessage(preview.error)}</Notice> : null}
            {run.isError ? <Notice tone="error">{errorMessage(run.error)}</Notice> : null}
            <div className="row">
              <Button disabled={!text.trim()} loading={preview.isPending} onClick={() => preview.mutate()}>
                Preview
              </Button>
              <Button variant="primary" disabled={!p || p.counts.add + p.counts.update === 0} loading={run.isPending} onClick={() => run.mutate()}>
                {p ? `Import ${p.counts.add + p.counts.update}` : 'Import'}
              </Button>
            </div>
          </div>
        </Card>
        {p ? (
          <Card title={`${p.counts.add} new · ${p.counts.update} filled in · ${p.counts.unchanged} already there${p.skipped.length ? ` · ${p.skipped.length} skipped` : ''}`} flush>
            <div className="ct-import-lines">
              <table className="table ct-cards" data-testid="import-preview">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Name</th>
                    <th>What happens</th>
                  </tr>
                </thead>
                <tbody>
                  {p.lines.map((l) => (
                    <tr key={l.row.row}>
                      <td data-label="Row" className="mono">
                        {l.row.row}
                      </td>
                      <td>
                        <strong>{l.row.name}</strong>
                        {l.row.email ? <span className="ct-aka">{l.row.email}</span> : null}
                      </td>
                      <td data-label="What happens">
                        <Badge tone={l.action === 'add' ? 'success' : l.action === 'update' ? 'brand' : 'neutral'}>{ACTION_WORDS[l.action]}</Badge>{' '}
                        {l.existingName && l.existingName !== l.row.name ? <span className="muted small">{l.existingName}</span> : null}
                        {[l.note, ...l.row.warnings].filter(Boolean).map((w, i) => (
                          <span key={i} className="ct-aka">
                            {w}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                  {p.skipped.map((s) => (
                    <tr key={`s${s.row}`} className="ct-retired">
                      <td data-label="Row" className="mono">
                        {s.row}
                      </td>
                      <td>{s.label || '—'}</td>
                      <td data-label="What happens">Skipped: {s.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : null}
        <Card title="Earlier imports" flush>
          {history.data?.length ? (
            <ul className="feed">
              {history.data.map((h) => (
                <li key={h.id}>
                  <span className="feed-dot" />
                  <span className="grow">
                    <span className="feed-what">
                      {h.kind === 'customers' ? 'Customers' : 'Suppliers'} from {h.source || 'a sheet'}
                    </span>
                    <span className="muted small">
                      {h.summary} · {formatInstant(h.createdAt, ws.org.timeZone)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="card-body muted small">None yet.</div>
          )}
        </Card>
      </div>
    </div>
  )
}
