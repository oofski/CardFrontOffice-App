import { useQuery } from '@tanstack/react-query'
import { Badge } from '@cfo/ui'
import { api, orgApi } from '../../../lib/api'
import { formatInstant } from '../../../lib/format'
import { useWorkspace } from '../../../lib/session'
import { SubLink } from '../../kit'
import { historyKey, type HistoryPage } from '../../history/api'
import { TileFrame, TileStatus } from './Frame'

const SHOW = 6

/** The last few things anybody did here, in plain words, from History. */
export function RecentActivityTile() {
  const ws = useWorkspace()
  const page = useQuery({
    queryKey: historyKey(ws.org.slug, 'recent'),
    queryFn: () => api.get<HistoryPage>(orgApi(ws.org.slug, `/history?limit=${SHOW}`)),
    refetchInterval: 60_000
  })
  return (
    <TileFrame
      title="Recent activity"
      testId="tile-recent-activity"
      action={
        <SubLink module="history" to="" className="link-button">
          Open history
        </SubLink>
      }
    >
      <TileStatus loading={page.isLoading} error={page.error} />
      {page.data ? (
        page.data.entries.length ? (
          <ul className="feed">
            {page.data.entries.map((e) => (
              <li key={e.id}>
                <span className="feed-dot" aria-hidden />
                <div className="grow">
                  <span className="feed-what">
                    {e.words}
                    {e.record ? <span className="muted"> · {e.record}</span> : null}
                  </span>
                  <span className="muted small">
                    {e.by?.name ?? 'Card Front Office'} · {formatInstant(e.at, ws.org.timeZone, { withYear: false })}
                    {e.impersonator ? (
                      <>
                        {' '}
                        <Badge tone="support">support: {e.impersonator.name}</Badge>
                      </>
                    ) : null}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="home-empty">Nothing has happened here yet.</p>
        )
      ) : null}
    </TileFrame>
  )
}
