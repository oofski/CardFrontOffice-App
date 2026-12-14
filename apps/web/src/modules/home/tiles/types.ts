import type { ComponentType } from 'react'
import type { WorkspaceContext } from '../../../lib/types'

/** Which Home a person gets: the office's, or the floor's (by role, as in RM). */
export type HomeBoard = 'office' | 'floor'

/**
 * ONE TILE ON HOME.
 *
 * A tile is a small component that fetches its own data and draws one card. It
 * is listed in HOME_TILES (./index.ts) with the questions that decide whether a
 * person sees it, and those are the SAME questions the API asks on the routes
 * the tile calls: the plan's feature and the person's permission. A tile whose
 * route would answer 403 is never drawn.
 *
 * Adding a tile for another module: see ../TILES.md.
 */
export interface HomeTileDef {
  /** Unique, and stable: the e2e spec finds tiles by data-tile="<key>". */
  key: string
  /** The boards it appears on. */
  boards: readonly HomeBoard[]
  /** Width on the 12-column bento on a wide screen. Phones always get the full width. */
  span: 4 | 6 | 12
  /** Plan feature AND permission (and anything else the route checks). */
  shows: (ws: WorkspaceContext) => boolean
  Tile: ComponentType
}

export const can = (ws: WorkspaceContext, feature: string): boolean => ws.entitlements.features[feature] === true
export const holds = (ws: WorkspaceContext, permission: string): boolean => ws.permissions.includes(permission)
