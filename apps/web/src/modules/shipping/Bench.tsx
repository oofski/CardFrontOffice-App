import { useEffect, useMemo, useRef, useState } from 'react'
import { Badge, Button, Card, CenterLoader, Checkbox, Empty, Field, Input, Notice, Textarea } from '@cfo/ui'
import { SHIP_CLAIM_BEAT_MS, type ShipStationRole } from '@cfo/domain'
import { api, isApiError } from '../../lib/api'
import { usePermission } from '../../lib/session'
import { SubLink } from '../kit'
import { ErrorLine, Progress, plural, useSlipOpener } from './common'
import { stationId, useShip, useShipWrite, type BenchBoard } from './data'
import { PackPhotos } from './Photos'

/**
 * The bench. Each browser is a station. Whoever stands at it says who they
 * are and whether they are picking (gathering a buyer's bagged teams) or
 * packing (checking the gathered package, photographing it, sealing it). The
 * station takes one package at a time; two stations never get the same one.
 */

const SEND_BACK_REASONS = ['Missing a card', 'Wrong card', 'Damaged']

export function Bench() {
  const station = useMemo(() => stationId(), [])
  const canPack = usePermission('shipping.pack')
  const q = useShip<BenchBoard>(`/bench?station=${encodeURIComponent(station)}`, { refetchMs: 10_000 })
  const [who, setWho] = useState<string>('')
  const [sendingBack, setSendingBack] = useState(false)
  const [reason, setReason] = useState('')
  const [override, setOverride] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const autoAt = useRef(0)

  const start = useShipWrite<{ role: ShipStationRole; operatorId?: string }, BenchBoard>(
    (b, url) => api.post(url('/bench/start'), { station, ...b }),
    () => next.mutate()
  )
  const end = useShipWrite<void>((_v, url) => api.post(url('/bench/end'), { station }))
  const next = useShipWrite<void, BenchBoard>((_v, url) => api.post(url('/bench/next'), { station }))
  const picked = useShipWrite<string, { cardsTicked: number; pickingCompleted: boolean }>(
    (id, url) => api.post(url(`/orders/${id}/bench-picked`), { station }),
    (r) => setNote(r.pickingCompleted ? 'That was the last one to pick. Every order is picked.' : null)
  )
  const packed = useShipWrite<{ id: string; photoOverride?: string }>(
    ({ id, photoOverride }, url) => api.post(url(`/orders/${id}/bench-packed`), { station, photoOverride }),
    () => {
      setOverride(null)
      setNote(null)
    }
  )
  const sendBack = useShipWrite<{ id: string; reason: string }>(
    ({ id, reason: r }, url) => api.post(url(`/orders/${id}/send-back`), { station, reason: r }),
    () => {
      setSendingBack(false)
      setReason('')
      setNote('Sent back to picking.')
    }
  )
  const back = useShipWrite<void>((_v, url) => api.post(url('/bench/back'), { station }))
  const tick = useShipWrite<{ slotId: string; picked: boolean }>(({ slotId, picked: p }, url) => api.post(url(`/slots/${slotId}/pick`), { picked: p }))
  const beat = useShipWrite<void>((_v, url) => api.post(url('/bench/beat'), { station }))

  const board = q.data
  const session = board?.session ?? null
  const current = board?.current ?? null
  const work = session ? (session.role === 'pick' ? (board?.toPick ?? 0) : (board?.packQueue ?? 0)) : 0

  // Keep this bench's hold on its package alive while the page is open.
  const sessionOn = !!session
  useEffect(() => {
    if (!sessionOn || !canPack) return
    const t = window.setInterval(() => beat.mutate(), SHIP_CLAIM_BEAT_MS)
    return () => window.clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionOn, canPack])

  // Nothing in hand but work waiting: take the next one, at most every few seconds.
  useEffect(() => {
    if (!session || current || work === 0 || next.isPending || !canPack) return
    if (Date.now() - autoAt.current < 5_000) return
    autoAt.current = Date.now()
    next.mutate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.role, current?.shipmentId, work, canPack])

  // The packer's photos-needed refusal opens the "pack without photos" box.
  const photoRefused = isApiError(packed.error, 'photos_needed')
  const slip = useSlipOpener()

  if (q.isLoading) return <CenterLoader />
  if (q.error || !board) return <ErrorLine error={q.error} />

  if (!canPack) {
    return (
      <Card>
        <Empty title="Watching only">Your role can see the floor but not work the bench. Ask a lead if you should be packing.</Empty>
      </Card>
    )
  }

  if (!session) {
    const chosen = who || (board.roster.length === 1 ? (board.roster[0]?.userId ?? '') : '')
    return (
      <Card title="Who is at this bench?">
        <div className="stack">
          {board.shared ? (
            <p className="small muted">This bench can be shared: pick the person standing here, so the work is credited to them.</p>
          ) : null}
          {board.roster.length ? (
            <div className="ship-roster" role="radiogroup" aria-label="Who is at this bench">
              {board.roster.map((m) => (
                <button key={m.userId} type="button" role="radio" aria-checked={chosen === m.userId} className={`ship-roster-btn${chosen === m.userId ? ' on' : ''}`} onClick={() => setWho(m.userId)}>
                  {m.name}
                </button>
              ))}
            </div>
          ) : (
            <Notice tone="warning">Nobody in this workspace can work the bench.</Notice>
          )}
          <p className="small">What are you doing?</p>
          <div className="ship-jobs">
            <button type="button" className="ship-job" disabled={!chosen || start.isPending} onClick={() => start.mutate({ role: 'pick', operatorId: chosen })}>
              <strong>Picking</strong>
              <span className="small muted">Gather each buyer's team bags into their package. {plural(board.toPick, 'order')} to pick.</span>
            </button>
            <button type="button" className="ship-job" disabled={!chosen || start.isPending} onClick={() => start.mutate({ role: 'pack', operatorId: chosen })}>
              <strong>Packing</strong>
              <span className="small muted">Check, photograph and seal each gathered package. {plural(board.packQueue, 'package')} waiting.</span>
            </button>
          </div>
          <ErrorLine error={start.error} />
        </div>
      </Card>
    )
  }

  const err = next.error ?? picked.error ?? (photoRefused ? null : packed.error) ?? sendBack.error ?? back.error ?? tick.error ?? end.error ?? slip.error
  const p = board.progress
  const isPick = session.role === 'pick'

  return (
    <div className="stack">
      <div className="ship-bench-bar">
        <span className="ship-bench-who">
          <strong>{session.operatorName}</strong> <em>{isPick ? 'picking' : 'packing'}</em>
        </span>
        <span className="ship-bench-counts">
          <span className={isPick ? 'mine' : ''}>
            <b>{p.picked}</b>/{p.total} picked
          </span>
          <span className={isPick ? '' : 'mine'}>
            <b>{p.packed}</b>/{p.total} packed
          </span>
          {board.packQueue > 0 ? <span className="muted">{board.packQueue} in the pack queue</span> : null}
        </span>
        <span className="row">
          <Button size="sm" variant="ghost" loading={end.isPending} onClick={() => end.mutate()}>
            Switch job
          </Button>
        </span>
      </div>
      {isPick && board.packQueue >= 10 ? <Notice tone="info">{board.packQueue} orders are waiting and nobody is packing.</Notice> : null}
      {note ? <Notice tone="success">{note}</Notice> : null}
      <ErrorLine error={err} />

      {current ? (
        <div className="detail-grid">
          <div className="stack">
            <Card
              title={
                <div className="row wrap">
                  <h2>@{current.handle}</h2>
                  <span className="muted">{current.realName}</span>
                </div>
              }
              actions={<span className="ship-mono small">{current.cardsPicked}/{current.cardsTotal} cards</span>}
            >
              {current.sentBackReason && !sendingBack ? (
                <Notice tone="warning">
                  <strong>Sent back:</strong> {current.sentBackReason}
                </Notice>
              ) : null}
              {current.order.specialRequest ? <Notice tone="info">Special request: {current.order.specialRequest}</Notice> : null}
              {current.onHold ? <Notice tone="warning">On hold{current.order.heldReason ? `: ${current.order.heldReason}` : ''}</Notice> : null}
              <div className="ship-bench-actions">
                {!isPick ? (
                  <Button
                    size="sm"
                    disabled={back.isPending || sendingBack || board.packedBehind === 0}
                    title={board.packedBehind === 0 ? 'Nothing behind you yet — this is the first box.' : `Re-open the last box you packed. ${board.packedBehind} behind you.`}
                    onClick={() => back.mutate()}
                  >
                    ← Back
                  </Button>
                ) : null}
                {!isPick ? (
                  <Button size="sm" disabled={sendingBack} onClick={() => setSendingBack(true)}>
                    Send back
                  </Button>
                ) : null}
                <Button
                  variant="primary"
                  data-testid="bench-advance"
                  disabled={sendingBack}
                  loading={picked.isPending || packed.isPending}
                  onClick={() => (isPick ? picked.mutate(current.shipmentId) : packed.mutate({ id: current.shipmentId }))}
                >
                  {isPick ? 'Picked · next order' : 'Packed · next'}
                </Button>
              </div>
              {sendingBack ? (
                <div className="ship-sendback">
                  <span className="small">What is wrong with it?</span>
                  <div className="row wrap">
                    {SEND_BACK_REASONS.map((r) => (
                      <button key={r} type="button" className={`ship-pill${reason === r ? ' on' : ''}`} onClick={() => setReason(r)}>
                        {r}
                      </button>
                    ))}
                  </div>
                  <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Say what the picker needs to fix" maxLength={500} aria-label="What is wrong with it" />
                  <div className="row">
                    <Button variant="ghost" size="sm" onClick={() => setSendingBack(false)}>
                      Cancel
                    </Button>
                    <Button variant="danger" size="sm" disabled={!reason.trim()} loading={sendBack.isPending} onClick={() => sendBack.mutate({ id: current.shipmentId, reason })}>
                      Send back to picking
                    </Button>
                  </div>
                </div>
              ) : null}
              {photoRefused ? (
                <div className="ship-sendback">
                  <Notice tone="warning">{(packed.error as Error).message}</Notice>
                  <Field label="Packing it without photos? Say why.">
                    <Textarea rows={2} value={override ?? ''} onChange={(e) => setOverride(e.target.value)} maxLength={300} />
                  </Field>
                  <Button size="sm" disabled={!override?.trim()} loading={packed.isPending} onClick={() => packed.mutate({ id: current.shipmentId, photoOverride: override ?? '' })}>
                    Pack without photos
                  </Button>
                </div>
              ) : null}
              {current.order.breaks.map((b) => (
                <div key={b.breakId ?? `loose-${b.looseKind}`} className="ship-order-break">
                  <strong>{b.breakLabel ?? (b.looseKind === 'giveaway' ? 'Giveaways' : 'Outside a break')}</strong>
                  <ul className="ship-ticks">
                    {b.teams.map((t) => (
                      <li key={t.slotId}>
                        <Checkbox
                          label={
                            <>
                              {t.teamName}
                              {t.isGiveaway ? <Badge tone="brand">Giveaway</Badge> : null}
                              {!t.bagged ? <span className="small ship-warn-text"> · not bagged yet</span> : null}
                              {t.spotWith.length ? <span className="muted small"> · with {t.spotWith.join(', ')}</span> : null}
                            </>
                          }
                          checked={t.picked}
                          disabled={!isPick || tick.isPending || current.onHold}
                          onChange={(e) => tick.mutate({ slotId: t.slotId, picked: e.target.checked })}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {!isPick ? <p className="small muted">You are packing this one — the cards were ticked off by whoever picked it.</p> : null}
            </Card>
            {!isPick ? (
              <Card title="Pack photos">
                <PackPhotos shipmentId={current.shipmentId} required={board.photosRequired} />
              </Card>
            ) : null}
          </div>
          <div className="stack">
            <Card title="The slip">
              <div className="stack tight">
                <p className="small muted">
                  {current.order.customer.pages.length ? `Page ${current.order.customer.pages.join(', ')} of the show's slips.` : 'The page was not recorded.'}
                </p>
                <Button size="sm" loading={slip.busy} onClick={() => slip.open(current.order.showId)}>
                  Open the slip
                </Button>
              </div>
            </Card>
            {!isPick && board.upNext.length ? (
              <Card title="Next in the queue">
                <ol className="ship-queue">
                  {board.upNext.map((u) => (
                    <li key={u.shipmentId}>
                      @{u.handle} <span className="muted small">{plural(u.cards, 'card')}</span>
                    </li>
                  ))}
                </ol>
              </Card>
            ) : null}
            <Others board={board} />
          </div>
        </div>
      ) : (
        <Card>
          {board.allDone ? (
            <Empty title="Every order is picked and packed.">
              <p className="muted">Scanning the boxes out with the carrier is what is left.</p>
              <SubLink to="" className="btn btn-primary">
                Back to Today
              </SubLink>
            </Empty>
          ) : (
            <Empty title={isPick ? 'Nothing to pick right now.' : 'Nothing waiting.'}>
              <p className="muted">
                {!board.hasOrders
                  ? 'There are no packages on the floor yet.'
                  : isPick
                    ? board.packQueue > 0
                      ? `Every order is either picked or in somebody else's hands — ${board.packQueue} still waiting to be packed.`
                      : "Every order is either picked or in somebody else's hands."
                    : `The pickers are still going — ${plural(board.toPick, 'order')} left to pick.`}
              </p>
              <Button variant="primary" loading={next.isPending} onClick={() => next.mutate()}>
                Check again
              </Button>
            </Empty>
          )}
          <Others board={board} />
        </Card>
      )}
      <Progress done={p.packed} total={p.total} label="Packages packed" />
    </div>
  )
}

function Others({ board }: { board: BenchBoard }) {
  if (!board.others.length) return null
  return (
    <Card title="Also at work">
      <ul className="plain-list small">
        {board.others.map((o, i) => (
          <li key={i}>
            {o.operatorName} is {o.role === 'pick' ? 'picking' : 'packing'}
            {o.handle ? ` @${o.handle}` : ''}
          </li>
        ))}
      </ul>
    </Card>
  )
}
