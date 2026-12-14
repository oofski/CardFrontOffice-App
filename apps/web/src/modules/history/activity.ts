import { useEffect } from 'react'
import { HISTORY_ACTIVITY_PING_MS } from '@cfo/domain'
import { api, orgApi } from '../../lib/api'
import { useWorkspace } from '../../lib/session'

/**
 * TIME ON THE APP: report real activity, at most once a minute. Ported from
 * RM's lib/activity.
 *
 * Activity is a click, a key, a tap or a wheel turn while the page is showing.
 * The app's own background requests never count, and nothing is sent while the
 * tab is hidden. One device id per browser (kept in localStorage) so a phone
 * and a desk count as two devices of the same person, not two people.
 *
 * Mounted once in the workspace shell. Sends nothing when the plan lacks the
 * feature, and nothing during a support visit (the API would record nothing
 * anyway: a visit is not the person at work).
 */
const DEVICE_KEY = 'cfo.activityDevice'
const EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

function deviceId(): string {
  try {
    const known = window.localStorage.getItem(DEVICE_KEY)
    if (known && /^[A-Za-z0-9_-]{8,64}$/.test(known)) return known
    const fresh = (crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9]/g, '').slice(0, 32)
    window.localStorage.setItem(DEVICE_KEY, fresh)
    return fresh
  } catch {
    return 'browser-unknown'
  }
}

export function ActivityPinger() {
  const ws = useWorkspace()
  const slug = ws.org.slug
  const on = ws.entitlements.features['history.whoDidWhat'] === true && !ws.supportAccess
  useEffect(() => {
    if (!on) return
    const device = deviceId()
    let last = 0
    const onActivity = (): void => {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - last < HISTORY_ACTIVITY_PING_MS) return
      last = now
      void api.post(orgApi(slug, '/history/activity/ping'), { device }).catch(() => undefined)
    }
    for (const e of EVENTS) window.addEventListener(e, onActivity, { passive: true, capture: true })
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, onActivity, { capture: true })
    }
  }, [on, slug])
  return null
}
