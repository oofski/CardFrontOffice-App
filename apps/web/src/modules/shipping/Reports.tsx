import { useState } from 'react'
import { Badge, Button, Card, CenterLoader, Empty, Field, Input, Modal, Notice, Select, Textarea } from '@cfo/ui'
import { SHIP_EXPORT_KINDS, SHIP_EXPORT_LABELS, SHIP_STAGE_LABELS, SHIP_STAGES, addDays, businessToday, type ShipBatchUrl } from '@cfo/domain'
import { api } from '../../lib/api'
import { formatDay, formatInstant } from '../../lib/format'
import { usePermission, useWorkspace } from '../../lib/session'
import { SubLink, useSubPath } from '../kit'
import { ErrorLine, ScopeSelect, StageBadge, Tile, money, plural, scopeQuery, useScope } from './common'
import { useShip, useShipUrl, useShipWrite, type CalendarMonth, type FloorResponse, type SalesResponse, type SnapshotDetail, type SnapshotSummary } from './data'

/**
 * Reports: sales for a show or the whole floor, CSV exports, the reports
 * saved when a show is finished, a calendar of shows, who did what at the
 * bench, and reading a carrier's tracking file onto the packages.
 */
export function Reports() {
  const sub = useSubPath()
  const manage = usePermission('shipping.manage')
  const floor = useShip<FloorResponse>('/floor')
  if (sub[1] === 'snapshot' && sub[2]) return <SnapshotScreen id={sub[2]} />
  const shows = floor.data?.shows ?? []
  return (
    <div className="stack">
      {manage && shows.length ? (
        <div className="row between wrap">
          <h2 className="ship-h2">This floor</h2>
          <ScopeSelect shows={shows} activeShowId={floor.data?.activeShowId ?? null} />
        </div>
      ) : null}
      {manage && shows.length ? <Sales /> : null}
      {manage && shows.length ? <Exports /> : null}
      {manage ? <Tracking /> : null}
      <Snapshots />
      <Calendar />
      {manage ? <WorkLog /> : null}
    </div>
  )
}

/* ------------------------------------------------------------- sales */

