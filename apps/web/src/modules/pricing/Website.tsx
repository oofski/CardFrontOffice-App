import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PRICING_OUTCOME_LABEL, PRICING_SOURCE_LABEL, type PricingSource } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Empty, Notice } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { pricingKey, type PricingPageData, type WebRunView } from './api'
import { money, plural } from './parts'

const OUTCOME_TONE = { running: 'brand', done: 'success', warning: 'warning', failed: 'danger', stopped: 'neutral' } as const

/**
 * WEBSITE PRICING: read the switched-on stores, then put every price that
 * makes the margin on the website. By hand here, or every day at a set time
 * (Settings). Each run says what it changed and what it left alone.
 */
export function WebsiteTab({ data }: { data: PricingPageData }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const runs = useQuery({
    queryKey: pricingKey(ws.org.slug, 'website-runs'),
    queryFn: () => api.get<{ runs: WebRunView[]; daily: boolean; at: string; timeZone: string }>(orgApi(ws.org.slug, '/pricing/website-runs'))
  })
  const [open, setOpen] = useState<string | null>(null)
  const start = useMutation({
    mutationFn: () => api.post(orgApi(ws.org.slug, '/pricing/website-run'), {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: pricingKey(ws.org.slug) })
  })
  const running = data.website.running
  const sources = (Object.keys(data.settings.sources) as PricingSource[]).filter((s) => data.settings.sources[s])
  if (runs.isLoading) return <CenterLoader />
  return (
    <div className="pr-website">
      <div className="pr-toolbar">
        {data.can.manage && data.can.costs && (
          <Button variant="primary" disabled={!!running} loading={start.isPending} onClick={() => start.mutate()}>
            {running ? 'Pricing the website…' : 'Price the website now'}
          </Button>
        )}
        <span className="pr-muted">
          {data.settings.dailyPricing ? `Every day at ${data.settings.dailyPricingAt} (${data.timeZone}).` : 'Daily pricing is off.'} Prices come from{' '}
          {sources.length ? sources.map((s) => PRICING_SOURCE_LABEL[s]).join(', ') : 'no source (switch one on in Settings)'}.
        </span>
      </div>
      {start.error && <Notice tone="error">{errorMessage(start.error)}</Notice>}
      <Notice tone="neutral">The prices applied here are kept by Pricing for the website to use; the catalog&apos;s own sale price is not changed.</Notice>
      {runs.error && <Notice tone="error">{errorMessage(runs.error)}</Notice>}
      {runs.data && runs.data.runs.length === 0 && <Empty title="No runs yet">Each run of website pricing shows here with what it changed.</Empty>}
      {runs.data && runs.data.runs.length > 0 && (
        <Card flush>
          <table className="table pr-table">
            <thead>
              <tr>
                <th>Started</th>
                <th>How it went</th>
                <th className="num">Changed</th>
                <th className="num">Same</th>
                <th className="num">Below the margin</th>
                <th className="num">No price</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {runs.data.runs.map((r) => (
                <RunRow key={r.id} run={r} timeZone={data.timeZone} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  )
}

function RunRow({ run, timeZone, open, onToggle }: { run: WebRunView; timeZone: string; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr>
        <td data-label="Started">
          {formatInstant(run.startedAt, timeZone)}
          <span className="pr-muted">{run.trigger === 'scheduled' ? 'Daily pricing' : (run.startedByName ?? 'By hand')}</span>
        </td>
        <td data-label="How it went">
          <Badge tone={OUTCOME_TONE[run.outcome]}>{PRICING_OUTCOME_LABEL[run.outcome]}</Badge>
          {run.storeRead && <span className="pr-muted">Stores: {plural(run.storeRead.read, 'price')} read of {plural(run.storeRead.pages, 'page')}</span>}
        </td>
        <td data-label="Changed" className="num">
          {run.changed}
        </td>
        <td data-label="Same" className="num">
          {run.unchanged}
        </td>
        <td data-label="Below the margin" className="num">
          {run.below}
        </td>
        <td data-label="No price" className="num">
          {run.noPrice}
        </td>
        <td data-label="" className="num">
          {(run.changes.length > 0 || run.belowNames.length > 0 || run.noPriceNames.length > 0 || run.error) && (
            <Button size="sm" variant="ghost" onClick={onToggle}>
              {open ? 'Hide' : 'Details'}
            </Button>
          )}
        </td>
      </tr>
      {open && (
        <tr className="pr-detail-row">
          <td colSpan={7}>
            {run.error && <Notice tone="warning">{run.error}</Notice>}
            {run.changes.length > 0 && (
              <ul className="pr-changes">
                {run.changes.map((c) => (
                  <li key={c.productId}>
                    {c.name}: {c.fromCents === null ? 'no price' : money(c.fromCents)} → <strong>{money(c.toCents)}</strong>
                    {c.source ? <span className="pr-muted"> ({PRICING_SOURCE_LABEL[c.source as PricingSource] ?? c.source})</span> : null}
                  </li>
                ))}
              </ul>
            )}
            {run.belowNames.length > 0 && <p className="pr-muted">Below the margin, left alone: {run.belowNames.join(', ')}</p>}
            {run.noPriceNames.length > 0 && <p className="pr-muted">Nothing to price from: {run.noPriceNames.join(', ')}</p>}
          </td>
        </tr>
      )}
    </>
  )
}
