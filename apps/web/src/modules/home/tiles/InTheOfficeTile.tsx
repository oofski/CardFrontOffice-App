import { useQuery } from '@tanstack/react-query'
import { historyMinutesText } from '@cfo/domain'
import { api, orgApi } from '../../../lib/api'
import { formatTime } from '../../../lib/format'
import { useWorkspace } from '../../../lib/session'
import { SubLink } from '../../kit'
import { PRESENCE_WORDS, historyKey, type ActivityDay } from '../../history/api'
import { TileFrame, TileStatus } from './Frame'

/**
 * IN THE OFFICE: who has been on the app today, from their activity. Ported
 * from RM's OfficeTimeCard: the owner's alone, an estimate and never pay.
 */
export function InTheOfficeTile() {
  const ws = useWorkspace()
  const day = useQuery({
    queryKey: historyKey(ws.org.slug, 'activity', 'today'),
    queryFn: () => api.get<ActivityDay>(orgApi(ws.org.slug, '/history/activity')),
    refetchInterval: 60_000
  })
  const people = day.data?.people ?? []
  return (
    <TileFrame
      title="In the office"
      count={people.filter((p) => p.now === 'active').length || null}
      testId="tile-in-the-office"
      action={
        <SubLink module="history" to="activity" className="link-button">
          Time on the app
        </SubLink>
      }
    >
      <TileStatus loading={day.isLoading} error={day.error} />
      {day.data ? (
        people.length ? (
          <ul className="home-list">
            {people.map((p) => (
              <li key={p.userId} className="home-line">
                <span className={`presence ${p.now ?? 'away'}`} aria-hidden />
                <div className="grow">
                  <div className="home-line-text">{p.name}</div>
                  <div className="home-meta">
                    {p.now ? PRESENCE_WORDS[p.now] : 'Away'} · first in {formatTime(p.firstAt, ws.org.timeZone)}
                  </div>
                </div>
                <span className="home-figure" title="Active time today">
                  {historyMinutesText(p.activeMinutes)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="home-empty">Nobody has used the app yet today.</p>
        )
      ) : null}
    </TileFrame>
  )
}
