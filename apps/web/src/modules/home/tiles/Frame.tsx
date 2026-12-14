import type { ReactNode } from 'react'
import { CenterLoader, Notice } from '@cfo/ui'
import { errorMessage } from '../../../lib/api'

/** The card every Home tile is drawn in: a title, an optional count and action, the body. */
export function TileFrame({ title, count, action, children, testId }: { title: ReactNode; count?: ReactNode; action?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="home-tile-card" aria-label={typeof title === 'string' ? title : undefined} data-testid={testId}>
      <header className="home-tile-head">
        <h2 className="tile-label">
          {title}
          {count !== undefined && count !== null ? <span className="home-count">{count}</span> : null}
        </h2>
        {action ? <div className="row">{action}</div> : null}
      </header>
      <div className="home-tile-body">{children}</div>
    </section>
  )
}

/** Loading and error states, the same in every tile. Returns null when the data is there. */
export function TileStatus({ loading, error }: { loading: boolean; error: unknown }) {
  if (loading) return <CenterLoader />
  if (error) {
    return (
      <div className="home-pad">
        <Notice tone="error">{errorMessage(error)}</Notice>
      </div>
    )
  }
  return null
}
