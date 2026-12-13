import { useEffect } from 'react'
import { Navigate, Outlet } from '@tanstack/react-router'
import { CenterLoader } from '@cfo/ui'
import { useMe } from '../lib/session'
import { applyTheme } from '../lib/theme'
import { SupportBanner } from './SupportBanner'

/** Every page: the support banner if a visit is open, then the page. */
export function Root() {
  const me = useMe()
  const support = me.data?.support ?? null
  const theme = me.data?.user?.theme
  const signedIn = !!me.data?.user
  // Paint in the person's own scheme once we know who they are. (A support
  // visit shows the customer's choice, which is what the customer sees.)
  useEffect(() => {
    if (signedIn) applyTheme(theme)
  }, [signedIn, theme])
  return (
    <div className={`app-root ${support ? 'in-support' : ''}`}>
      {support ? <SupportBanner support={support} /> : null}
      <Outlet />
    </div>
  )
}

/** "/": sends a person to the right place. */
export function HomeRedirect() {
  const me = useMe()
  if (me.isLoading) return <CenterLoader />
  const d = me.data
  if (!d?.user) return <Navigate to="/sign-in" />
  if (d.support?.orgSlug) return <Navigate to="/$orgSlug" params={{ orgSlug: d.support.orgSlug }} />
  if (d.lastWorkspaceSlug) return <Navigate to="/$orgSlug" params={{ orgSlug: d.lastWorkspaceSlug }} />
  if (d.user.isPlatformAdmin) return <Navigate to="/admin" />
  return <Navigate to="/welcome" />
}

export function NotFound({ what = 'page' }: { what?: string }) {
  return (
    <div className="page">
      <div className="empty">
        <h3>We couldn't find that {what}</h3>
        <p>It may have moved, or you may not have access to it.</p>
        <a className="btn" href="/">
          Go home
        </a>
      </div>
    </div>
  )
}
