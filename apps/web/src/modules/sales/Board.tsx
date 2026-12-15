import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SALES_FILTERS } from '@cfo/domain'
import { CenterLoader, Input, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { SubLink } from '../kit'
import { COLUMN_LABEL, money, salesApi, toneClass, type Board as BoardData, type OrderCard } from './api'

const COLUMNS = ['draft', 'invoiced', 'ready', 'completed'] as const

/** One order on the board or in a list. */
export function OrderCardView({ card }: { card: OrderCard }) {
  return (
    <SubLink to={`o/${card.id}`} className="so-card" data-testid="sales-card">
      <div className="row between so-card-top">
        <strong>{card.label}</strong>
        <span className="so-money">{money(card.chargeTotalCents)}</span>
      </div>
      <div className="so-card-who">{card.customerName || 'No buyer yet'}</div>
      <div className="small muted so-card-items">{card.itemsText || 'No lines yet'}</div>
      <div className="so-chips">
        {card.invoiceNumber ? <span className="so-chip so-chip-idle">Invoice {card.invoiceNumber}</span> : null}
        {card.chips.map((c) => (
          <span key={c.slot} className={toneClass(c.tone)} title={c.title}>
            {c.label}
          </span>
        ))}
        {card.overdue.chip ? (
          <span className="so-chip so-chip-bad" title={card.overdue.why}>
            {card.overdue.chip}
          </span>
        ) : null}
      </div>
      {card.nextStep ? (
        <div className="small so-next" title={card.nextStepDetail ?? undefined}>
          Next: {card.nextStep}
        </div>
      ) : null}
    </SubLink>
  )
}

/** The board: four columns, figures across the top, filter chips and a search. */
export function Board() {
  const ws = useWorkspace()
  const [q, setQ] = useState('')
  const [active, setActive] = useState<Set<string>>(new Set())
  const board = useQuery({ queryKey: ['sales', ws.org.slug, 'board'], queryFn: () => api.get<BoardData>(salesApi(ws.org.slug, '/board')) })

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (board.data?.cards ?? []).filter((c) => {
      for (const f of active) if (!c.filters.includes(f)) return false
      if (!needle) return true
      return [c.label, c.invoiceNumber ?? '', c.customerName, c.itemsText, c.memo ?? '', c.tracking?.number ?? ''].join(' ').toLowerCase().includes(needle)
    })
  }, [board.data, q, active])

  if (board.isLoading) return <CenterLoader />
  if (board.error) return <Notice tone="error">{errorMessage(board.error)}</Notice>
  const t = board.data!.totals

  const toggle = (id: string) => {
    const next = new Set(active)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setActive(next)
  }

  return (
    <div className="stack">
      <div className="so-figures">
        <Figure label="Open orders" value={String(board.data!.cards.filter((c) => c.status !== 'completed').length)} />
        <Figure label="Awaiting payment" value={money(t.outstandingCents)} sub={`${t.owedCount} order${t.owedCount === 1 ? '' : 's'}`} />
        <Figure label="Paid" value={money(t.collectedCents)} />
        <Figure label="On the board" value={money(t.onBoardCents)} />
      </div>
      <div className="row wrap so-filters">
        <Input className="so-search" placeholder="Search orders, buyers, items, tracking" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search orders" />
        {SALES_FILTERS.map((f) => (
          <button key={f.id} type="button" className={`so-filter${active.has(f.id) ? ' on' : ''}`} title={f.hint} aria-pressed={active.has(f.id)} onClick={() => toggle(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="so-board">
        {COLUMNS.map((col) => {
          const cards = shown.filter((c) => c.column === col)
          return (
            <section key={col} className={`so-col so-col-${col}`} aria-label={COLUMN_LABEL[col]} data-testid={`sales-col-${col}`}>
              <header className="row between">
                <h3>{COLUMN_LABEL[col]}</h3>
                <span className="small muted">
                  {cards.length} · {money(cards.reduce((n, c) => n + c.chargeTotalCents, 0))}
                </span>
              </header>
              {cards.length === 0 ? <p className="small muted so-col-empty">Nothing here.</p> : cards.map((c) => <OrderCardView key={c.id} card={c} />)}
            </section>
          )
        })}
      </div>
      <p className="small muted">Completed orders leave the board a few days after they are paid and shipped. Today is {formatDay(board.data!.today)}.</p>
    </div>
  )
}

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="so-figure">
      <div className="small muted">{label}</div>
      <div className="so-figure-value">{value}</div>
      {sub ? <div className="small muted">{sub}</div> : null}
    </div>
  )
}
