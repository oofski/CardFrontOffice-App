import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { api, orgApi } from '../../../lib/api'
import { formatInstant } from '../../../lib/format'
import { useWorkspace } from '../../../lib/session'
import type { Note } from '../../../lib/types'
import { TileFrame, TileStatus } from './Frame'

const SHOW = 4

/** The latest shared notes, with the way into Notes. Same query key as the Notes screen, so the two share a cache. */
export function NotesTile() {
  const ws = useWorkspace()
  const notes = useQuery({ queryKey: ['ws', ws.org.slug, 'notes'], queryFn: () => api.get<Note[]>(orgApi(ws.org.slug, '/notes')) })
  const latest = (notes.data ?? []).slice(0, SHOW)
  return (
    <TileFrame
      title="Notes"
      testId="tile-notes"
      action={
        <Link className="link-button" to="/$orgSlug/notes" params={{ orgSlug: ws.org.slug }}>
          Open notes
        </Link>
      }
    >
      <TileStatus loading={notes.isLoading} error={notes.error} />
      {notes.data ? (
        latest.length ? (
          <ul className="home-list">
            {latest.map((n) => (
              <li key={n.id} className="home-line">
                <span className="home-chip mono">{n.label}</span>
                <div className="grow">
                  <div className="home-line-text clamp">{n.body}</div>
                  <div className="home-meta">{formatInstant(n.createdAt, ws.org.timeZone, { withYear: false })}</div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="home-empty">No notes yet.</p>
        )
      ) : null}
    </TileFrame>
  )
}
