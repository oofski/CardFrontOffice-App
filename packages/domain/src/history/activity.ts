/**
 * TIME ON THE APP, ESTIMATED FROM ACTIVITY. Ported from RM's appActivity.
 *
 * What counts as activity: a click, a key, a tap or a wheel turn in the app
 * while its window is showing, reported at most once a minute (the web app's
 * modules/history/activity.ts). NOT the app's own background reads.
 *
 * How a day is read:
 *   - Each device keeps the person's day as SPANS: a ping within
 *     HISTORY_SPAN_JOIN_MS of the last one stretches the span, a later one
 *     opens a new span. Every device's spans are put together first.
 *   - A gap of HISTORY_IDLE_AFTER_MINUTES or less is just work.
 *   - A gap of MORE than that is IDLE: shown, and still counted as time on the
 *     app, because they came back.
 *   - A gap of MORE than HISTORY_AWAY_AFTER_MINUTES ends the stretch at the
 *     last activity before it; what follows is a new stretch.
 *
 * It is an estimate, never pay: nothing here touches a time clock or payroll.
 * Every time is a UTC instant; the day a ping belongs to is its business date
 * in the workspace's zone.
 */

/** The fewest milliseconds between two reports from one window. */
export const HISTORY_ACTIVITY_PING_MS = 60_000
/** Two pings closer than this are one span. */
export const HISTORY_SPAN_JOIN_MS = 5 * 60_000
/** A pause of MORE than this is idle. */
export const HISTORY_IDLE_AFTER_MINUTES = 5
/** A pause of MORE than this ends the stretch at the last activity. */
export const HISTORY_AWAY_AFTER_MINUTES = 90
/** The most spans one device keeps for one person's day; past it the last span stretches. */
export const HISTORY_MAX_SPANS = 400

/** One span of activity: [first instant, last instant]. */
export type HistorySpan = [string, string]

const MIN_MS = 60_000
const ms = (iso: string): number => Date.parse(iso)

export function historyIsIdlePause(gapMs: number): boolean {
  return gapMs > HISTORY_IDLE_AFTER_MINUTES * MIN_MS
}

export function historyIsAwayPause(gapMs: number): boolean {
  return gapMs > HISTORY_AWAY_AFTER_MINUTES * MIN_MS
}

/** Stored spans read defensively: anything that is not a pair of ordered instants is dropped. */
export function historyParseSpans(json: unknown): HistorySpan[] {
  let raw: unknown = json
  if (typeof json === 'string') {
    try {
      raw = JSON.parse(json)
    } catch {
      return []
    }
  }
  if (!Array.isArray(raw)) return []
  const out: HistorySpan[] = []
  for (const s of raw) {
    if (!Array.isArray(s) || s.length !== 2) continue
    const [a, b] = s as unknown[]
    if (typeof a !== 'string' || typeof b !== 'string') continue
    if (!Number.isFinite(ms(a)) || !Number.isFinite(ms(b)) || ms(b) < ms(a)) continue
    out.push([a, b])
  }
  return out.sort((x, y) => ms(x[0]) - ms(y[0]))
}

/**
 * One device's spans with a ping added. Within HISTORY_SPAN_JOIN_MS of the last
 * span's end it stretches that span; later, it opens a new one. A ping earlier
 * than the last span's end changes nothing.
 */
export function historyAddPing(spans: readonly HistorySpan[], atIso: string): HistorySpan[] {
  const at = ms(atIso)
  if (!Number.isFinite(at)) return spans.map((s) => [s[0], s[1]] as HistorySpan)
  const out = spans.map((s) => [s[0], s[1]] as HistorySpan)
  const last = out[out.length - 1]
  if (!last) return [[atIso, atIso]]
  const end = ms(last[1])
  if (at <= end) return out
  if (at - end <= HISTORY_SPAN_JOIN_MS || out.length >= HISTORY_MAX_SPANS) {
    last[1] = atIso
    return out
  }
  out.push([atIso, atIso])
  return out
}

