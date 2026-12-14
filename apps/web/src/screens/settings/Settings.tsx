import { Link, Outlet } from '@tanstack/react-router'
import { PageHead } from '@cfo/ui'
import { usePermission, useWorkspace } from '../../lib/session'
import { NoAccess } from '../workspace/Gates'

/** /:orgSlug/settings: tabs for profile, members, roles and support access. Needs settings.view (or roles.manage, for Roles alone). */
export function SettingsLayout() {
  const ws = useWorkspace()
  const canView = usePermission('settings.view')
  const canMembers = usePermission('members.view')
  // Someone given "Adjust what each role can do" may use Roles (and Members) without the rest of Settings.
  const canRoles = usePermission('roles.manage')
  if (!canView && !canRoles) return <NoAccess what="Settings" />
  const p = { orgSlug: ws.org.slug }
  return (
    <div className="page">
      <PageHead title="Settings" sub={ws.org.name} />
      <nav className="tabs">
        {canView ? (
          <Link to="/$orgSlug/settings" params={p} className="tab" activeOptions={{ exact: true }}>
            Workspace
          </Link>
        ) : null}
        {canMembers ? (
          <Link to="/$orgSlug/settings/members" params={p} className="tab">
            Members
          </Link>
        ) : null}
        <Link to="/$orgSlug/settings/roles" params={p} className="tab">
          Roles
        </Link>
        {canView ? (
          <Link to="/$orgSlug/settings/support" params={p} className="tab">
            Support access
          </Link>
        ) : null}
      </nav>
      <Outlet />
    </div>
  )
}
