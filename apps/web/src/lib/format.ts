/** Dates and times. Instants are shown in the WORKSPACE's time zone inside a workspace, never the viewer's machine. */
export function formatInstant(iso: string | null | undefined, timeZone?: string, opts: { withYear?: boolean } = {}): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    ...(opts.withYear === false ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit'
  }).format(d)
}

export function formatTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso))
}

export function formatDate(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso))
}

export function relativeDays(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  return `${days} days ago`
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return 'America/Chicago'
  }
}

/**
 * A calendar day ("2026-12-14"), not an instant: read at UTC noon and shown in
 * UTC, so it is the same day for everyone, whatever their own time zone.
 */
export function formatDay(day: string | null | undefined): string {
  if (!day) return '—'
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${day}T12:00:00Z`))
}
