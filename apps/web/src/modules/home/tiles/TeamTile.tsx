import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { api, orgApi } from '../../../lib/api'
import { usePermission, useWorkspace } from '../../../lib/session'
import type { Member } from '../../../lib/types'
import { TileFrame, TileStatus } from './Frame'

interface MembersResponse {
  members: Member[]
  seats: { used: number; limit: number | null }
}

/** Who is in the workspace, by role, with the way to invite more. Same query (and cache) as Settings → Members. */
export function TeamTile() {
  const ws = useWorkspace()
  const canManage = usePermission('members.manage')
  const members = useQuery({ queryKey: ['ws', ws.org.slug, 'members'], queryFn: () => api.get<MembersResponse>(orgApi(ws.org.slug, '/members')) })
  const list = members.data?.members ?? []
  const seats = members.data?.seats
  const byRole = new Map<string, number>()
  for (const m of list) byRole.set(m.roleLabel, (byRole.get(m.roleLabel) ?? 0) + 1)
  return (
    <TileFrame
      title="Team"
      count={list.length || null}
      testId="tile-team"
      action={
        canManage ? (
          <Link className="link-button" to="/$orgSlug/settings/members" params={{ orgSlug: ws.org.slug }}>
            Invite people
          </Link>
        ) : null
      }
    >
      <TileStatus loading={members.isLoading} error={members.error} />
      {members.data ? (
        <div className="home-pad stack tight">
          {seats?.limit ? (
            <p className="muted small">
              {seats.used} of {seats.limit} seats in use
            </p>
          ) : null}
          <div className="home-roles">
            {[...byRole.entries()].map(([role, n]) => (
              <span key={role} className="home-chip">
                {n} {role}
              </span>
            ))}
          </div>
          {list.length === 1 ? (
            <p className="muted small">Just you so far. Invite people by email and give each one a role; each role sees only what it needs.</p>
          ) : (
            <ul className="home-names">
              {list.slice(0, 8).map((m) => (
                <li key={m.id}>
                  <span>{m.name}</span>
                  <span className="muted small">{m.roleLabel}</span>
                </li>
              ))}
              {list.length > 8 ? <li className="muted small">and {list.length - 8} more</li> : null}
            </ul>
          )}
        </div>
      ) : null}
    </TileFrame>
  )
}
