import { useState } from 'react'
import { Badge, Button, Input, Notice, PageHead } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatTime } from '../../lib/format'
import { ModuleTabs, SubLink, useSubPath } from '../kit'
import { useOverview, useRefreshStreaming, useStreamAccess, useStreamApi } from './api'
import { Calendar } from './Calendar'
import { LedgerTab } from './Ledger'
import { MonthClose } from './MonthClose'
import { Planner } from './Planner'
import { ProfitTab } from './Profit'
import { ShowDetailPage } from './ShowDetail'
import { ShowsTab } from './Shows'
import './streaming.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

/**
 * STREAMING: shows on a marketplace (Whatnot), what was broken on each at real
 * cost, giveaways, the ledger upload, profit per break, month close and the
 * break planner. Ported from RM's Streaming module and the streaming half of
 * its Finance module.
 */
export default function StreamingModule() {
  const sub = useSubPath()
  const access = useStreamAccess()
  const tab = sub[0] ?? ''
  return (
    <div className="page st-page">
      <PageHead title="Streaming" sub="Shows, breaks at real cost, the Whatnot ledger and profit per break." />
      <LiveBar />
      <ModuleTabs
        tabs={[
          { to: '', label: 'Shows' },
          { to: 'calendar', label: 'Calendar' },
          { to: 'ledger', label: 'Ledger', hidden: !access.ledger },
          { to: 'profit', label: 'Profit', hidden: !access.profit },
          { to: 'close', label: 'Month close', hidden: !access.monthClose },
          { to: 'planner', label: 'Planner', hidden: !access.planner }
        ]}
      />
      <div className="st-body">
        {tab === 'shows' && sub[1] ? <ShowDetailPage id={sub[1]} /> : null}
        {tab === '' ? <ShowsTab /> : null}
        {tab === 'calendar' ? <Calendar /> : null}
        {tab === 'ledger' && access.ledger ? <LedgerTab /> : null}
        {tab === 'profit' && access.profit ? <ProfitTab /> : null}
        {tab === 'close' && access.monthClose ? <MonthClose /> : null}
        {tab === 'planner' && access.planner ? <Planner /> : null}
      </div>
    </div>
  )
}

/** The live show with End stream, or Go live. Always on top of the module. */
function LiveBar() {
  const overview = useOverview()
  const access = useStreamAccess()
  const url = useStreamApi()
  const refresh = useRefreshStreaming()
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const live = overview.data?.live ?? null
  const tz = overview.data?.timeZone

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      setTitle('')
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (!overview.data) return null
  if (live) {
    return (
      <div className="st-live" data-testid="live-bar">
        <span className="st-live-dot" aria-hidden />
        <Badge tone="danger">LIVE</Badge>
        <SubLink to={`shows/${live.id}`} className="st-live-title">
          {live.title}
        </SubLink>
        <span className="muted small">since {formatTime(live.startedAt, tz)}</span>
        <span className="grow" />
        {access.manage ? (
          <Button size="sm" variant="danger" loading={busy} onClick={() => run(() => api.post(url(`/shows/${live.id}/end`)))}>
            End stream
          </Button>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </div>
    )
  }
  if (!access.manage) return null
  return (
    <div className="st-golive">
      <Input placeholder="Show title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} aria-label="Show title" />
      <Button variant="primary" loading={busy} onClick={() => run(() => api.post(url('/shows/live'), { title: title.trim() || undefined }))}>
        Go live
      </Button>
      {error ? <Notice tone="error">{error}</Notice> : null}
    </div>
  )
}
