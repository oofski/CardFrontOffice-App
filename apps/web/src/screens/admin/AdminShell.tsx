import { useEffect, useRef, useState } from 'react'
import { Link, Outlet, useLocation } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, BrandLogo, Button, CenterLoader, Notice } from '@cfo/ui'
import { api, isApiError } from '../../lib/api'
import { signOutAndLeave } from '../../lib/auth'
import { useMe } from '../../lib/session'
import type { Me } from '../../lib/types'
import { GoToSignIn, NotFound } from '../../shell/Root'
import { TwoFactorSetup } from '../TwoFactorSetup'

export interface AdminOverview {
  me: { id: string; name: string }
  environment: string
  /** The running build: the commit Render deployed, or "dev". */
  version: string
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

/** The little counts beside the menu: follow-ups due today and server errors in the last day. */
function useAdminBadges(enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'badges'],
    queryFn: () => api.get<{ followUpsDue: number; errorsLast24h: number }>('/api/admin/badges'),
    enabled,
    refetchInterval: 60_000
  })
}

/**
 * /admin: Card Front Office's own console. Platform admins only: the API
 * answers 404 to everyone else, and so does this screen.
 *
 * Laid out like the workspace app (a white sidebar on a tinted canvas) so the
 * two feel like one product. The foot of the sidebar is how you leave: open
 * one of your workspaces, your account, or sign out.
 */
export function AdminShell() {
  const me = useMe()
  const overview = useAdminOverview()
  const badges = useAdminBadges(!!overview.data)
  const qc = useQueryClient()
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => setMenuOpen(false), [location.pathname])

  if (me.isLoading || overview.isLoading) return <CenterLoader />
  if (!me.data?.user) return <GoToSignIn next={location.pathname} />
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
          <div className="row">
            <Button variant="ghost" onClick={() => void signOutAndLeave(() => qc.clear())}>
              Sign out
            </Button>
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
  const o = overview.data
  const b = badges.data

  return (
    <div className={`shell admin-shell ${menuOpen ? 'menu-open' : ''}`}>
      <aside className="sidebar admin-sidebar" aria-label="Admin console">
        <Link to="/admin" className="admin-brand" aria-label="Admin dashboard">
          <BrandLogo size={30} sub="Admin console" />
        </Link>
        <div className="row wrap admin-env">
          <Badge tone={o.environment === 'production' ? 'danger' : 'warning'}>{o.environment}</Badge>
          {!o.requireTwoFactor ? <Badge>two-step optional</Badge> : null}
        </div>

        <nav className="nav" aria-label="Console">
          <span className="nav-group">Overview</span>
          <Link to="/admin" activeOptions={{ exact: true }} className="nav-link">
            Dashboard
          </Link>
          <Link to="/admin/follow-ups" className="nav-link">
            Follow-ups
            {b?.followUpsDue ? <span className="nav-count">{b.followUpsDue}</span> : null}
          </Link>
          <span className="nav-group">Clients</span>
          <Link to="/admin/clients" className="nav-link">
            All clients
          </Link>
          <Link to="/admin/new" className="nav-link">
            Add a client
          </Link>
          <span className="nav-group">Platform</span>
          <Link to="/admin/errors" className="nav-link">
            Errors
            {b?.errorsLast24h ? <span className="nav-count danger">{b.errorsLast24h}</span> : null}
          </Link>
          <Link to="/admin/flags" className="nav-link">
            Release switches
          </Link>
          <Link to="/admin/audit" className="nav-link">
            Audit log
          </Link>
          {o.mail === 'dev' ? (
            <Link to="/admin/outbox" className="nav-link">
              Outbox
            </Link>
          ) : null}
        </nav>

        <div className="sidebar-foot">
          <OpenTheApp me={me.data} />
          <Link to="/account" className="nav-link">
            My account
          </Link>
          <button className="nav-link as-button" data-testid="admin-sign-out" onClick={() => void signOutAndLeave(() => qc.clear())}>
            Sign out
          </button>
          <div className="admin-who">
            <span className="ws-name">{me.data.user.name}</span>
            <span className="ws-role">
              Version <code>{o.version}</code>
            </span>
          </div>
        </div>
      </aside>
      <div className="shell-main">
        <div className="topbar">
          <Button variant="ghost" size="sm" onClick={() => setMenuOpen(!menuOpen)} aria-label="Menu">
            ☰
          </Button>
          <BrandLogo size={24} sub="Admin console" />
        </div>
        <main>
          <Outlet />
        </main>
      </div>
      <button className="shell-scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />
    </div>
  )
}

/**
 * "Open the app": the way out of the console into a workspace, as its member.
 * Lists the workspaces you belong to; with none, offers to make a demo one.
 */
function OpenTheApp({ me }: { me: Me }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const list = me.workspaces ?? []
  return (
    <div className="open-app" ref={box}>
      <button className="nav-link as-button open-app-btn" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
        Open the app <span aria-hidden>▸</span>
      </button>
      {open ? (
        <div className="ws-menu open-app-menu" role="menu">
          {list.length ? <span className="menu-label">Your workspaces</span> : <span className="menu-label">You are not in a workspace yet</span>}
          {list.map((w) => (
            <a key={w.id} role="menuitem" href={`/${w.slug}`}>
              <span className="ws-initial sm">{w.name.slice(0, 1).toUpperCase()}</span>
              <span className="grow">{w.name}</span>
              <span className="muted small">{w.role}</span>
            </a>
          ))}
          <hr />
          <Link role="menuitem" to="/admin/new" search={{ owner: 'me' }}>
            + New demo workspace (you're the owner)
          </Link>
        </div>
      ) : null}
    </div>
  )
}
