import { useMemo, useState } from 'react'
import { Badge, Button, Card, CenterLoader, Checkbox, Empty, Field, Input, Modal, Notice, Select, Textarea } from '@cfo/ui'
import {
  SHIP_BREAK_STATUS_LABELS,
  SHIP_BREAK_STATUSES,
  SHIP_SPORT_LABELS,
  SHIP_SPORTS,
  SHIP_STAGE_LABELS,
  SHIP_STAGES,
  SHIP_STATUS_CODES,
  SHIP_STATUS_LABELS,
  type ShipBagRow,
  type ShipOrderRow
} from '@cfo/domain'
import { api } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { usePermission, useWorkspace } from '../../lib/session'
import { SubLink, useSubPath } from '../kit'
import { ErrorLine, Progress, ScopeSelect, StageBadge, money, plural, scopeQuery, useScope, useSlipOpener } from './common'
import { useShip, useShipWrite, type BreakDetail, type BreaksResponse, type FloorResponse, type OrderDetail, type OrdersResponse } from './data'
import { PackPhotos } from './Photos'
import { BreakChips } from './Today'

/**
 * Orders: the pick lists. Two views of the same cards: by break (the bench
 * steps, bagging team by team) and by package (one per buyer, ticked off as
 * the cards are gathered, then packed and sent).
 */
export function Orders() {
  const sub = useSubPath()
  const view = sub[1] ?? ''
  const id = sub[2] ?? ''
  if (view === 'break' && id) return <BreakScreen breakId={id} />
  if (view === 'package' && id) return <PackageScreen shipmentId={id} />
  return <OrdersHome packages={view === 'packages'} />
}

function OrdersHome({ packages }: { packages: boolean }) {
  const floor = useShip<FloorResponse>('/floor')
  const shows = floor.data?.shows ?? []
  return (
    <div className="stack">
      <div className="row between wrap">
        <div className="ship-switch" role="tablist" aria-label="View">
          <SubLink to="orders" exact className={`ship-switch-btn${packages ? '' : ' on'}`}>
            By break
          </SubLink>
          <SubLink to="orders/packages" className={`ship-switch-btn${packages ? ' on' : ''}`}>
            By package
          </SubLink>
        </div>
        <ScopeSelect shows={shows} activeShowId={floor.data?.activeShowId ?? null} />
      </div>
      {packages ? <PackageList /> : <BreakList />}
    </div>
  )
}

/* ------------------------------------------------------------------ breaks */

