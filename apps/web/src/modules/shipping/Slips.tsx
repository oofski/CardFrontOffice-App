import { useRef, useState } from 'react'
import { Badge, Button, Card, CenterLoader, Checkbox, Empty, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { SHIP_SPORT_LABELS, SHIP_SPORTS, businessToday } from '@cfo/domain'
import { api } from '../../lib/api'
import { formatDay, formatInstant } from '../../lib/format'
import { useEntitlements, usePermission, useWorkspace } from '../../lib/session'
import { SubLink, useSubPath } from '../kit'
import { ErrorLine, money, plural, useSlipOpener } from './common'
import { useShip, useShipWrite, type CrewSheet, type DeletePlan, type FloorResponse, type ImportRecord, type ShowSummary, type Warning } from './data'

/**
 * Packing slips: uploading a show's slips, naming and finishing shows, the
 * flags the slip reader raised, handing breaks to the crew, and the upload
 * history.
 */
export function Slips() {
  const sub = useSubPath()
  const inner = sub[1] ?? ''
  const manage = usePermission('shipping.manage')
  const ent = useEntitlements()
  const flags = useShip<Warning[]>(ent.can('shipping.packingSlips') ? '/warnings' : null)
  const open = (flags.data ?? []).filter((w) => w.status === 'open').length
  const tabs = [
    { to: 'slips', label: manage ? 'Upload & shows' : 'Shows', key: '' },
    { to: 'slips/flags', label: 'Flags', key: 'flags', badge: open || undefined },
    { to: 'slips/crew', label: 'Crew', key: 'crew', hidden: !ent.can('shipping.crewHandout') },
    { to: 'slips/history', label: 'History', key: 'history', hidden: !manage || !ent.can('shipping.showReports') }
  ].filter((t) => !t.hidden)
  return (
    <div className="stack">
      <div className="ship-switch" role="tablist" aria-label="Packing slips">
        {tabs.map((t) => (
          <SubLink key={t.key} to={t.to} exact className={`ship-switch-btn${inner === t.key ? ' on' : ''}`}>
            {t.label}
            {t.badge ? <span className="ship-switch-badge">{t.badge}</span> : null}
          </SubLink>
        ))}
      </div>
      {inner === 'flags' ? <Flags warnings={flags.data ?? null} loading={flags.isLoading} error={flags.error} /> : null}
      {inner === 'crew' && ent.can('shipping.crewHandout') ? <Crew /> : null}
      {inner === 'crew' && !ent.can('shipping.crewHandout') ? <TeamOnly what="Handing breaks out to the crew" /> : null}
      {inner === 'history' ? <History /> : null}
      {inner === '' ? <UploadAndShows /> : null}
    </div>
  )
}

function TeamOnly({ what }: { what: string }) {
  return (
    <Card>
      <Empty title="Part of the Team plan">{what} comes with the Team plan.</Empty>
    </Card>
  )
}

/* ------------------------------------------------------------ upload */

interface UploadResult {
  importId: string
  showIds: string[]
  counts: { customers: number; breaks: number; teamSlots: number; shipments: number; warnings: number; giveaways: number; cardValueCents: number }
  carriedForward: boolean
  warnings: string[]
}

function UploadAndShows() {
  const ws = useWorkspace()
  const manage = usePermission('shipping.manage')
  const floor = useShip<FloorResponse>('/floor')
  const fileRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [name, setName] = useState('')
  const [date, setDate] = useState(() => businessToday(ws.org.timeZone))
  const [sport, setSport] = useState('auto')
  const [replace, setReplace] = useState('')
  const [result, setResult] = useState<UploadResult | null>(null)
  const [editing, setEditing] = useState<ShowSummary | null>(null)
  const [deleting, setDeleting] = useState<ShowSummary | null>(null)
  const [clearing, setClearing] = useState(false)
  const upload = useShipWrite<FormData, UploadResult>(
    (fd, url) => api.post(url('/imports'), fd),
    (r) => {
      setResult(r)
      setFiles([])
      setName('')
      setReplace('')
      if (fileRef.current) fileRef.current.value = ''
    }
  )
  const activate = useShipWrite<string>((id, url) => api.post(url(`/shows/${id}/activate`)))
  const slip = useSlipOpener()

  const shows = floor.data?.shows ?? []
  const submit = () => {
    const fd = new FormData()
    fd.append('name', name)
    fd.append('eventDate', date)
    fd.append('sport', sport)
    if (replace) fd.append('replaceShowId', replace)
    for (const f of files) fd.append('files', f, f.name)
    setResult(null)
    upload.mutate(fd)
  }

  return (
    <div className="stack">
      {manage ? (
        <Card title="Upload packing slips">
          <div className="stack">
            <p className="small muted">
              The marketplace's packing-slip PDF for a show: one page or more per buyer. Each PDF becomes a show on the floor, read into breaks, buyers and packages.
            </p>
            <Field label="Packing-slip PDFs" hint="Up to 10 at a time, 40 MB each.">
              <input
                ref={fileRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="input ship-file"
                data-testid="slip-input"
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              />
            </Field>
            <div className="grid-2">
              <Field label="Show name" hint="Optional. Otherwise it is read from the slips.">
                <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Friday night breaks" />
              </Field>
              <Field label="Show date">
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="League">
                <Select value={sport} onChange={(e) => setSport(e.target.value)}>
                  <option value="auto">Work it out from the teams</option>
                  {SHIP_SPORTS.map((s) => (
                    <option key={s} value={s}>
                      {SHIP_SPORT_LABELS[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="This upload is" hint={replace ? 'The show keeps its place and the work already done on it.' : undefined}>
                <Select value={replace} onChange={(e) => setReplace(e.target.value)}>
                  <option value="">A new show</option>
                  {shows.map((s) => (
                    <option key={s.id} value={s.id}>
                      A corrected copy of {s.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="row">
              <Button variant="primary" disabled={!files.length} loading={upload.isPending} onClick={submit}>
                {upload.isPending ? 'Reading the slips…' : files.length > 1 ? `Upload ${files.length} PDFs` : 'Upload'}
              </Button>
            </div>
            <ErrorLine error={upload.error} />
            {result ? (
              <Notice tone={result.warnings.length ? 'warning' : 'success'}>
                <strong>{result.carriedForward ? 'Corrected copy read. Work already done was carried over.' : `Read ${plural(result.showIds.length, 'show')}.`}</strong>{' '}
                {plural(result.counts.shipments, 'package')} for {plural(result.counts.customers, 'buyer')}, {plural(result.counts.breaks, 'break')}, {plural(result.counts.teamSlots, 'card')}
                {result.counts.giveaways ? ` (${result.counts.giveaways} giveaways)` : ''}, {money(result.counts.cardValueCents)}.
                {result.warnings.length ? (
                  <>
                    {' '}
                    {plural(result.warnings.length, 'flag')} to check: <SubLink to="slips/flags">see the flags</SubLink>.
                  </>
                ) : null}
              </Notice>
            ) : null}
          </div>
        </Card>
      ) : null}

      <Card title="Shows on the floor" flush>
        {floor.isLoading ? (
          <CenterLoader />
        ) : shows.length ? (
          <table className="table ship-cards">
            <thead>
              <tr>
                <th>Show</th>
                <th>Date</th>
                <th>Packages</th>
                <th>Slip</th>
                {manage ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {shows.map((s) => (
                <tr key={s.id} data-testid="slip-show-row">
                  <td data-label="Show" className="ship-card-head">
                    <strong>{s.label}</strong> {s.id === floor.data?.activeShowId ? <Badge tone="brand">Being worked</Badge> : null}
                    <div className="small muted">
                      {s.filename}
                      {s.sport ? ` · ${SHIP_SPORT_LABELS[s.sport]}` : ''}
                    </div>
                  </td>
                  <td data-label="Date">{formatDay(s.eventDate)}</td>
                  <td data-label="Packages">
                    {s.packagesPacked}/{s.packages} packed · {s.packagesOut} sent
                  </td>
                  <td data-label="Slip">
                    {s.hasSlip ? (
                      <button type="button" className="link-button" onClick={() => slip.open(s.id)}>
                        Open ({plural(s.slipPages, 'page')})
                      </button>
                    ) : (
                      <span className="muted">Cleared</span>
                    )}
                  </td>
                  {manage ? (
                    <td data-label="" className="ship-actions">
                      {s.id !== floor.data?.activeShowId ? (
                        <Button size="sm" onClick={() => activate.mutate(s.id)} loading={activate.isPending && activate.variables === s.id}>
                          Work this show
                        </Button>
                      ) : null}
                      <Button size="sm" variant="ghost" onClick={() => setEditing(s)}>
                        Rename
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDeleting(s)}>
                        Delete
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty title="No shows on the floor" />
        )}
      </Card>
      <ErrorLine error={activate.error ?? slip.error ?? floor.error} />

      {manage ? <Settings photosRequired={floor.data?.photosRequired ?? false} /> : null}

      {manage && shows.length ? (
        <Card title="Clear the floor">
          <div className="row between wrap">
            <p className="small muted">Take every show off the floor at once, with its slips and photos. Saved reports and the upload history stay.</p>
            <Button variant="danger" onClick={() => setClearing(true)}>
              Clear the floor
            </Button>
          </div>
        </Card>
      ) : null}

      {editing ? <EditShow show={editing} onClose={() => setEditing(null)} /> : null}
      {deleting ? <DeleteShow show={deleting} onClose={() => setDeleting(null)} /> : null}
      {clearing ? <ClearFloor onClose={() => setClearing(false)} /> : null}
    </div>
  )
}

function Settings({ photosRequired }: { photosRequired: boolean }) {
  const save = useShipWrite<boolean>((v, url) => api.patch(url('/settings'), { photosRequired: v }))
  return (
    <Card title="Bench rules">
      <Checkbox
        label="Require pack photos"
        hint="A package cannot be marked packed at the bench until it has a products photo and a box photo, unless the packer writes why."
        checked={photosRequired}
        disabled={save.isPending}
        onChange={(e) => save.mutate(e.target.checked)}
      />
      <ErrorLine error={save.error} />
    </Card>
  )
}

function EditShow({ show, onClose }: { show: ShowSummary; onClose: () => void }) {
  const [name, setName] = useState(show.name ?? '')
  const [date, setDate] = useState(show.eventDate ?? '')
  const save = useShipWrite<void>((_v, url) => api.patch(url(`/shows/${show.id}`), { name: name.trim() || null, eventDate: date }), onClose)
  return (
    <Modal
      title="Rename the show"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Name" hint={`Blank uses the name on the slips: ${show.eventName}`}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </Field>
        <Field label="Show date">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <ErrorLine error={save.error} />
      </div>
    </Modal>
  )
}

function DeleteShow({ show, onClose }: { show: ShowSummary; onClose: () => void }) {
  const plan = useShip<DeletePlan>(`/imports/${show.importId}/delete-plan`)
  const [ack, setAck] = useState(false)
  const del = useShipWrite<void>((_v, url) => api.del(url(`/imports/${show.importId}${ack ? '?acknowledged=1' : ''}`)), onClose)
  const p = plan.data
  return (
    <Modal
      title="Delete this upload?"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={!p || (p.needsAcknowledgement && !ack)} loading={del.isPending} onClick={() => del.mutate()}>
            Delete
          </Button>
        </>
      }
    >
      {plan.isLoading ? (
        <CenterLoader />
      ) : p ? (
        <div className="stack">
          <p>
            “{p.name}” goes, with {p.shows.length > 1 ? `its ${p.shows.length} shows (${p.shows.join(', ')})` : 'its show'}: {plural(p.packages, 'package')} and {plural(p.cards, 'card')}. Its slips and pack photos are deleted too.
          </p>
          {p.needsAcknowledgement ? (
            <>
              <Notice tone="warning">
                Real work would be thrown away: {p.packagesPacked} packed, {p.cardsWorked} cards bagged or picked{p.liveClaims ? `, ${p.liveClaims} on a bench right now` : ''}.
              </Notice>
              <Checkbox label="I understand this work is lost" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            </>
          ) : null}
          <p className="small muted">To replace it with a corrected copy instead, upload the new PDF as “A corrected copy of {show.label}”: the work done so far is kept.</p>
        </div>
      ) : null}
      <ErrorLine error={plan.error ?? del.error} />
    </Modal>
  )
}

function ClearFloor({ onClose }: { onClose: () => void }) {
  const [typed, setTyped] = useState('')
  const clear = useShipWrite<void>((_v, url) => api.post(url('/clear-floor'), { confirm: 'CLEAR' }), onClose)
  return (
    <Modal
      title="Clear the whole floor?"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={typed !== 'CLEAR'} loading={clear.isPending} onClick={() => clear.mutate()}>
            Clear the floor
          </Button>
        </>
      }
    >
      <div className="stack">
        <p>Every show, package and pack photo leaves the floor. Finish a show instead to keep its report.</p>
        <Field label="Type CLEAR to confirm">
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </Field>
        <ErrorLine error={clear.error} />
      </div>
    </Modal>
  )
}

/* ------------------------------------------------------------- flags */

function Flags({ warnings, loading, error }: { warnings: Warning[] | null; loading: boolean; error: unknown }) {
  const canPack = usePermission('shipping.pack')
  const ws = useWorkspace()
  const [showHandled, setShowHandled] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const save = useShipWrite<{ id: string; status: 'open' | 'handled'; note?: string }>(({ id, ...b }, url) => api.patch(url(`/warnings/${id}`), b))
  if (loading) return <CenterLoader />
  if (error) return <ErrorLine error={error} />
  const list = (warnings ?? []).filter((w) => showHandled || w.status === 'open')
  const handled = (warnings ?? []).length - (warnings ?? []).filter((w) => w.status === 'open').length
  return (
    <Card
      title="What the slip reader was not sure of"
      actions={handled ? <Checkbox label={`Show ${handled} handled`} checked={showHandled} onChange={(e) => setShowHandled(e.target.checked)} /> : null}
    >
      {list.length ? (
        <ul className="ship-flags">
          {list.map((w) => (
            <li key={w.id} className={`ship-flag ${w.status}`} data-testid="flag-row">
              <div className="row between wrap">
                <strong>{w.message}</strong>
                {w.status === 'handled' ? <Badge tone="success">Handled</Badge> : <Badge tone="warning">Open</Badge>}
              </div>
              <span className="small muted">
                {w.showLabel}
                {w.page ? ` · page ${w.page}` : ''}
              </span>
              {w.rawText ? <code className="ship-raw">{w.rawText}</code> : null}
              {w.status === 'handled' ? (
                <span className="small muted">
                  {w.handledBy ? `${w.handledBy}, ` : ''}
                  {formatInstant(w.handledAt, ws.org.timeZone, { withYear: false })}
                  {w.note ? ` · ${w.note}` : ''}
                </span>
              ) : null}
              {canPack ? (
                w.status === 'open' ? (
                  <div className="row wrap">
                    <Input
                      className="grow"
                      placeholder="What did you do about it? (optional)"
                      value={notes[w.id] ?? ''}
                      onChange={(e) => setNotes({ ...notes, [w.id]: e.target.value })}
                      maxLength={500}
                      aria-label="Note"
                    />
                    <Button size="sm" onClick={() => save.mutate({ id: w.id, status: 'handled', note: notes[w.id] || undefined })} disabled={save.isPending}>
                      Mark handled
                    </Button>
                  </div>
                ) : (
                  <div>
                    <Button size="sm" variant="ghost" onClick={() => save.mutate({ id: w.id, status: 'open' })} disabled={save.isPending}>
                      Re-open
                    </Button>
                  </div>
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <Empty title="Nothing to check">Every line of the slips was read cleanly{handled ? ', or has been handled' : ''}.</Empty>
      )}
      <ErrorLine error={save.error} />
    </Card>
  )
}

/* -------------------------------------------------------------- crew */

function Crew() {
  const q = useShip<CrewSheet>('/crew')
  const [who, setWho] = useState<Record<string, string>>({})
  const assign = useShipWrite<{ breakId: string; userId: string }>(({ breakId, userId }, url) => api.post(url(`/breaks/${breakId}/crew`), { userId }))
  const remove = useShipWrite<string>((id, url) => api.del(url(`/crew/${id}`)))
  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <ErrorLine error={q.error} />
  const c = q.data
  if (!c.breaks.length) return <Card><Empty title="No breaks to hand out">The show being worked has no breaks.</Empty></Card>
  return (
    <Card title={`Who sorts which break · ${c.unassignedBreaks} not handed out`} flush>
      <table className="table ship-cards">
        <thead>
          <tr>
            <th>Break</th>
            <th>Cards</th>
            <th>Crew</th>
            {c.canManage ? <th>Hand to</th> : null}
          </tr>
        </thead>
        <tbody>
          {c.breaks.map((b) => {
            const mine = c.assignments.filter((a) => a.breakId === b.id)
            return (
              <tr key={b.id}>
                <td data-label="Break" className="ship-card-head">
                  <SubLink to={`orders/break/${b.id}`}>{b.breakLabel}</SubLink> {b.ready ? <Badge tone="success">Off the bench</Badge> : null}
                </td>
                <td data-label="Cards">
                  {b.cards}
                  {b.valueCents !== null ? <span className="muted small"> · {money(b.valueCents)}</span> : null}
                </td>
                <td data-label="Crew">
                  {mine.length ? (
                    <span className="row wrap">
                      {mine.map((a) => (
                        <span key={a.id} className="ship-pill on">
                          {a.name}
                          {c.canManage ? (
                            <button type="button" className="ship-pill-x" aria-label={`Take ${b.breakLabel} from ${a.name}`} onClick={() => remove.mutate(a.id)}>
                              ×
                            </button>
                          ) : null}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="muted">Nobody yet</span>
                  )}
                </td>
                {c.canManage ? (
                  <td data-label="Hand to">
                    <span className="row">
                      <Select value={who[b.id] ?? ''} onChange={(e) => setWho({ ...who, [b.id]: e.target.value })} aria-label={`Hand ${b.breakLabel} to`}>
                        <option value="">Choose…</option>
                        {c.members.map((m) => (
                          <option key={m.userId} value={m.userId}>
                            {m.name}
                          </option>
                        ))}
                      </Select>
                      <Button size="sm" disabled={!who[b.id] || assign.isPending} onClick={() => assign.mutate({ breakId: b.id, userId: who[b.id]! })}>
                        Add
                      </Button>
                    </span>
                  </td>
                ) : null}
              </tr>
            )
          })}
        </tbody>
      </table>
      <ErrorLine error={assign.error ?? remove.error} />
    </Card>
  )
}

/* ----------------------------------------------------------- history */

function History() {
  const ws = useWorkspace()
  const q = useShip<ImportRecord[]>('/imports')
  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <ErrorLine error={q.error} />
  if (!q.data.length) return <Card><Empty title="No uploads yet" /></Card>
  return (
    <Card title="Every upload" flush>
      <table className="table ship-cards">
        <thead>
          <tr>
            <th>Upload</th>
            <th>When</th>
            <th>Read</th>
            <th>On the floor</th>
          </tr>
        </thead>
        <tbody>
          {q.data.map((i) => (
            <tr key={i.id}>
              <td data-label="Upload" className="ship-card-head">
                <strong>{i.name}</strong>
                <div className="small muted">
                  {i.filename}
                  {i.carriedFrom ? ' · corrected copy' : ''}
                </div>
              </td>
              <td data-label="When">{formatInstant(i.createdAt, ws.org.timeZone)}</td>
              <td data-label="Read">
                {plural(i.counts.shipments ?? 0, 'package')}, {plural(i.counts.teamSlots ?? 0, 'card')}
                {i.counts.warnings ? `, ${plural(i.counts.warnings, 'flag')}` : ''}
              </td>
              <td data-label="On the floor">{i.onFloor ? <Badge tone="brand">Yes</Badge> : <span className="muted">Finished or removed</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}