function Sales() {
  const { scope } = useScope()
  const q = useShip<SalesResponse>(`/sales?${scopeQuery(scope)}`)
  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <ErrorLine error={q.error} />
  const s = q.data.sales
  return (
    <div className="stack">
      <div className="ship-tiles">
        <Tile label="Sales" value={money(s.revenueCents)} sub={q.data.label} />
        <Tile label="Cards" value={s.cardCount} sub={`${s.paidCardCount} paid · ${s.giveawayCount} giveaways`} />
        <Tile label="Buyers" value={s.customerCount} sub={plural(s.breakCount, 'break')} />
        <Tile label="Average package" value={money(s.avgOrderCents)} />
        <Tile label="Average card" value={money(s.avgCardCents)} />
      </div>
      <div className="grid-2">
        <Card title="By break" flush>
          <table className="table ship-cards">
            <thead>
              <tr>
                <th>Break</th>
                <th className="num">Cards</th>
                <th className="num">Buyers</th>
                <th className="num">Sales</th>
              </tr>
            </thead>
            <tbody>
              {s.byBreak.map((b) => (
                <tr key={b.breakId ?? 'loose'}>
                  <td data-label="Break" className="ship-card-head">
                    {b.breakLabel ?? 'Outside a break'}
                  </td>
                  <td data-label="Cards" className="num">
                    {b.cards}
                    {b.giveaways ? <span className="muted small"> ({b.giveaways} free)</span> : null}
                  </td>
                  <td data-label="Buyers" className="num">
                    {b.customers}
                  </td>
                  <td data-label="Sales" className="num">
                    {money(b.revenueCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Top buyers" flush>
          <table className="table ship-cards">
            <thead>
              <tr>
                <th>Buyer</th>
                <th className="num">Cards</th>
                <th className="num">Sales</th>
              </tr>
            </thead>
            <tbody>
              {s.topCustomers.map((c) => (
                <tr key={c.shipmentId}>
                  <td data-label="Buyer" className="ship-card-head">
                    <SubLink to={`orders/package/${c.shipmentId}`}>@{c.handle}</SubLink>
                    {c.revenueCents >= s.vipThresholdCents && s.vipThresholdCents > 0 ? <Badge tone="brand">Top spender</Badge> : null}
                    {c.isNew ? <Badge>New</Badge> : null}
                  </td>
                  <td data-label="Cards" className="num">
                    {c.cards}
                  </td>
                  <td data-label="Sales" className="num">
                    {money(c.revenueCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  )
}

function Exports() {
  const { scope } = useScope()
  const links = useShipUrl()
  const q = scopeQuery(scope)
  return (
    <Card title="Download a spreadsheet">
      <div className="ship-exports">
        {SHIP_EXPORT_KINDS.map((k) => (
          <a key={k} className="btn btn-secondary btn-sm" href={links(`/export?kind=${k}${q ? `&${q}` : ''}`)} download>
            {SHIP_EXPORT_LABELS[k]}
          </a>
        ))}
      </div>
    </Card>
  )
}

/* ---------------------------------------------------------- tracking */

function Tracking() {
  const [text, setText] = useState('')
  const [result, setResult] = useState<{ updated: number; skipped: number; unmatched: string[] } | null>(null)
  const read = useShipWrite<string, { updated: number; skipped: number; unmatched: string[] }>(
    (t, url) => api.post(url('/tracking-file'), { text: t }),
    (r) => {
      setResult(r)
      setText('')
    }
  )
  const batches = useShip<ShipBatchUrl[]>('/batch-urls')
  return (
    <Card title="Tracking">
      <div className="stack">
        <p className="small muted">
          Paste the carrier's tracking export (a tracking number and a status on each line, or CSV with those columns). Each package's status follows it, except where someone set it by
          hand. Labels themselves are bought outside Card Front Office.
        </p>
        <Field label="Tracking file">
          <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={'9400100000000000000001, Delivered\n9400100000000000000002, In transit'} />
        </Field>
        <div className="row wrap">
          <Button disabled={!text.trim()} loading={read.isPending} onClick={() => read.mutate(text)}>
            Read it
          </Button>
          <label className="btn btn-ghost btn-sm ship-file-label">
            Choose a file…
            <input
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void f.text().then(setText)
                e.target.value = ''
              }}
            />
          </label>
        </div>
        <ErrorLine error={read.error} />
        {result ? (
          <Notice tone="success">
            {plural(result.updated, 'package')} updated{result.skipped ? `, ${result.skipped} left alone (set by hand or already further along)` : ''}
            {result.unmatched.length ? `. Not on the floor: ${result.unmatched.slice(0, 10).join(', ')}${result.unmatched.length > 10 ? '…' : ''}` : '.'}
          </Notice>
        ) : null}
        {batches.data?.length ? (
          <div className="stack tight">
            <strong className="small">Look the numbers up on the carrier's site, in batches</strong>
            <div className="row wrap">
              {batches.data.map((b) => (
                <a key={b.batchNumber} className="btn btn-ghost btn-sm" href={b.url} target="_blank" rel="noreferrer">
                  Batch {b.batchNumber} ({b.count})
                </a>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  )
}

/* --------------------------------------------------------- snapshots */

function Snapshots() {
  const ws = useWorkspace()
  const manage = usePermission('shipping.manage')
  const q = useShip<SnapshotSummary[]>('/snapshots')
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const make = useShipWrite<string>(
    (n, url) => api.post(url('/snapshots'), { name: n }),
    () => {
      setNaming(false)
      setName('')
    }
  )
  return (
    <Card
      title="Saved reports"
      flush
      actions={
        manage ? (
          <Button size="sm" onClick={() => setNaming(true)}>
            Save the floor now
          </Button>
        ) : null
      }
    >
      {q.isLoading ? (
        <CenterLoader />
      ) : q.data?.length ? (
        <table className="table ship-cards">
          <thead>
            <tr>
              <th>Report</th>
              <th>Show date</th>
              <th>Saved</th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((s) => (
              <tr key={s.id} data-testid="snapshot-row">
                <td data-label="Report" className="ship-card-head">
                  <SubLink to={`reports/snapshot/${s.id}`}>{s.name}</SubLink>
                </td>
                <td data-label="Show date">{formatDay(s.eventDate)}</td>
                <td data-label="Saved">{formatInstant(s.createdAt, ws.org.timeZone)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty title="No reports yet">Finishing a show saves its report here.</Empty>
      )}
      <ErrorLine error={q.error} />
      {naming ? (
        <Modal
          title="Save the floor as a report"
          onClose={() => setNaming(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setNaming(false)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={!name.trim()} loading={make.isPending} onClick={() => make.mutate(name.trim())}>
                Save
              </Button>
            </>
          }
        >
          <Field label="Report name">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus />
          </Field>
          <ErrorLine error={make.error} />
        </Modal>
      ) : null}
    </Card>
  )
}

function SnapshotScreen({ id }: { id: string }) {
  const q = useShip<SnapshotDetail>(`/snapshots/${id}`)
  const manage = usePermission('shipping.manage')
  const links = useShipUrl()
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [gone, setGone] = useState(false)
  const rename = useShipWrite<string>((n, url) => api.patch(url(`/snapshots/${id}`), { name: n }), () => setRenaming(false))
  const del = useShipWrite<void>((_v, url) => api.del(url(`/snapshots/${id}`)), () => setGone(true))
  if (gone) {
    return (
      <div className="stack">
        <SubLink to="reports">← Reports</SubLink>
        <Notice tone="success">The report was deleted.</Notice>
      </div>
    )
  }
  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) {
    return (
      <div className="stack">
        <SubLink to="reports">← Reports</SubLink>
        <ErrorLine error={q.error} />
      </div>
    )
  }
  const s = q.data
  const orders = s.payload.orders ?? []
  const sales = s.payload.sales ?? null
  const counts = Object.fromEntries(SHIP_STAGES.map((st) => [st, orders.filter((o) => o.stage === st).length]))
  return (
    <div className="stack">
      <SubLink to="reports">← Reports</SubLink>
      <Card
        title={s.name}
        actions={
          manage ? (
            <>
              <a className="btn btn-secondary btn-sm" href={links(`/snapshots/${id}/csv`)} download>
                Download CSV
              </a>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setName(s.name)
                  setRenaming(true)
                }}
              >
                Rename
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDeleting(true)}>
                Delete
              </Button>
            </>
          ) : null
        }
      >
        <p className="small muted">
          {s.payload.label ?? ''}
          {s.eventDate ? ` · ${formatDay(s.eventDate)}` : ''} · {plural(orders.length, 'package')}
        </p>
        <div className="ship-stage-strip">
          {SHIP_STAGES.map((st) => (
            <div key={st} className={`ship-stage ship-stage-${st}`}>
              <span className="ship-stage-n">{counts[st] ?? 0}</span>
              <span className="small">{SHIP_STAGE_LABELS[st]}</span>
            </div>
          ))}
        </div>
      </Card>
      {sales ? (
        <div className="ship-tiles">
          <Tile label="Sales" value={money(sales.revenueCents)} />
          <Tile label="Cards" value={sales.cardCount} />
          <Tile label="Buyers" value={sales.customerCount} />
          <Tile label="Average package" value={money(sales.avgOrderCents)} />
        </div>
      ) : null}
      <Card title="Packages" flush>
        {orders.length ? (
          <table className="table ship-cards">
            <thead>
              <tr>
                <th>Buyer</th>
                <th>Cards</th>
                <th>Stage</th>
                <th>Tracking</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td data-label="Buyer" className="ship-card-head">
                    <strong>@{o.customer.handle}</strong> <span className="muted small">{o.customer.realName}</span>
                  </td>
                  <td data-label="Cards">{o.cardCount}</td>
                  <td data-label="Stage">
                    <StageBadge stage={o.stage} />
                  </td>
                  <td data-label="Tracking" className="ship-mono small">
                    {o.trackingNumber ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty title="No packages in this report" />
        )}
      </Card>
      {renaming ? (
        <Modal
          title="Rename the report"
          onClose={() => setRenaming(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRenaming(false)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={!name.trim()} loading={rename.isPending} onClick={() => rename.mutate(name.trim())}>
                Save
              </Button>
            </>
          }
        >
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
          </Field>
          <ErrorLine error={rename.error} />
        </Modal>
      ) : null}
      {deleting ? (
        <Modal
          title="Delete this report?"
          onClose={() => setDeleting(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleting(false)}>
                Cancel
              </Button>
              <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
                Delete
              </Button>
            </>
          }
        >
          <p>The saved packages and sales for “{s.name}” are deleted. This cannot be undone.</p>
          <ErrorLine error={del.error} />
        </Modal>
      ) : null}
    </div>
  )
}

/* ---------------------------------------------------------- calendar */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function Calendar() {
  const ws = useWorkspace()
  const [month, setMonth] = useState(() => businessToday(ws.org.timeZone).slice(0, 7))
  const q = useShip<CalendarMonth>(`/calendar?month=${month}`)
  const first = `${month}-01`
  const lead = new Date(`${first}T12:00:00Z`).getUTCDay()
  const days: string[] = []
  for (let d = first; d.slice(0, 7) === month; d = addDays(d, 1)) days.push(d)
  const byDay = new Map((q.data?.days ?? []).map((d) => [d.date, d.items]))
  const title = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${first}T12:00:00Z`))
  const today = businessToday(ws.org.timeZone)
  return (
    <Card
      title={`Calendar · ${title}`}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={() => q.data && setMonth(q.data.previous)} aria-label="Previous month">
            ←
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMonth(today.slice(0, 7))}>
            This month
          </Button>
          <Button size="sm" variant="ghost" onClick={() => q.data && setMonth(q.data.next)} aria-label="Next month">
            →
          </Button>
        </>
      }
    >
      <div className="ship-cal" role="grid" aria-label={title}>
        {WEEKDAYS.map((w) => (
          <div key={w} className="ship-cal-wd">
            {w}
          </div>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <div key={`lead-${i}`} className="ship-cal-day empty" />
        ))}
        {days.map((d) => {
          const items = byDay.get(d) ?? []
          return (
            <div key={d} className={`ship-cal-day${d === today ? ' today' : ''}${items.length ? ' has' : ''}`}>
              <span className="ship-cal-n">{Number(d.slice(8))}</span>
              {items.map((it, i) =>
                it.kind === 'report' && it.snapshotId ? (
                  <SubLink key={i} to={`reports/snapshot/${it.snapshotId}`} className="ship-cal-item report" title={it.label}>
                    {it.label}
                  </SubLink>
                ) : (
                  <span key={i} className="ship-cal-item live" title={`${it.label} · on the floor`}>
                    {it.label}
                  </span>
                )
              )}
            </div>
          )
        })}
      </div>
      <p className="small muted ship-cal-key">
        <span className="ship-cal-item live">On the floor</span> <span className="ship-cal-item report">Saved report</span>
      </p>
      <ErrorLine error={q.error} />
    </Card>
  )
}

/* ---------------------------------------------------------- work log */

const WORK_KINDS: Array<[string, string]> = [
  ['sleeve', 'Breaks sleeved'],
  ['sort', 'Breaks sorted'],
  ['bag', 'Cards bagged'],
  ['pick', 'Cards picked'],
  ['pack', 'Packages packed'],
  ['ship', 'Packages sent']
]

function WorkLog() {
  const ws = useWorkspace()
  const today = businessToday(ws.org.timeZone)
  const [range, setRange] = useState('7')
  const from = addDays(today, -(Number(range) - 1))
  const q = useShip<{ from: string; to: string; people: Array<{ userId: string | null; name: string; counts: Record<string, number> }> }>(`/work-log?from=${from}&to=${today}`)
  return (
    <Card
      title="Who did what at the bench"
      flush
      actions={
        <Select value={range} onChange={(e) => setRange(e.target.value)} aria-label="Period">
          <option value="1">Today</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </Select>
      }
    >
      {q.isLoading ? (
        <CenterLoader />
      ) : q.data?.people.length ? (
        <table className="table ship-cards">
          <thead>
            <tr>
              <th>Person</th>
              {WORK_KINDS.map(([, label]) => (
                <th key={label} className="num">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {q.data.people.map((p) => (
              <tr key={p.userId ?? 'nobody'}>
                <td data-label="Person" className="ship-card-head">
                  {p.name}
                </td>
                {WORK_KINDS.map(([k, label]) => (
                  <td key={k} data-label={label} className="num">
                    {p.counts[k] ?? 0}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty title="No bench work in this period" />
      )}
      <ErrorLine error={q.error} />
    </Card>
  )
}