function BreakList() {
  const { scope } = useScope()
  const q = useShip<BreaksResponse>(`/breaks?${scopeQuery(scope)}`)
  const canPack = usePermission('shipping.pack')
  const bag = useShipWrite<{ slotId: string; bagged: boolean }>(({ slotId, bagged }, url) => api.post(url(`/slots/${slotId}/bag`), { bagged }))
  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <ErrorLine error={q.error} />
  const { breaks, loose } = q.data
  if (!breaks.length && !loose.length) return <Card><Empty title="No cards here">Nothing from this show is on the floor.</Empty></Card>
  return (
    <div className="stack">
      {breaks.length ? (
        <Card title={plural(breaks.length, 'break')}>
          <BreakChips breaks={breaks} />
        </Card>
      ) : null}
      {loose.length ? (
        <Card title="Loose cards" actions={<span className="muted small">Giveaways and orders outside a break: bag each straight to its buyer.</span>}>
          <ErrorLine error={bag.error} />
          <div className="ship-loose">
            {loose.map((b) => (
              <div key={b.customerId} className="ship-loose-buyer">
                <strong>@{b.handle}</strong> <span className="muted small">{b.realName}</span>
                <ul className="ship-ticks">
                  {b.cards.map((c) => (
                    <li key={c.id}>
                      <Checkbox
                        label={
                          <>
                            {c.teamName} {c.isGiveaway ? <Badge tone="brand">Giveaway</Badge> : null}
                          </>
                        }
                        checked={c.bagged}
                        disabled={!canPack || bag.isPending}
                        onChange={(e) => bag.mutate({ slotId: c.id, bagged: e.target.checked })}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  )
}

function BreakScreen({ breakId }: { breakId: string }) {
  const q = useShip<BreakDetail>(`/breaks/${breakId}`, { refetchMs: 20_000 })
  const canPack = usePermission('shipping.pack')
  const manage = usePermission('shipping.manage')
  const ws = useWorkspace()
  const [clearing, setClearing] = useState(false)
  const [filter, setFilter] = useState('')
  const step = useShipWrite<{ step: 'sleeve' | 'sort'; done: boolean }>((b, url) => api.post(url(`/breaks/${breakId}/step`), b))
  const bag = useShipWrite<{ row: ShipBagRow; bagged: boolean }>(({ row, bagged }, url) =>
    api.post(url(`/breaks/${breakId}/bag`), row.slotId ? { slotId: row.slotId, bagged } : { teamName: row.teamName, bagged })
  )
  const bagAll = useShipWrite<boolean>((bagged, url) => api.post(url(`/breaks/${breakId}/bag-all`), { bagged }))
  const sleeveAll = useShipWrite<boolean>((on, url) => api.post(url(`/breaks/${breakId}/top-sleeve-all`), { on }))
  const sleeveOne = useShipWrite<{ slotId: string; on: boolean }>(({ slotId, on }, url) => api.post(url(`/slots/${slotId}/top-sleeve`), { on }))
  const patch = useShipWrite<Record<string, string>>((b, url) => api.patch(url(`/breaks/${breakId}`), b))
  const clear = useShipWrite<void>(
    (_v, url) => api.post(url(`/breaks/${breakId}/clear`)),
    () => setClearing(false)
  )
  const rows = useMemo(() => {
    const all = q.data?.bench.rows ?? []
    const needle = filter.trim().toLowerCase()
    return needle ? all.filter((r) => `${r.teamName} ${r.handle ?? ''} ${r.realName}`.toLowerCase().includes(needle)) : all
  }, [q.data, filter])

  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) {
    return (
      <div className="stack">
        <SubLink to="orders">← All breaks</SubLink>
        <ErrorLine error={q.error} />
      </div>
    )
  }
  const { break: br, bench, slots } = q.data
  const st = bench.state
  const sleeved = !!st.sleeve.at
  const sorted = !!st.sort.at
  const slotById = new Map(slots.map((s) => [s.id, s]))
  const err = step.error ?? bag.error ?? bagAll.error ?? sleeveAll.error ?? sleeveOne.error ?? patch.error ?? clear.error

  return (
    <div className="stack">
      <div className="row between wrap">
        <SubLink to="orders">← All breaks</SubLink>
        {manage ? (
          <div className="row wrap">
            <Select aria-label="Status" value={br.status} onChange={(e) => patch.mutate({ status: e.target.value })} className="ship-inline-select">
              {SHIP_BREAK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {SHIP_BREAK_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
            <Select aria-label="League" value={br.sport ?? ''} onChange={(e) => e.target.value && patch.mutate({ sport: e.target.value })} className="ship-inline-select">
              {!br.sport ? <option value="">League: from the upload</option> : null}
              {SHIP_SPORTS.map((s) => (
                <option key={s} value={s}>
                  {SHIP_SPORT_LABELS[s]}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>
      <Card
        title={
          <div className="row wrap">
            <h2>{br.breakLabel}</h2>
            {br.ready ? <Badge tone="success">Off the bench</Badge> : <Badge>{SHIP_BREAK_STATUS_LABELS[br.status]}</Badge>}
          </div>
        }
      >
        <p className="muted small">
          {plural(br.cards, 'card')} · {plural(br.customerCount, 'buyer')} · {br.baggedTeams}/{br.totalTeams} teams bagged
          {br.giveawayCount ? ` · ${plural(br.giveawayCount, 'giveaway')}` : ''}
          {manage ? ` · ${money(br.valueCents)}` : ''}
          {br.assignees.length ? ` · ${br.assignees.map((a) => a.name).join(', ')}` : ''}
        </p>
        {br.audit && !br.audit.hasAll && br.audit.missingCount ? (
          <p className="small">
            {plural(br.audit.missingCount, 'team')} nobody bought: {br.audit.missingTeams.join(', ')}. They are bagged to the house.
          </p>
        ) : null}
        {br.audit?.collisions.length ? (
          <Notice tone="warning">
            Sold twice: {br.audit.collisions.map((c) => `${c.teamName} (${c.handles.map((h) => `@${h}`).join(', ')})`).join('; ')}
          </Notice>
        ) : null}
      </Card>
      <ErrorLine error={err} />

      <div className="ship-steps">
        <StepCard
          n={1}
          label="Sleeve & top-load"
          detail="Every card in this break into a sleeve and a top loader."
          done={sleeved}
          at={st.sleeve.at}
          zone={ws.org.timeZone}
          canAct={canPack}
          busy={step.isPending}
          onDone={(done) => step.mutate({ step: 'sleeve', done })}
        />
        <StepCard
          n={2}
          label="Sort into trays"
          detail="Lay the sleeved cards into trays, one team per tray."
          done={sorted}
          at={st.sort.at}
          zone={ws.org.timeZone}
          locked={!sleeved ? 'Step 1 first.' : null}
          canAct={canPack}
          busy={step.isPending}
          onDone={(done) => step.mutate({ step: 'sort', done })}
        />
      </div>

      <Card
        title={`3 · Sticker & team-bag (${st.baggedTeams}/${st.totalTeams})`}
        actions={
          canPack ? (
            <>
              <Button size="sm" disabled={!!bench.bagBlockedReason} loading={bagAll.isPending && bagAll.variables === true} onClick={() => bagAll.mutate(true)}>
                Bag all
              </Button>
              <Button size="sm" variant="ghost" loading={bagAll.isPending && bagAll.variables === false} onClick={() => bagAll.mutate(false)}>
                Un-bag all
              </Button>
              {manage ? (
                <Button size="sm" variant="ghost" loading={sleeveAll.isPending} onClick={() => sleeveAll.mutate(br.topSleevedCards < br.cards)}>
                  {br.topSleevedCards < br.cards ? 'Top-sleeve all' : 'Clear top sleeves'}
                </Button>
              ) : null}
            </>
          ) : null
        }
      >
        {bench.bagBlockedReason ? <Notice tone="info">{bench.bagBlockedReason}</Notice> : null}
        <Progress done={st.baggedTeams} total={st.totalTeams} label="Teams bagged" />
        {bench.rows.length > 12 ? (
          <div className="ship-filter">
            <Input placeholder="Find a team or buyer" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a team or buyer" />
          </div>
        ) : null}
        <ul className="ship-bag-rows">
          {rows.map((r) => {
            const slot = r.slotId ? slotById.get(r.slotId) : undefined
            const key = r.slotId ? `slot:${r.slotId}` : `team:${r.teamName}`
            return (
              <li key={key} className={`ship-bag-row${r.bagged ? ' bagged' : ''}`} data-testid="bag-row">
                <Checkbox
                  label={<strong>{r.teamName}</strong>}
                  checked={r.bagged}
                  disabled={!canPack || bag.isPending || (!r.bagged && !!bench.bagBlockedReason)}
                  onChange={(e) => bag.mutate({ row: r, bagged: e.target.checked })}
                  aria-label={`Bag ${r.teamName}`}
                />
                <span className="ship-bag-who">
                  {r.handle ? (
                    <>
                      @{r.handle} {r.realName ? <span className="muted small">{r.realName}</span> : null}
                    </>
                  ) : (
                    <span className="muted">Nobody bought this one — it goes to the house</span>
                  )}
                  {r.spotWith.length ? <span className="small muted"> · shares a spot with {r.spotWith.join(', ')}</span> : null}
                  {r.isGiveaway ? <Badge tone="brand">Giveaway</Badge> : null}
                  {!r.readable ? <Badge tone="warning">Check the slip</Badge> : null}
                  {slot?.onHold ? <Badge tone="warning">On hold</Badge> : null}
                </span>
                <span className="ship-bag-meta small">
                  {slot && manage ? (
                    <button type="button" className={`ship-pill${slot.topSleeved ? ' on' : ''}`} disabled={sleeveOne.isPending} onClick={() => sleeveOne.mutate({ slotId: slot.id, on: !slot.topSleeved })}>
                      {slot.topSleeved ? 'Top sleeve ✓' : 'Top sleeve'}
                    </button>
                  ) : slot?.topSleeved ? (
                    <Badge>Top sleeve</Badge>
                  ) : null}
                  {slot?.shipmentId ? <SubLink to={`orders/package/${slot.shipmentId}`}>Package</SubLink> : null}
                </span>
              </li>
            )
          })}
        </ul>
      </Card>

      <div className="ship-steps">
        {bench.steps.map((s) => (
          <div key={s.id} className={`ship-step ${s.status}`}>
            <div className="row between">
              <strong>
                {s.n} · {s.label}
              </strong>
              <Badge tone={s.status === 'done' ? 'success' : s.status === 'ready' ? 'brand' : 'neutral'}>{s.status === 'done' ? 'Done' : s.status === 'ready' ? 'Ready' : 'Waiting'}</Badge>
            </div>
            <p className="small muted">{s.detail}</p>
            <p className="small">
              {s.done}/{s.total} packages{s.reason ? ` · ${s.reason}` : ''}
            </p>
          </div>
        ))}
      </div>

      {manage ? (
        <div className="row">
          <Button variant="ghost" onClick={() => setClearing(true)}>
            Clear this break's progress
          </Button>
        </div>
      ) : null}
      {clearing ? (
        <Modal
          title="Clear this break?"
          onClose={() => setClearing(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setClearing(false)}>
                Cancel
              </Button>
              <Button variant="danger" loading={clear.isPending} onClick={() => clear.mutate()}>
                Clear
              </Button>
            </>
          }
        >
          <p>Steps 1 and 2, every bag and every top sleeve in {br.breakLabel} go back to not done. Picked and packed packages are not touched.</p>
          <ErrorLine error={clear.error} />
        </Modal>
      ) : null}
    </div>
  )
}

function StepCard(props: {
  n: number
  label: string
  detail: string
  done: boolean
  at: string | null
  zone: string
  locked?: string | null
  canAct: boolean
  busy: boolean
  onDone: (done: boolean) => void
}) {
  return (
    <div className={`ship-step ${props.done ? 'done' : props.locked ? 'locked' : 'ready'}`}>
      <div className="row between">
        <strong>
          {props.n} · {props.label}
        </strong>
        {props.done ? <Badge tone="success">Done</Badge> : null}
      </div>
      <p className="small muted">{props.detail}</p>
      {props.done ? <p className="small">Done {formatInstant(props.at, props.zone, { withYear: false })}</p> : props.locked ? <p className="small muted">{props.locked}</p> : null}
      {props.canAct ? (
        props.done ? (
          <Button size="sm" variant="ghost" disabled={props.busy} onClick={() => props.onDone(false)}>
            Undo
          </Button>
        ) : (
          <Button size="sm" variant="primary" disabled={props.busy || !!props.locked} onClick={() => props.onDone(true)}>
            Mark done
          </Button>
        )
      ) : null}
    </div>
  )
}

/* ---------------------------------------------------------------- packages */

function PackageList() {
  const { scope } = useScope()
  const q = useShip<OrdersResponse>(`/orders?${scopeQuery(scope)}`)
  const [search, setSearch] = useState('')
  const [stage, setStage] = useState('')
  const manage = usePermission('shipping.manage')
  const list = useMemo(() => {
    const needle = search.trim().toLowerCase().replace(/^@/, '')
    return (q.data?.orders ?? []).filter((o) => {
      if (stage === 'hold' ? !o.onHold : stage && o.stage !== stage) return false
      if (!needle) return true
      const hay = `${o.customer.handle} ${o.customer.realName} ${o.trackingNumber ?? ''} ${o.orderRefs.join(' ')} ${o.breaks.flatMap((b) => b.teams.map((t) => t.teamName)).join(' ')}`.toLowerCase()
      return hay.includes(needle)
    })
  }, [q.data, search, stage])

  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <ErrorLine error={q.error} />
  return (
    <Card flush>
      <div className="ship-list-tools">
        <Input placeholder="Search a buyer, team, order or tracking number" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search packages" />
        <Select value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Stage">
          <option value="">Every stage</option>
          {SHIP_STAGES.map((s) => (
            <option key={s} value={s}>
              {SHIP_STAGE_LABELS[s]}
            </option>
          ))}
          <option value="hold">On hold</option>
        </Select>
      </div>
      {list.length ? (
        <table className="table ship-cards">
          <thead>
            <tr>
              <th>Buyer</th>
              <th>Cards</th>
              <th>Stage</th>
              <th>Tracking</th>
              {manage ? <th className="num">Value</th> : null}
            </tr>
          </thead>
          <tbody>
            {list.map((o) => (
              <PackageRow key={o.id} o={o} manage={manage} />
            ))}
          </tbody>
        </table>
      ) : (
        <Empty title="No packages match" />
      )}
    </Card>
  )
}

function PackageRow({ o, manage }: { o: ShipOrderRow; manage: boolean }) {
  return (
    <tr data-testid="package-row">
      <td data-label="Buyer" className="ship-card-head">
        <SubLink to={`orders/package/${o.id}`}>
          <strong>@{o.customer.handle}</strong>
        </SubLink>{' '}
        <span className="muted small">{o.customer.realName}</span>
        {o.customer.isNew ? <Badge tone="brand">New</Badge> : null}
        {o.onHold ? <Badge tone="warning">On hold</Badge> : null}
        {o.specialRequest ? <Badge tone="warning">Request</Badge> : null}
      </td>
      <td data-label="Cards">
        {o.pick.picked}/{o.pick.total} picked
        {o.giveawayCount ? <span className="muted small"> · {o.giveawayCount} free</span> : null}
      </td>
      <td data-label="Stage">
        <StageBadge stage={o.stage} />
      </td>
      <td data-label="Tracking" className="ship-mono small">
        {o.trackingNumber ?? <span className="muted">—</span>}
      </td>
      {manage ? (
        <td data-label="Value" className="num">
          {money(o.valueCents)}
        </td>
      ) : null}
    </tr>
  )
}

function PackageScreen({ shipmentId }: { shipmentId: string }) {
  const q = useShip<OrderDetail>(`/orders/${shipmentId}`)
  const floor = useShip<FloorResponse>('/floor')
  const canPack = usePermission('shipping.pack')
  const manage = usePermission('shipping.manage')
  const ws = useWorkspace()
  const [editing, setEditing] = useState<null | 'notes' | 'request' | 'hold' | 'carrier'>(null)
  const pick = useShipWrite<{ slotId: string; picked: boolean }>(({ slotId, picked }, url) => api.post(url(`/slots/${slotId}/pick`), { picked }))
  const pickAll = useShipWrite<boolean>((picked, url) => api.post(url(`/orders/${shipmentId}/pick-all`), { picked }))
  const stage = useShipWrite<string>((s, url) => api.post(url(`/orders/${shipmentId}/stage`), { stage: s }))
  const patch = useShipWrite<Record<string, unknown>>(
    (b, url) => api.patch(url(`/orders/${shipmentId}`), b),
    () => setEditing(null)
  )
  const slip = useSlipOpener()

  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) {
    return (
      <div className="stack">
        <SubLink to="orders/packages">← All packages</SubLink>
        <ErrorLine error={q.error} />
      </div>
    )
  }
  const o = q.data.order
  const err = pick.error ?? pickAll.error ?? stage.error ?? patch.error ?? slip.error
  const stages = manage ? SHIP_STAGES : SHIP_STAGES.filter((s) => s === 'to_pick' || s === 'put_together')
  const allPicked = o.pick.total > 0 && o.pick.picked === o.pick.total

  return (
    <div className="stack">
      <SubLink to="orders/packages">← All packages</SubLink>
      <div className="detail-grid">
        <div className="stack">
          <Card
            title={
              <div className="row wrap">
                <h2>@{o.customer.handle}</h2>
                <StageBadge stage={o.stage} />
                {o.onHold ? <Badge tone="warning">On hold</Badge> : null}
              </div>
            }
            actions={
              q.data.slip ? (
                <Button size="sm" loading={slip.busy} onClick={() => slip.open(o.showId)}>
                  Open the slip
                </Button>
              ) : null
            }
          >
            <p>
              <strong>{o.customer.realName}</strong>
              {o.customer.isNew ? <Badge tone="brand">New buyer</Badge> : null}
            </p>
            {o.customer.address ? <p className="small muted ship-address">{o.customer.address}</p> : null}
            <p className="small muted">
              {plural(o.cardCount, 'card')} in {plural(o.breakCount, 'break')}
              {o.orderRefs.length ? ` · order ${o.orderRefs.join(', ')}` : ''}
              {o.customer.pages.length ? ` · slip page ${o.customer.pages.join(', ')}` : ''}
            </p>
            {o.heldReason ? <Notice tone="warning">Held: {o.heldReason}</Notice> : null}
            {o.specialRequest ? <Notice tone="info">Special request: {o.specialRequest}</Notice> : null}
            {o.notes ? <p className="note-body small">{o.notes}</p> : null}
          </Card>
          <ErrorLine error={err} />
          <Card
            title={`Cards · ${o.pick.picked}/${o.pick.total} picked`}
            actions={
              canPack ? (
                <Button size="sm" variant={allPicked ? 'ghost' : 'primary'} disabled={o.onHold} loading={pickAll.isPending} onClick={() => pickAll.mutate(!allPicked)}>
                  {allPicked ? 'Un-pick all' : 'Pick all'}
                </Button>
              ) : null
            }
          >
            <Progress done={o.pick.picked} total={o.pick.total} />
            {o.breaks.map((b) => (
              <div key={b.breakId ?? `loose-${b.looseKind}`} className="ship-order-break">
                <div className="row between">
                  <strong>
                    {b.breakId ? <SubLink to={`orders/break/${b.breakId}`}>{b.breakLabel}</SubLink> : b.looseKind === 'giveaway' ? 'Giveaways' : 'Outside a break'}
                  </strong>
                  <span className="small muted">
                    {b.picked}/{b.total}
                    {manage ? ` · ${money(b.valueCents)}` : ''}
                  </span>
                </div>
                <ul className="ship-ticks">
                  {b.teams.map((t) => (
                    <li key={t.slotId}>
                      <Checkbox
                        label={
                          <>
                            {t.teamName}
                            {t.isGiveaway ? <Badge tone="brand">Giveaway</Badge> : null}
                            {t.bagged ? <span className="muted small"> · bagged</span> : <span className="small ship-warn-text"> · not bagged yet</span>}
                            {t.topSleeved ? <span className="muted small"> · top sleeve</span> : null}
                            {t.spotWith.length ? <span className="muted small"> · with {t.spotWith.join(', ')}</span> : null}
                          </>
                        }
                        checked={t.picked}
                        disabled={!canPack || pick.isPending || o.onHold}
                        onChange={(e) => pick.mutate({ slotId: t.slotId, picked: e.target.checked })}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Card>
          <Card title="Pack photos">
            <PackPhotos shipmentId={o.id} required={floor.data?.photosRequired ?? false} />
          </Card>
        </div>

        <div className="stack">
          <Card title="Stage">
            <div className="stack tight">
              <Select value={o.stage} disabled={!canPack || stage.isPending} onChange={(e) => stage.mutate(e.target.value)} aria-label="Stage">
                {!stages.includes(o.stage) ? <option value={o.stage}>{SHIP_STAGE_LABELS[o.stage]}</option> : null}
                {stages.map((s) => (
                  <option key={s} value={s}>
                    {SHIP_STAGE_LABELS[s]}
                  </option>
                ))}
              </Select>
              {o.packedAt ? (
                <span className="small muted">
                  Packed {formatInstant(o.packedAt, ws.org.timeZone, { withYear: false })}
                  {o.packedByName ? ` by ${o.packedByName}` : ''}
                </span>
              ) : null}
            </div>
          </Card>
          <Card title="Carrier" actions={manage ? <Button size="sm" variant="ghost" onClick={() => setEditing('carrier')}>Edit</Button> : null}>
            <dl className="kv small">
              <dt>Tracking</dt>
              <dd className="ship-mono">{o.trackingNumber ?? '—'}</dd>
              <dt>Carrier</dt>
              <dd>{o.carrier ?? '—'}</dd>
              <dt>Service</dt>
              <dd>{o.serviceType ?? '—'}</dd>
              <dt>Weight</dt>
              <dd>{o.weightTenthsOz !== null ? `${o.weightTenthsOz / 10} oz` : '—'}</dd>
              <dt>Status</dt>
              <dd>{SHIP_STATUS_LABELS[o.statusCode]}</dd>
            </dl>
          </Card>
          {canPack ? (
            <Card title="Notes and holds">
              <div className="stack tight">
                <Button size="sm" onClick={() => (o.onHold ? patch.mutate({ onHold: false }) : setEditing('hold'))} loading={patch.isPending && editing === null}>
                  {o.onHold ? 'Release the hold' : 'Put on hold'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing('request')}>
                  {o.specialRequest ? 'Edit special request' : 'Add a special request'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing('notes')}>
                  {o.notes ? 'Edit notes' : 'Add notes'}
                </Button>
              </div>
            </Card>
          ) : null}
        </div>
      </div>
      {editing ? <EditOrder kind={editing} order={o} busy={patch.isPending} error={patch.error} onClose={() => setEditing(null)} onSave={(b) => patch.mutate(b)} /> : null}
    </div>
  )
}

function EditOrder({
  kind,
  order,
  busy,
  error,
  onClose,
  onSave
}: {
  kind: 'notes' | 'request' | 'hold' | 'carrier'
  order: ShipOrderRow
  busy: boolean
  error: unknown
  onClose: () => void
  onSave: (b: Record<string, unknown>) => void
}) {
  const [text, setText] = useState(kind === 'notes' ? (order.notes ?? '') : kind === 'request' ? (order.specialRequest ?? '') : '')
  const [tracking, setTracking] = useState(order.trackingNumber ?? '')
  const [carrier, setCarrier] = useState(order.carrier ?? '')
  const [service, setService] = useState(order.serviceType ?? '')
  const [weight, setWeight] = useState(order.weightTenthsOz !== null ? String(order.weightTenthsOz / 10) : '')
  const [status, setStatus] = useState<string>(order.statusCode)
  const title = kind === 'notes' ? 'Notes' : kind === 'request' ? 'Special request' : kind === 'hold' ? 'Put on hold' : 'Carrier and tracking'
  const save = () => {
    if (kind === 'notes') onSave({ notes: text })
    else if (kind === 'request') onSave({ specialRequest: text })
    else if (kind === 'hold') onSave({ onHold: true, heldReason: text })
    else {
      const body: Record<string, unknown> = { trackingNumber: tracking, carrier, serviceType: service, weightOz: weight }
      if (status !== order.statusCode) body.statusCode = status
      onSave(body)
    }
  }
  return (
    <Modal
      title={title}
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
        {kind === 'carrier' ? (
          <>
            <Notice tone="info">Tracking numbers are entered here or read from a tracking file on the Reports tab. Labels are bought outside Card Front Office.</Notice>
            <Field label="Tracking number">
              <Input value={tracking} onChange={(e) => setTracking(e.target.value)} maxLength={60} />
            </Field>
            <div className="grid-2">
              <Field label="Carrier">
                <Input value={carrier} onChange={(e) => setCarrier(e.target.value)} maxLength={40} placeholder="USPS" />
              </Field>
              <Field label="Service">
                <Input value={service} onChange={(e) => setService(e.target.value)} maxLength={80} placeholder="Ground Advantage" />
              </Field>
              <Field label="Weight (oz)">
                <Input value={weight} onChange={(e) => setWeight(e.target.value)} inputMode="decimal" maxLength={10} placeholder="4.5" />
              </Field>
              <Field label="Carrier status">
                <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                  {SHIP_STATUS_CODES.map((c) => (
                    <option key={c} value={c}>
                      {SHIP_STATUS_LABELS[c]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </>
        ) : (
          <Field label={kind === 'hold' ? 'Why is it held?' : title}>
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={kind === 'notes' ? 2000 : kind === 'hold' ? 300 : 500} />
          </Field>
        )}
        <ErrorLine error={error} />
      </div>
    </Modal>
  )
}
