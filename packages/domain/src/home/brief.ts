import { isBusinessDate, wallClockOf, businessDateOf } from '../time'

/**
 * THE MORNING BRIEF: when it shows. Ported from RM's morningBrief.
 *
 * Due from 8:00 AM on the WORKSPACE's clock until the person closes it that
 * day. Not "on sign-in": a web session lasts the night, so somebody who used
 * the app yesterday evening opens it this morning already signed in. The
 * device's own clock is never used, so a phone set to the wrong time cannot
 * bring it up early.
 */

/** The brief is due from this hour of the business day (24-hour clock). */
export const HOME_BRIEF_FROM_HOUR = 8

/** The workspace's business day and hour at an instant. */
export function homeBusinessClock(nowMs: number, zone: string): { day: string; hour: number } | null {
  const wc = wallClockOf(nowMs, zone)
  const day = businessDateOf(nowMs, zone)
  if (!wc || !day) return null
  return { day, hour: wc.hour }
}

export function homeBriefIsDue(clock: { day: string; hour: number } | null, dismissedDay: string | null): boolean {
  if (!clock || !isBusinessDate(clock.day)) return false
  if (!(clock.hour >= HOME_BRIEF_FROM_HOUR)) return false
  return dismissedDay !== clock.day
}

/**
 * The day to remember as closed, or null to refuse the request.
 *
 * THE DAY THE BRIEF WAS FOR, not the day the click arrived: a brief closed at
 * 11:59 PM whose request lands after midnight must not hide tomorrow's. A day
 * in the future is refused, and an older day never moves the record back.
 */
export function homeBriefNextDismissedDay(stored: string | null, requested: string, today: string): string | null {
  if (!isBusinessDate(requested) || !isBusinessDate(today)) return null
  if (requested > today) return null
  // A stored day after today came from a wrong clock; it gives way.
  if (stored && isBusinessDate(stored) && stored >= requested && stored <= today) return stored
  return requested
}

/** "Good morning" before 12:00, "Good afternoon" before 18:00, then "Good evening". */
export function homeGreeting(hour: number): string {
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}
