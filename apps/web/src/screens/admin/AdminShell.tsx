import { Link, Navigate, Outlet } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, CenterLoader, Notice } from '@cfo/ui'
import { api, isApiError } from '../../lib/api'
import { useMe } from '../../lib/session'
import { NotFound } from '../../shell/Root'
import { TwoFactorSetup } from '../TwoFactorSetup'

export interface AdminOverview {
  me: { id: string; name: string }
  environment: string
  /** False on staging and local: admins and owners may skip two-step. Always true in production. */
  requireTwoFactor: boolean
  plans: Array<{ key: string; label: string; blurb: string }>
  addOns: string[]
  features: Array<{ key: string; label: string; module: string }>
  limits: Array<{ key: string; label: string; toConfirm?: boolean }>
  releaseModes: string[]
  statuses: string[]
  mail: 'dev' | 'postmark' | 'resend'
}

export function useAdminOverview() {
  return useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api.get<AdminOverview>('/api/admin/overview'), retry: false, staleTime: 60_000 })
}

/**
 * /admin: Card Front Office's own console. Platform admins only, and only with
 * two-step on: the API answers 404 to everyone else, and so does this screen.
 */
export function AdminShell() {
  const me = useMe()
  const overview = useAdminOverview()
  const qc = useQueryClient()
  if (me.isLoading || overview.isLoading) return <CenterLoader />
  if (!me.data?.user) return <Navigate to="/sign-in" search={{ next: '/admin' }} />
  if (isApiError(overview.error, 'admin_two_factor_required')) {
    return (
      <div className="page narrow">
        <div className="stack">
          <h1>Turn on two-step verification</h1>
          <Notice tone="info">The admin console opens every customer's workspace, so it needs two-step verification on your account first.</Notice>
          <div className="card">
            <div className="card-body">
              <TwoFactorSetup onDone={() => void qc.invalidateQueries()} />
            </div>
          </div>
        </div>
      </div>
    )
  }
  if (isApiError(overview.error, 'in_support_access')) {
    return (
      <div className="page">
        <Notice tone="warning">End the support-access visit (the orange bar) to get back to the admin console.</Notice>
      </div>
    )
  }
  if (!overview.data) return <NotFound />
  return (
    <div className="admin">
      <header className="admin-bar">
        <strong>Card Front Office · Admin</strong>
        <Badge tone={overview.data.environment === 'production' ? 'danger' : 'warning'}>{overview.data.environment}</Badge>
        {!overview.data.requireTwoFactor ? <Badge tone="warning">two-step optional</Badge> : null}
        <nav className="admin-nav">
          <Link to="/admin" activeOptions={{ exact: true }}>
            Dashboard
          </Link>
          <Link to="/admin/clients">Clients</Link>
          <Link to="/admin/follow-ups">Follow-ups</Link>
          <Link to="/admin/new">New workspace</Link>
          <Link to="/admin/audit">Audit log</Link>
          <Link to="/admin/flags">Release switches</Link>
          {overview.data.mail === 'dev' ? <Link to="/admin/outbox">Outbox</Link> : null}
        </nav>
        <span className="grow" />
        <Link to="/">Leave admin</Link>
      </header>
      <Outlet />
    </div>
  )
}
