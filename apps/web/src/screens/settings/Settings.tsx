import { Link, Outlet } from '@tanstack/react-router'
import { PageHead } from '@cfo/ui'
import { usePermission, useWorkspace } from '../../lib/session'
import { NoAccess } from '../workspace/Gates'

/** /:orgSlug/settings: tabs for profile, members, roles and support access. Needs settings.view. */
export function SettingsLayout() {
  const ws = useWorkspace()
  const canView = usePermission('settings.view')
  const canMembers = usePermission('members.view')
  if (!canView) return <NoAccess what="Settings" />
  const p = { orgSlug: ws.org.slug }
  return (
    <div className="page">
      <PageHead title="Settings" sub={ws.org.name} />
      <nav className="tabs">
        <Link to="/$orgSlug/settings" params={p} className="tab" activeOptions={{ exact: true }}>
          Workspace
        </Link>
        {canMembers ? (
          <Link to="/$orgSlug/settings/members" params={p} className="tab">
            Members
          </Link>
        ) : null}
        <Link to="/$orgSlug/settings/roles" params={p} className="tab">
          Roles
        </Link>
        <Link to="/$orgSlug/settings/support" params={p} className="tab">
          Support access
        </Link>
      </nav>
      <Outlet />
    </div>
  )
}
