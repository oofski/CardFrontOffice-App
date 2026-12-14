import { useQuery } from '@tanstack/react-query'
import { Badge, Card, CenterLoader, Empty, Notice, PageHead } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatInstant } from '../../lib/format'

interface ErrorRow {
  id: string
  method: string
  route: string
  status: number
  code: string | null
  message: string
  createdAt: string
}

interface ErrorsResponse {
  last24h: number
  last7d: number
  byRoute: Array<{ method: string; route: string; count: number; lastAt: string }>
  recent: ErrorRow[]
}

/**
 * Server errors: every time the API answered 500 or worse, newest first, and
 * which addresses break most often this week. No personal details are kept
 * (see platform/errorLog.ts); records older than 30 days are deleted.
 */
export function AdminErrors() {
  const q = useQuery({ queryKey: ['admin', 'errors'], queryFn: () => api.get<ErrorsResponse>('/api/admin/errors'), refetchInterval: 30_000 })
  if (q.isLoading) return <CenterLoader />
  if (q.isError || !q.data) return <div className="page"><Notice tone="error">{errorMessage(q.error)}</Notice></div>
  const d = q.data
  return (
    <div className="page wide">
      <PageHead title="Errors" sub="When the app failed on our side (HTTP 500 and up). Kept 30 days, with no personal details." />
      <div className="stack">
        <div className="bento">
          <section className={`tile span-3 ${d.last24h ? 'tile-alert' : ''}`}>
            <span className="tile-label">Last 24 hours</span>
            <span className="figure figure-lg" data-testid="errors-24h">
              {d.last24h}
            </span>
            <span className="tile-sub">{d.last24h ? 'Look at the list below' : 'No errors today'}</span>
          </section>
          <section className="tile span-3">
            <span className="tile-label">Last 7 days</span>
            <span className="figure figure-lg">{d.last7d}</span>
            <span className="tile-sub">{d.byRoute.length ? `across ${d.byRoute.length} address${d.byRoute.length === 1 ? '' : 'es'}` : 'All clear this week'}</span>
          </section>
          <section className="tile span-6 flush">
            <div className="tile-head pad">
              <span className="tile-label">Where, this week</span>
            </div>
            {d.byRoute.length ? (
              <table className="table compact">
                <tbody>
                  {d.byRoute.map((r) => (
                    <tr key={`${r.method} ${r.route}`}>
                      <td>
                        <code>
                          {r.method} {r.route}
                        </code>
                      </td>
                      <td className="num">{r.count}×</td>
                      <td className="num muted small nowrap">{formatInstant(r.lastAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty title="Nothing broke this week" />
            )}
          </section>
        </div>
        <Card title="Most recent" flush>
          {d.recent.length ? (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Status</th>
                    <th>Address</th>
                    <th>What went wrong</th>
                  </tr>
                </thead>
                <tbody>
                  {d.recent.map((e) => (
                    <tr key={e.id}>
                      <td className="nowrap">{formatInstant(e.createdAt)}</td>
                      <td>
                        <Badge tone="danger">{e.status}</Badge>
                      </td>
                      <td>
                        <code>
                          {e.method} {e.route}
                        </code>
                      </td>
                      <td>
                        {e.message}
                        {e.code ? <span className="muted small"> · {e.code}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No errors recorded">When something fails on our side it appears here, with where it happened.</Empty>
          )}
        </Card>
      </div>
    </div>
  )
}
