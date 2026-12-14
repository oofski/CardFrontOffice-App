import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  parseMoneyToCents,
  streamBasisText,
  streamBuildPool,
  streamMakeRng,
  streamPlanVerdict,
  streamRefusalText,
  streamSimulateNight,
  streamSummarizeNight,
  STREAM_PLANNER_NOTICE,
  type StreamPlannedBreak,
  type StreamRevenuePool
} from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Empty, Field, Input, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { money, useStreamApi, type PlannerBoard } from './api'

interface Leg {
  key: number
  productId: string
  boxes: string
  extras: string
}

/** "If I break these tonight, what do I make?" 20,000 nights drawn from past breaks against what the boxes cost. */
export function Planner() {
  const url = useStreamApi()
  const q = useQuery({ queryKey: ['streaming', 'planner'], queryFn: () => api.get<PlannerBoard>(url('/planner')) })
  const [legs, setLegs] = useState<Leg[]>([])
  const [fixed, setFixed] = useState('')
  const [seq, setSeq] = useState(1)

  const result = useMemo(() => {
    if (!q.data || !legs.length) return null
    const pools = new Map<string, StreamRevenuePool>()
    const notes: string[] = []
    const plan: StreamPlannedBreak[] = []
    const fixedCents = parseMoneyToCents(fixed || '0') ?? 0
    for (const [i, leg] of legs.entries()) {
      const p = q.data.products.find((x) => x.productId === leg.productId)
      const boxes = Number(leg.boxes)
      if (!p || !Number.isInteger(boxes) || boxes < 1) continue
      const pool = streamBuildPool(p.observations, boxes)
      const key = `${i}`
      if ('refused' in pool) {
        notes.push(`${p.productName}: ${streamRefusalText(pool.refused, boxes)}`)
        continue
      }
      pools.set(key, pool)
      notes.push(`${p.productName}: ${streamBasisText(pool)}`)
      plan.push({ productKey: key, boxes, costCents: p.perBoxCents === null ? null : p.perBoxCents * boxes, extrasCents: parseMoneyToCents(leg.extras || '0') ?? 0, fixedCents: i === 0 ? fixedCents : 0 })
    }
    if (plan.length !== legs.length) return { notes, summary: null }
    const trials = streamSimulateNight(plan, pools, q.data.nights, { rng: streamMakeRng(7) })
    return { notes, summary: trials ? streamSummarizeNight(trials, plan) : null }
  }, [q.data, legs, fixed])

  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <Notice tone="error">{errorMessage(q.error)}</Notice>
  const board = q.data
  const add = () => {
    const first = board.products.find((p) => p.boxesAvailable > 0) ?? board.products[0]
    if (!first) return
    setLegs([...legs, { key: seq, productId: first.productId, boxes: '1', extras: '' }])
    setSeq(seq + 1)
  }
  const update = (key: number, patch: Partial<Leg>) => setLegs(legs.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const verdict = result?.summary ? streamPlanVerdict(result.summary) : null
  return (
    <div className="stack">
      <Notice tone="info">{STREAM_PLANNER_NOTICE}</Notice>
      <Card
        title="Tonight's breaks"
        actions={
          <Button size="sm" onClick={add} disabled={!board.products.length} data-testid="planner-add">
            Add a break
          </Button>
        }
      >
        {board.products.length === 0 ? (
          <Empty title="Nothing to plan with">Boxes on hand, and breaks with ledger history, appear here.</Empty>
        ) : legs.length === 0 ? (
          <p className="muted small">Add the breaks you are thinking of running. Each is priced from past breaks of the same product at about the same size.</p>
        ) : (
          <div className="stack">
            {legs.map((leg) => {
              const p = board.products.find((x) => x.productId === leg.productId)
              return (
                <div key={leg.key} className="st-leg">
                  <Field label="Product">
                    <Select value={leg.productId} onChange={(e) => update(leg.key, { productId: e.target.value })}>
                      {board.products.map((x) => (
                        <option key={x.productId} value={x.productId}>
                          {x.productName} ({x.observations.length} past breaks, {x.describeOnHand})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Boxes">
                    <Input inputMode="numeric" value={leg.boxes} onChange={(e) => update(leg.key, { boxes: e.target.value.replace(/\D/g, '') })} />
                  </Field>
                  <Field label="Extras ($)" hint="Hits bought in, supplies.">
                    <Input inputMode="decimal" value={leg.extras} onChange={(e) => update(leg.key, { extras: e.target.value })} />
                  </Field>
                  <span className="muted small">{p?.perBoxCents ? `${money(p.perBoxCents)} a box` : 'No cost on file'}</span>
                  <Button size="sm" variant="ghost" onClick={() => setLegs(legs.filter((l) => l.key !== leg.key))}>
                    Remove
                  </Button>
                </div>
              )
            })}
            <Field label="Fixed cost of the night ($)" hint="Crew, studio, anything not tied to one break.">
              <Input inputMode="decimal" value={fixed} onChange={(e) => setFixed(e.target.value)} />
            </Field>
          </div>
        )}
      </Card>
      {result ? (
        <Card
          title={
            <span className="row">
              What the night could make {verdict ? <Badge tone={verdict.tone === 'good' ? 'success' : verdict.tone === 'thin' ? 'warning' : 'danger'}>{verdict.label}</Badge> : null}
            </span>
          }
        >
          <ul className="st-warnings">
            {result.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          {result.summary ? (
            <dl className="kv st-statement" data-testid="planner-result">
              <dt className="st-total">Expected profit</dt>
              <dd className="st-total num">{money(result.summary.expectedCents)}</dd>
              <dt>Chance of a loss</dt>
              <dd className="num">{Math.round(result.summary.pLoss * 100)}%</dd>
              <dt>Bad night (1 in 20)</dt>
              <dd className="num">{money(result.summary.p5Cents)}</dd>
              <dt>Typical night</dt>
              <dd className="num">{money(result.summary.medianCents)}</dd>
              <dt>Good night (1 in 20)</dt>
              <dd className="num">{money(result.summary.p95Cents)}</dd>
              <dt>Money in the boxes</dt>
              <dd className="num">{money(result.summary.capitalCents)}</dd>
            </dl>
          ) : (
            <p className="muted small">Every break needs history and a cost before the night can be priced.</p>
          )}
        </Card>
      ) : null}
      <p className="muted small">
        Past breaks named: {board.identity.entered} from the products entered on the show, {board.identity.title} read off the listing title; {board.identity.unmatched + board.identity.ambiguous + board.identity.combined} could not be tied to a product
        {board.boxesUnreadable ? `, ${board.boxesUnreadable} with no box count` : ''}. Night-to-night swing from {board.nights.nights} night{board.nights.nights === 1 ? '' : 's'}.
      </p>
    </div>
  )
}
