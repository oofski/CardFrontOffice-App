import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, CenterLoader, Checkbox, Empty, Notice } from '@cfo/ui'
import { poLabelPrintedWords, type PoLabelPage } from '@cfo/domain'
import { api, errorMessage } from '../../lib/api'
import { usePermission } from '../../lib/session'
import { SubLink } from '../kit'
import { usePoApi, type LabelOrders, type LabelSheet } from './api'

/** The last sheet printed, kept for the print page (it lives only in this tab). */
let lastSheet: PoLabelPage[] = []

/**
 * Case labels: one 3 × 2 inch sticker per sealed case, a summary sticker
 * ahead of each order's cases. Tick the cases, press Print labels, and the
 * sheet opens ready for the label printer; each case shows when it was last
 * printed.
 */
export function LabelsScreen({ sheet }: { sheet?: boolean }) {
  const url = usePoApi()
  const qc = useQueryClient()
  const canManage = usePermission('purchasing.manage')
  const canReceive = usePermission('inventory.receive')
  const canPrint = canManage || canReceive
  const q = useQuery({ queryKey: ['purchasing', 'labels'], queryFn: () => api.get<LabelOrders>(url('/labels')), enabled: !sheet })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [onlyNew, setOnlyNew] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pages, setPages] = useState<PoLabelPage[]>(() => (sheet ? lastSheet : []))

  if (sheet || pages.length) return <LabelSheetView pages={pages.length ? pages : lastSheet} onBack={() => setPages([])} />
  if (q.isLoading) return <CenterLoader />
  if (q.error) return <Notice tone="error">{errorMessage(q.error)}</Notice>
  const orders = q.data!.orders
    .map((o) => ({ ...o, cases: o.cases.filter((c) => c.onHand && (!onlyNew || !c.printedDay)) }))
    .filter((o) => o.cases.length)

  const toggle = (serials: string[], on: boolean) => {
    const next = new Set(picked)
    for (const s of serials) if (on) next.add(s)
    else next.delete(s)
    setPicked(next)
  }

  const print = async (): Promise<void> => {
    setError(null)
    try {
      const r = await api.post<LabelSheet>(url('/labels/print'), { serials: [...picked] })
      lastSheet = r.pages
      setPages(r.pages)
      setPicked(new Set())
      void qc.invalidateQueries({ queryKey: ['purchasing', 'labels'] })
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <div className="stack">
      <div className="row wrap between">
        <Checkbox label="Only cases not printed yet" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />
        {canPrint ? (
          <Button onClick={() => void print()} disabled={!picked.size} data-testid="po-labels-print">
            Print {picked.size || ''} {picked.size === 1 ? 'label' : 'labels'}
          </Button>
        ) : null}
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {!orders.length ? (
        <Empty title="No case labels to print">Sealed cases received on a purchase order show here, by order.</Empty>
      ) : (
        orders.map((o) => (
          <Card
            key={o.poId}
            title={
              <span>
                <SubLink to={`orders/${o.poId}`}>{o.number}</SubLink> <span className="muted small">{o.supplier ?? ''}</span>
              </span>
            }
            actions={<Checkbox label="All" checked={o.cases.every((c) => picked.has(c.serial))} onChange={(e) => toggle(o.cases.map((c) => c.serial), e.target.checked)} />}
          >
            <ul className="po-list">
              {o.cases.map((c) => (
                <li key={c.serial}>
                  <Checkbox
                    label={
                      <span>
                        {c.productName} <span className="mono muted">{c.serial}</span>
                      </span>
                    }
                    hint={poLabelPrintedWords(c.printedDay, null)}
                    checked={picked.has(c.serial)}
                    onChange={(e) => toggle([c.serial], e.target.checked)}
                  />
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}
    </div>
  )
}

function LabelSheetView({ pages, onBack }: { pages: PoLabelPage[]; onBack: () => void }) {
  return (
    <div className="po-print-page">
      <div className="po-print-bar po-noprint">
        <button type="button" className="link-button" onClick={onBack}>
          ← Case labels
        </button>
        <Button size="sm" onClick={() => window.print()}>
          Print
        </Button>
      </div>
      {!pages.length ? <Empty title="No sheet to print">Pick cases on Case labels first.</Empty> : null}
      <div className="po-labels">
        {pages.map((p, i) =>
          p.kind === 'po-header' ? (
            <div key={i} className="po-label po-label-head">
              <div className="po-label-po">{p.poNumber}</div>
              <div>{p.supplier ?? ''}</div>
              <div className="small">{p.dateText}</div>
              <div className="small">
                {p.cases} {p.cases === 1 ? 'case' : 'cases'}
              </div>
            </div>
          ) : (
            <div key={i} className="po-label">
              <div className="po-label-name" style={{ fontSize: `${p.namePt}pt` }}>
                {p.nameLines.map((l, j) => (
                  <div key={j}>{l}</div>
                ))}
              </div>
              <div className="po-label-sku-label">SKU</div>
              <div className="po-label-sku">{p.sku || '—'}</div>
              {p.serial ? <div className="po-label-serial mono">{p.serial}</div> : null}
            </div>
          )
        )}
      </div>
    </div>
  )
}