/** Every device's spans for one person, as one list: overlapping or touching spans become one. */
export function historyUnionSpans(lists: ReadonlyArray<readonly HistorySpan[]>): HistorySpan[] {
  const all = lists
    .flat()
    .map((s) => [s[0], s[1]] as HistorySpan)
    .sort((x, y) => ms(x[0]) - ms(y[0]))
  const out: HistorySpan[] = []
  for (const [a, b] of all) {
    const last = out[out.length - 1]
    if (last && ms(a) <= ms(last[1])) {
      if (ms(b) > ms(last[1])) last[1] = b
    } else out.push([a, b])
  }
  return out
}

export interface HistoryIdleGap {
  from: string
  to: string
  minutes: number
}

export interface HistoryStretch {
  from: string
  to: string
  minutes: number
  idle: HistoryIdleGap[]
}

export type HistoryPresence = 'active' | 'idle' | 'away'

export interface HistoryDayReading {
  stretches: HistoryStretch[]
  firstAt: string | null
  lastAt: string | null
  /** The stretches added up: time on the app. */
  onAppMinutes: number
  /** Of that, the idle gaps. */
  idleMinutes: number
  /** Today only: active within the idle limit, idle up to the away limit, away beyond. */
  now: HistoryPresence | null
  minutesSinceLast: number | null
}

const minutesBetween = (a: string, b: string): number => Math.max(0, Math.round((ms(b) - ms(a)) / MIN_MS))

/**
 * One person's day from their spans (every device's, unioned). `nowIso` is
 * passed for TODAY, so the reading can say whether they are active, idle or
 * away. A stretch still open ends at the last activity so far: idle time after
 * it only counts once they come back.
 */
export function historyReadDay(lists: ReadonlyArray<readonly HistorySpan[]>, nowIso: string | null = null): HistoryDayReading {
  const spans = historyUnionSpans(lists)
  const stretches: HistoryStretch[] = []
  let cur: HistoryStretch | null = null
  for (const span of spans) {
    if (!cur) {
      cur = { from: span[0], to: span[1], minutes: 0, idle: [] }
      continue
    }
    const gapMs = ms(span[0]) - ms(cur.to)
    if (historyIsAwayPause(gapMs)) {
      stretches.push(cur)
      cur = { from: span[0], to: span[1], minutes: 0, idle: [] }
      continue
    }
    if (historyIsIdlePause(gapMs)) cur.idle.push({ from: cur.to, to: span[0], minutes: minutesBetween(cur.to, span[0]) })
    cur.to = span[1]
  }
  if (cur) stretches.push(cur)
  for (const s of stretches) s.minutes = minutesBetween(s.from, s.to)

  const firstAt = spans[0]?.[0] ?? null
  const lastAt = spans[spans.length - 1]?.[1] ?? null
  const onAppMinutes = stretches.reduce((n, s) => n + s.minutes, 0)
  const idleMinutes = stretches.reduce((n, s) => n + s.idle.reduce((m, g) => m + g.minutes, 0), 0)

  let now: HistoryPresence | null = null
  let minutesSinceLast: number | null = null
  if (nowIso && lastAt) {
    minutesSinceLast = minutesBetween(lastAt, nowIso)
    const sinceMs = ms(nowIso) - ms(lastAt)
    now = !historyIsIdlePause(sinceMs) ? 'active' : !historyIsAwayPause(sinceMs) ? 'idle' : 'away'
  }
  return { stretches, firstAt, lastAt, onAppMinutes, idleMinutes, now, minutesSinceLast }
}

/** Time active: time on the app less the idle gaps. Never below zero. */
export function historyActiveMinutes(r: Pick<HistoryDayReading, 'onAppMinutes' | 'idleMinutes'>): number {
  return Math.max(0, (Number(r.onAppMinutes) || 0) - (Number(r.idleMinutes) || 0))
}

/** "5h 40m", "45m", "0m". */
export function historyMinutesText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  const h = Math.floor(m / 60)
  const r = m % 60
  if (h === 0) return `${r}m`
  return r === 0 ? `${h}h` : `${h}h ${r}m`
}

/** People with activity by first activity (who came in first), then the rest by name. */
export function historySortPeople<T extends { name: string; firstAt: string | null }>(people: readonly T[]): T[] {
  return [...people].sort((a, b) => {
    if (a.firstAt && b.firstAt) return ms(a.firstAt) - ms(b.firstAt) || a.name.localeCompare(b.name)
    if (a.firstAt) return -1
    if (b.firstAt) return 1
    return a.name.localeCompare(b.name)
  })
}
