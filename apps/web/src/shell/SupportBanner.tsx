import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@cfo/ui'
import { api } from '../lib/api'
import { formatTime } from '../lib/format'
import type { SupportInfo } from '../lib/types'

/**
 * The orange bar across the top of every screen during a support-access visit:
 * "Support access as [name], ends at [time]", with End. It cannot be hidden.
 */
export function SupportBanner({ support }: { support: SupportInfo }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState(() => minutesLeft(support.endsAt))
  useEffect(() => {
    const t = setInterval(() => {
      const m = minutesLeft(support.endsAt)
      setLeft(m)
      if (m <= 0) void qc.invalidateQueries()
    }, 15_000)
    return () => clearInterval(t)
  }, [support.endsAt, qc])

  const end = async (): Promise<void> => {
    setBusy(true)
    const r = await api.post<{ signInAgain: boolean }>('/api/support/end').catch(() => ({ signInAgain: true }))
    qc.clear()
    window.location.assign(r.signInAgain ? '/sign-in' : '/admin')
  }

  return (
    <div className="support-banner" role="status" data-testid="support-banner">
      <span className="support-dot" aria-hidden />
      <span className="grow">
        <strong>
          Support access as {support.targetName}, ends at {formatTime(support.endsAt)}
        </strong>
        <span className="support-meta">
          {' '}
          · {support.adminName} · {left > 0 ? `${left} min left` : 'ending now'} · Reason: {support.reason}
        </span>
      </span>
      <Button variant="support" size="sm" onClick={end} loading={busy}>
        End
      </Button>
    </div>
  )
}

function minutesLeft(iso: string): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000))
}
