import { useEffect, useMemo, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { addDays, businessDateOf, businessToday, historyEntityWords } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Empty, Input, Notice, Select } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatDay, formatTime } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { SubLink } from '../kit'
import { historyKey, historyQuery, type HistoryEntry, type HistoryFilters, type HistoryPage } from './api'

/** Lines per page; "Show older" asks for the next page from the last line's id. */
const PAGE = 100

interface Filters {
  q: string
  who: string
  area: string
  from: string
  to: string
}

const NONE: Filters = { q: '', who: '', area: '', from: '', to: '' }

function useHistoryPages(params: Record<string, string>) {
  const ws = useWorkspace()
  return useInfiniteQuery({
    queryKey: historyKey(ws.org.slug, 'timeline', JSON.stringify(params)),
    initialPageParam: '',
    queryFn: ({ pageParam }) => api.get<HistoryPage>(orgApi(ws.org.slug, `/history${historyQuery({ ...params, limit: String(PAGE), before: pageParam })}`)),
    getNextPageParam: (last) => (last.more && last.next ? last.next : undefined)
  })
}

/**
 * WHO DID WHAT: every change in the workspace, newest first, grouped by day on
 * the workspace's clock. Search, a person, an area and a date range narrow it.
 * Ported from RM's Admin → History.
 */
export function Timeline() {
  const ws = useWorkspace()
  const [f, setF] = useState<Filters>(NONE)
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q.trim() ? x : { ...x, q: q.trim() })), 300)
    return () => clearTimeout(t)
  }, [q])
  const filters = useQuery({ queryKey: historyKey(ws.org.slug, 'filters'), queryFn: () => api.get<HistoryFilters>(orgApi(ws.org.slug, '/history/filters')), staleTime: 60_000 })
  const params = useMemo(() => ({ q: f.q, who: f.who, area: f.area, from: f.from, to: f.to }), [f])
  const pages = useHistoryPages(params)
  const today = businessToday(ws.org.timeZone)
  const any = f.q || f.who || f.area || f.from || f.to
  const set = (patch: Partial<Filters>): void => setF((x) => ({ ...x, ...patch }))

  return (
    <div className="stack">
      <div className="history-filters" role="search">
        <Input aria-label="Search" placeholder="Search words, names, records…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select aria-label="Person" value={f.who} onChange={(e) => set({ who: e.target.value })}>
          <option value="">Everyone</option>
          {(filters.data?.people ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.member ? '' : ' (no longer here)'}
            </option>
          ))}
        </Select>
        <Select aria-label="Area" value={f.area} onChange={(e) => set({ area: e.target.value })}>
          <option value="">Every area</option>
          {(filters.data?.areas ?? []).map((a) => (
            <option key={a.key} value={a.key}>
              {a.label}
            </option>
          ))}
        </Select>
        <label className="history-date">
          <span>From</span>
          <Input aria-label="From" type="date" value={f.from} max={today} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="history-date">
          <span>To</span>
          <Input aria-label="To" type="date" value={f.to} max={today} onChange={(e) => set({ to: e.target.value })} />
        </label>
        <div className="history-quick">
          <button type="button" className="link-button" onClick={() => set({ from: today, to: today })}>
            Today
          </button>
          <button type="button" className="link-button" onClick={() => set({ from: addDays(today, -6), to: today })}>
            Last 7 days
          </button>
          {any ? (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setQ('')
                setF(NONE)
              }}
            >
              Clear
            </button>
          ) : null}
        </div>
      </div>
      <EntryList pages={pages} emptyTitle={any ? 'Nothing matches' : 'Nothing has happened here yet'} today={today} />
    </div>
  )
}

