import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useParams } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { MODULES, type ModuleKey } from '@cfo/entitlements'
import { workspaceTitle } from '@cfo/domain'
import { Badge, BrandMark, Button, CenterLoader, Notice } from '@cfo/ui'
import { isApiError, orgApi } from '../lib/api'
import { signOutAndLeave } from '../lib/auth'
import { moduleState, useMe, useWorkspaceQuery, WorkspaceProvider } from '../lib/session'
import type { Me, WorkspaceContext } from '../lib/types'
import { TwoFactorSetup } from '../screens/TwoFactorSetup'
import { MODULE_SCREENS } from '../modules/registry'
import { MorningBrief } from '../modules/home/Brief'
import { ActivityPinger } from '../modules/history/activity'
import { GoToSignIn, NotFound } from './Root'

const SIDEBAR_MODULES = (Object.values(MODULES) as Array<(typeof MODULES)[ModuleKey]>).filter((m) => m.key !== 'home').sort((a, b) => a.order - b.order)

/**
 * /:orgSlug/...: the workspace. Loads who-I-am-here (role, permissions, plan),
 * stops an owner without two-step at the setup screen, then draws the sidebar
 * (only modules the plan includes AND the role opens) around the page.
 */
export function WorkspaceShell() {
  const { orgSlug } = useParams({ strict: false }) as { orgSlug: string }
  const location = useLocation()
  const me = useMe()
  const ws = useWorkspaceQuery(orgSlug)
  const qc = useQueryClient()
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => setMenuOpen(false), [location.pathname])
  const code = ws.data?.org.shortCode
  // The tab reads "Card Front Office - DB" in every workspace screen.
  useEffect(() => {
    if (!code) return
    const before = document.title
    document.title = workspaceTitle(code)
    return () => {
      document.title = before
    }
  }, [code])

  if (me.isLoading || ws.isLoading) return <CenterLoader />
  if (!me.data?.user) return <GoToSignIn next={location.pathname} />
  if (ws.isError || !ws.data) {
    if (isApiError(ws.error, undefined, 401)) return <GoToSignIn next={location.pathname} />
    return <NotFound what="workspace" />
  }
  const w = ws.data
  if (w.needsTwoFactor) {
    return (
      <div className="page narrow">
        <div className="stack">
          <h1>Turn on two-step verification</h1>
          <Notice tone="info">
            You own <strong>{w.org.name}</strong>. Owners can change billing, people and every record, so the account needs a second step before the workspace opens.
          </Notice>
          <div className="card">
            <div className="card-body">
              <TwoFactorSetup onDone={() => void qc.invalidateQueries()} />
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <WorkspaceProvider value={w}>
      <div className={`shell ${menuOpen ? 'menu-open' : ''}`}>
        <Sidebar me={me.data} ws={w} />
        <div className="shell-main">
          <div className="topbar">
            <Button variant="ghost" size="sm" onClick={() => setMenuOpen(!menuOpen)} aria-label="Menu">
              ☰
            </Button>
            <BrandMark size={22} />
            <strong>{workspaceTitle(w.org.shortCode)}</strong>
          </div>
          <main>
            <Outlet />
          </main>
        </div>
        <button className="shell-scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />
      </div>
      <MorningBrief />
      <ActivityPinger />
    </WorkspaceProvider>
  )
}

function Sidebar({ me, ws }: { me: Me; ws: WorkspaceContext }) {
  const qc = useQueryClient()
  const slug = ws.org.slug
  const [switcher, setSwitcher] = useState(false)
  const open = SIDEBAR_MODULES.filter((m) => moduleState(ws, m.key) === 'open')
  const locked = SIDEBAR_MODULES.filter((m) => moduleState(ws, m.key) === 'locked')
  const others = (me.workspaces ?? []).filter((x) => x.slug !== slug)
  const canSettings = ws.permissions.includes('settings.view')
  const inSupport = !!me.support
  // Nothing to switch to and nothing to create: the name is just a label.
  const noMenu = !others.length && (inSupport || !me.canCreateWorkspace)

  return (
    <aside className="sidebar">
      <Link to="/$orgSlug" params={{ orgSlug: slug }} className="ws-brand">
        <BrandMark size={26} />
        <span data-testid="workspace-title">{workspaceTitle(ws.org.shortCode)}</span>
      </Link>
      <div className="ws-switch">
        <button className="ws-current" onClick={() => setSwitcher(!switcher)} aria-expanded={switcher} disabled={noMenu}>
          {ws.org.hasLogo ? (
            <img className="ws-logo" src={`${orgApi(slug, '/files/logo')}?v=${ws.org.logoVersion ?? ''}`} alt="" />
          ) : (
            <span className="ws-initial">{ws.org.name.slice(0, 1).toUpperCase()}</span>
          )}
          <span className="grow">
            <span className="ws-name">{ws.org.name}</span>
            <span className="ws-role">{ws.member.roleLabel}</span>
          </span>
          {!noMenu ? <span aria-hidden>▾</span> : null}
        </button>
        {switcher && !noMenu ? (
          <div className="ws-menu" role="menu">
            {others.map((o) => (
              <a key={o.id} role="menuitem" href={`/${o.slug}`}>
                {o.name} <span className="muted small">{o.shortCode}</span>
              </a>
            ))}
            {others.length && me.canCreateWorkspace ? <hr /> : null}
            {me.canCreateWorkspace ? (
              <Link role="menuitem" to="/welcome">
                + Create a workspace
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>

      <nav className="nav">
        <Link to="/$orgSlug" params={{ orgSlug: slug }} activeOptions={{ exact: true }} className="nav-link">
          Home
        </Link>
        {open.map((m) =>
          m.key === 'notes' ? (
            <Link key={m.key} to="/$orgSlug/notes" params={{ orgSlug: slug }} className="nav-link">
              {m.label}
            </Link>
          ) : (
            <Link key={m.key} to="/$orgSlug/$module" params={{ orgSlug: slug, module: m.path }} className="nav-link">
              {m.label}
              {!MODULE_SCREENS[m.key]?.ready ? <span className="nav-soon">soon</span> : null}
            </Link>
          )
        )}
        {canSettings ? (
          <Link to="/$orgSlug/settings" params={{ orgSlug: slug }} className="nav-link">
            Settings
          </Link>
        ) : null}
      </nav>

      <div className="sidebar-foot">
        {locked.length ? (
          <Link to="/$orgSlug/upgrade" params={{ orgSlug: slug }} className="nav-link nav-upgrade">
            More on other plans <Badge tone="brand">{locked.length}</Badge>
          </Link>
        ) : null}
        {me.user?.isPlatformAdmin ? (
          <Link to="/admin" className="nav-link">
            Admin console
          </Link>
        ) : null}
        <Link to="/account" className="nav-link">
          {me.user?.name ?? 'My account'}
        </Link>
        {!inSupport ? (
          <button className="nav-link as-button" onClick={() => void signOutAndLeave(() => qc.clear())}>
            Sign out
          </button>
        ) : null}
      </div>
    </aside>
  )
}
