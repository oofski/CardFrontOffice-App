import { cloneElement, createContext, useContext, useId, useState, type ReactElement, type ReactNode } from 'react'
import { Badge, Field, Notice, Select, type Tone } from '@cfo/ui'
import { SHIP_STAGE_LABELS, formatCents, type ShipFulfillmentStage } from '@cfo/domain'
import { api, errorMessage } from '../../lib/api'
import { useShipUrl, type ShowSummary } from './data'

/**
 * Small pieces every shipping screen shares: which show a list is looking at,
 * money, the stage badge and the error line.
 */

export const money = (cents: number | null | undefined): string => (cents === null || cents === undefined ? '—' : formatCents(cents))

const STAGE_TONES: Record<ShipFulfillmentStage, Tone> = {
  to_pick: 'neutral',
  put_together: 'brand',
  sent: 'brand',
  all_good: 'success',
  exception: 'danger',
  returned: 'warning'
}

export function StageBadge({ stage }: { stage: string }) {
  const s = stage as ShipFulfillmentStage
  return <Badge tone={STAGE_TONES[s] ?? 'neutral'}>{SHIP_STAGE_LABELS[s] ?? stage}</Badge>
}

export function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null
  return <Notice tone="error">{errorMessage(error)}</Notice>
}

/** A slip's break label ("1", "12A") as people say it: "Break 1". */
export const breakName = (label: string | null | undefined): string => (!label ? 'Outside a break' : /^\d/.test(label) ? `Break ${label}` : label)

/** A form field whose label is tied to its control, so screen readers (and tests) find it by name. */
export function F({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactElement<{ id?: string }> }) {
  const id = useId()
  return (
    <Field label={label} hint={hint} htmlFor={id}>
      {cloneElement(children, { id })}
    </Field>
  )
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/* ------------------------------------------------------------ show scope */

/** '' = the show everybody is working; 'all' = every show on the floor; else a show id. */
export type Scope = string

const ScopeCtx = createContext<{ scope: Scope; setScope: (s: Scope) => void }>({ scope: '', setScope: () => undefined })

export function ScopeProvider({ children }: { children: ReactNode }) {
  const [scope, setScope] = useState<Scope>('')
  return <ScopeCtx.Provider value={{ scope, setScope }}>{children}</ScopeCtx.Provider>
}

export function useScope() {
  return useContext(ScopeCtx)
}

/** The query string a list sends for the chosen scope. */
export function scopeQuery(scope: Scope): string {
  if (scope === 'all') return 'all=1'
  if (scope) return `showId=${encodeURIComponent(scope)}`
  return ''
}

export function ScopeSelect({ shows, activeShowId }: { shows: ShowSummary[]; activeShowId: string | null }) {
  const { scope, setScope } = useScope()
  if (shows.length < 2) return null
  const active = shows.find((s) => s.id === activeShowId)
  return (
    <label className="ship-scope">
      <span className="muted small">Show</span>
      <Select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Which show">
        <option value="">{active ? `Working: ${active.label}` : 'The show being worked'}</option>
        {shows
          .filter((s) => s.id !== activeShowId)
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        <option value="all">Every show on the floor</option>
      </Select>
    </label>
  )
}

/** A figure tile: label over a big number. */
export function Tile({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'warn' | 'good' }) {
  return (
    <div className={`ship-tile${tone ? ` ${tone}` : ''}`}>
      <span className="ship-tile-label">{label}</span>
      <span className="ship-tile-value">{value}</span>
      {sub ? <span className="ship-tile-sub">{sub}</span> : null}
    </div>
  )
}

/** A bar that fills as work is done. */
export function Progress({ done, total, label }: { done: number; total: number; label?: string }) {
  const pct = total > 0 ? Math.min(100, Math.round((done * 100) / total)) : 0
  return (
    <div className="ship-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={label}>
      <span style={{ width: `${pct}%` }} />
    </div>
  )
}

/**
 * Open a show's slip PDF in a new tab. The tab is opened on the click itself
 * (so no pop-up blocker stops it) and pointed at the short-lived signed link
 * once the API has issued it.
 */
export function useSlipOpener() {
  const url = useShipUrl()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const open = (showId: string) => {
    const tab = window.open('about:blank', '_blank')
    setBusy(true)
    setError(null)
    api
      .get<{ url: string }>(url(`/shows/${showId}/slip`))
      .then((r) => {
        if (tab) tab.location.href = r.url
        else window.location.href = r.url
      })
      .catch((e: unknown) => {
        tab?.close()
        setError(e)
      })
      .finally(() => setBusy(false))
  }
  return { open, busy, error }
}