/** ONE RECORD's own history: every line written about it, newest first. */
export function RecordHistory({ entity, entityId }: { entity: string; entityId: string }) {
  const ws = useWorkspace()
  const pages = useHistoryPages({ entity, entityId })
  const first = pages.data?.pages[0]?.entries.find((e) => e.record)
  return (
    <div className="stack">
      <div className="row wrap between">
        <h2 className="history-record-title">
          History of this {historyEntityWords(entity)}
          {first?.record ? <span className="muted"> · {first.record}</span> : null}
        </h2>
        <SubLink to="" className="link-button">
          ← All history
        </SubLink>
      </div>
      <EntryList pages={pages} emptyTitle="Nothing recorded for this record" today={businessToday(ws.org.timeZone)} hideRecordLinks />
    </div>
  )
}

function EntryList({ pages, emptyTitle, today, hideRecordLinks }: { pages: ReturnType<typeof useHistoryPages>; emptyTitle: string; today: string; hideRecordLinks?: boolean }) {
  const ws = useWorkspace()
  const all = pages.data?.pages.flatMap((p) => p.entries) ?? []
  const groups: Array<{ day: string; entries: HistoryEntry[] }> = []
  for (const e of all) {
    const day = businessDateOf(e.at, ws.org.timeZone)
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.entries.push(e)
    else groups.push({ day, entries: [e] })
  }
  const dayLabel = (d: string): string => (d === today ? 'Today' : d === addDays(today, -1) ? 'Yesterday' : formatDay(d))
  return (
    <>
      <Card flush>
        {pages.isLoading ? (
          <CenterLoader />
        ) : pages.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(pages.error)}</Notice>
          </div>
        ) : !all.length ? (
          <Empty title={emptyTitle} />
        ) : (
          groups.map((g) => (
            <div key={g.day} className="history-day">
              <div className="attention-group">{dayLabel(g.day)}</div>
              <ul className="history-list">
                {g.entries.map((e) => (
                  <EntryLine key={e.id} e={e} zone={ws.org.timeZone} recordLink={!hideRecordLinks} />
                ))}
              </ul>
            </div>
          ))
        )}
      </Card>
      {pages.hasNextPage ? (
        <div>
          <Button onClick={() => void pages.fetchNextPage()} loading={pages.isFetchingNextPage}>
            Show older
          </Button>
        </div>
      ) : null}
    </>
  )
}

function EntryLine({ e, zone, recordLink }: { e: HistoryEntry; zone: string; recordLink: boolean }) {
  const [open, setOpen] = useState(false)
  const record = e.record ?? (e.entityId ? `this ${e.entityWords}` : null)
  return (
    <li className="history-line" data-testid="history-line" data-action={e.action}>
      <span className="history-time">{formatTime(e.at, zone)}</span>
      <div className="grow">
        <div className="history-what">
          <strong>{e.words}</strong>
          {record ? (
            recordLink && e.entityId ? (
              <>
                {' · '}
                <SubLink to={`record/${encodeURIComponent(e.entity)}/${encodeURIComponent(e.entityId)}`} className="history-record" title={`Everything that happened to this ${e.entityWords}`}>
                  {record}
                </SubLink>
              </>
            ) : (
              <span className="muted"> · {record}</span>
            )
          ) : null}
        </div>
        <div className="history-who">
          <span>{e.by?.name ?? 'Card Front Office'}</span>
          <Badge>{e.areaLabel}</Badge>
          {e.impersonator ? <Badge tone="support">During a support visit by {e.impersonator.name}</Badge> : null}
          {e.changes.length ? (
            <button type="button" className="link-button small" onClick={() => setOpen(!open)} aria-expanded={open}>
              {open ? 'Hide details' : `What changed (${e.changes.length})`}
            </button>
          ) : null}
        </div>
        {open ? (
          <dl className="history-changes">
            {e.changes.map((c) => (
              <div key={c.field}>
                <dt>{c.label}</dt>
                <dd>
                  {c.from !== null && c.to !== null ? (
                    <>
                      <span className="history-from">{c.from}</span> → {c.to}
                    </>
                  ) : c.to !== null ? (
                    c.to
                  ) : (
                    <span className="history-from">{c.from}</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </li>
  )
}
