import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { homeBoardFor } from '@cfo/domain'
import { Card } from '@cfo/ui'
import { usePermission, useWorkspace } from '../../lib/session'
import { useHomeAccess } from './api'
import { HomeLists } from './Lists'
import { HomeStrip } from './Strip'
import { tilesFor } from './tiles'
import { HomeViewContext, type HomeView } from './view'
import './home.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

/**
 * HOME: the workspace's front page (/:orgSlug). Ported from RM's HomeModule.
 *
 * The strip (greeting, the day, pills) on top; then either the board, a bento
 * of tiles from HOME_TILES, or Lists. Which board is by ROLE, as in RM: the
 * floor (packers) gets its own list, a way to send a reminder and notes; the
 * office gets the inbox, the team's activity and the rest. Each tile asks the
 * plan and the permission its own route asks, so nobody sees a card that would
 * answer 403.
 */
export default function HomeModule() {
  const ws = useWorkspace()
  const access = useHomeAccess()
  const canMembers = usePermission('members.manage')
  const [view, setView] = useState<HomeView>('today')
  const board = homeBoardFor(ws.member.role)
  const tiles = tilesFor(ws, board)
  const showLists = access.lists && view === 'lists'

  return (
    <HomeViewContext.Provider value={{ view, set: setView }}>
      <div className="page home">
        <HomeStrip />
        {access.lists ? (
          <div className="seg home-seg" role="tablist" aria-label="Home view">
            <button type="button" role="tab" aria-selected={!showLists} onClick={() => setView('today')}>
              Today
            </button>
            <button type="button" role="tab" aria-selected={showLists} onClick={() => setView('lists')}>
              Lists
            </button>
          </div>
        ) : null}
        {showLists ? (
          <HomeLists />
        ) : tiles.length ? (
          <div className="bento home-board" data-board={board}>
            {tiles.map((t) => (
              <div key={t.key} className={`tile flush span-${t.span} home-tile`} data-tile={t.key}>
                <t.Tile />
              </div>
            ))}
          </div>
        ) : (
          <Card>
            <div className="empty">
              <h3>Nothing here for you yet</h3>
              <p>
                Home fills up as your plan’s modules arrive: tonight’s show, what still needs packing and, from Solo, reminders, lists and the business dashboard.
                {canMembers ? (
                  <>
                    {' '}
                    Meanwhile,{' '}
                    <Link to="/$orgSlug/settings/members" params={{ orgSlug: ws.org.slug }}>
                      invite your team
                    </Link>
                    .
                  </>
                ) : null}
              </p>
            </div>
          </Card>
        )}
      </div>
    </HomeViewContext.Provider>
  )
}
