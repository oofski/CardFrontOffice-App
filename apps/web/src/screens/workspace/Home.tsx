import { Link } from '@tanstack/react-router'
import { PLANS, type PlanKey } from '@cfo/entitlements'
import { Badge, Card, PageHead } from '@cfo/ui'
import { useEntitlements, usePermission, useWorkspace } from '../../lib/session'

/** Phase 1 home: where you are, what you can do, the next steps. (Show night and the dashboard arrive in phase 2.) */
export function Home() {
  const ws = useWorkspace()
  const ent = useEntitlements()
  const canNotes = usePermission('notes.view')
  const canMembers = usePermission('members.manage')
  const canSettings = usePermission('settings.view')
  const plan = PLANS[ent.plan as PlanKey]?.label ?? ent.plan
  return (
    <div className="page">
      <PageHead title={ws.org.name} sub={<>You are <strong>{ws.member.roleLabel}</strong> here · Time zone {ws.org.timeZone.replace(/_/g, ' ')}</>} actions={<Badge tone="brand">{plan} plan</Badge>} />
      <div className="grid-2">
        {canNotes && ent.hasModule('notes') ? (
          <Card title="Notes">
            <p className="muted">Shared notes for the whole workspace.</p>
            <Link className="btn" to="/$orgSlug/notes" params={{ orgSlug: ws.org.slug }}>
              Open notes
            </Link>
          </Card>
        ) : null}
        {canMembers ? (
          <Card title="Bring in your team">
            <p className="muted">Invite people by email and give each one a role: Admin, Manager, Sales, Packer or Bookkeeper.</p>
            <Link className="btn" to="/$orgSlug/settings/members" params={{ orgSlug: ws.org.slug }}>
              Invite people
            </Link>
          </Card>
        ) : null}
        {canSettings ? (
          <Card title="Workspace settings">
            <p className="muted">Your business name, logo and time zone, who is here, and support access.</p>
            <Link className="btn" to="/$orgSlug/settings" params={{ orgSlug: ws.org.slug }}>
              Open settings
            </Link>
          </Card>
        ) : null}
        <Card title="Coming next">
          <p className="muted">Streaming, shipping and the streaming P&amp;L arrive in the next release. They will appear in the menu on the left as they do.</p>
        </Card>
      </div>
    </div>
  )
}
