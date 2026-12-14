import { roleOpensModule } from '@cfo/entitlements'
import type { WorkspaceContext } from '../../../lib/types'
import { InTheOfficeTile } from './InTheOfficeTile'
import { NotesTile } from './NotesTile'
import { RecentActivityTile } from './RecentActivityTile'
import { RemindersTile } from './RemindersTile'
import { SendReminderTile } from './SendReminderTile'
import { TeamTile } from './TeamTile'
import { YourListTile } from './YourListTile'
import { can, holds, type HomeBoard, type HomeTileDef } from './types'

export type { HomeBoard, HomeTileDef } from './types'

/** Not during a support visit: the activity card is the owner's own view of their people. */
const ownerInPerson = (ws: WorkspaceContext): boolean => ws.member.role === 'owner' && !ws.supportAccess

/**
 * THE TILES ON HOME, in the order they are drawn. Each decides for itself
 * whether a person sees it (the same feature and permission its API route
 * checks), so a tile for a module the plan lacks simply is not there.
 *
 * Tiles that need the modules being built elsewhere (sales, stock, shows,
 * shipping, money, people) are listed in ../TILES.md with the data each needs.
 */
export const HOME_TILES: readonly HomeTileDef[] = [
  {
    key: 'reminders',
    boards: ['office'],
    span: 6,
    shows: (ws) => can(ws, 'home.reminders') && holds(ws, 'home.inbox'),
    Tile: RemindersTile
  },
  {
    key: 'your-list',
    boards: ['office', 'floor'],
    span: 6,
    shows: (ws) => can(ws, 'home.reminders'),
    Tile: YourListTile
  },
  {
    key: 'send-reminder',
    boards: ['office', 'floor'],
    span: 6,
    shows: (ws) => can(ws, 'home.reminders') && !holds(ws, 'home.inbox'),
    Tile: SendReminderTile
  },
  {
    key: 'in-the-office',
    boards: ['office'],
    span: 6,
    shows: (ws) => can(ws, 'history.whoDidWhat') && holds(ws, 'history.view') && ownerInPerson(ws),
    Tile: InTheOfficeTile
  },
  {
    key: 'recent-activity',
    boards: ['office'],
    span: 6,
    shows: (ws) => can(ws, 'history.whoDidWhat') && holds(ws, 'history.view'),
    Tile: RecentActivityTile
  },
  {
    key: 'notes',
    boards: ['office', 'floor'],
    span: 6,
    shows: (ws) => ws.entitlements.modules.includes('notes') && roleOpensModule('notes', ws.permissions),
    Tile: NotesTile
  },
  {
    key: 'team',
    boards: ['office'],
    span: 6,
    shows: (ws) => holds(ws, 'members.view'),
    Tile: TeamTile
  }
]

/** The tiles one person sees on one board. */
export function tilesFor(ws: WorkspaceContext, board: HomeBoard): HomeTileDef[] {
  return HOME_TILES.filter((t) => t.boards.includes(board) && t.shows(ws))
}
