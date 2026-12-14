import { useState } from 'react'
import { Badge, Button, Notice } from '@cfo/ui'
import type { HomeReminder } from '@cfo/domain'
import { errorMessage } from '../../../lib/api'
import { formatDay, formatInstant } from '../../../lib/format'
import { useWorkspace } from '../../../lib/session'
import { homeApi, useHomeWrite, useReminders } from '../api'
import { TileFrame, TileStatus } from './Frame'

/**
 * THE INBOX: reminders anybody in the workspace sent. Ported from RM's owner
 * board Inbox. Open first, urgent above, oldest first (a reminder that has sat
 * for a week is the one most likely to be forgotten). Ticked ones stay for two
 * weeks under "Done", where they can be put back.
 */
export function RemindersTile() {
  const ws = useWorkspace()
  const list = useReminders()
  const [showDone, setShowDone] = useState(false)
  const set = useHomeWrite(homeApi.setReminder)
  const remove = useHomeWrite(homeApi.deleteReminder)
  const all = list.data?.reminders ?? []
  const open = all.filter((r) => r.status === 'open')
  const done = all.filter((r) => r.status === 'done')

  return (
    <TileFrame
      title="Reminders"
      count={open.length || null}
      testId="tile-reminders"
      action={list.data?.urgent ? <Badge tone="danger">{list.data.urgent} urgent</Badge> : null}
    >
      <TileStatus loading={list.isLoading} error={list.error} />
      {set.isError ? <Notice tone="error">{errorMessage(set.error)}</Notice> : null}
      {list.data ? (
        <>
          {!open.length ? <p className="home-empty">Nothing waiting. Anyone here can send you one from their Home.</p> : null}
          <ul className="home-list">
            {open.map((r) => (
              <ReminderLine key={r.id} r={r} zone={ws.org.timeZone} onTick={() => set.mutate({ id: r.id, status: 'done' })} busy={set.isPending && set.variables?.id === r.id} />
            ))}
          </ul>
          {done.length ? (
            <div className="home-pad">
              <button type="button" className="link-button" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}>
                {showDone ? 'Hide done' : `Done (${done.length})`}
              </button>
            </div>
          ) : null}
          {showDone ? (
            <ul className="home-list done">
              {done.map((r) => (
                <li key={r.id} className="home-line" data-testid="reminder-done">
                  <span className="home-tick on" aria-hidden>
                    ✓
                  </span>
                  <div className="grow">
                    <div className="home-line-text">{r.body}</div>
                    <div className="home-meta">
                      {r.fromName ?? 'Someone'} · done {formatInstant(r.doneAt, ws.org.timeZone, { withYear: false })}
                      {r.doneByName ? ` by ${r.doneByName}` : ''}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => set.mutate({ id: r.id, status: 'open' })}>
                    Put back
                  </Button>
                  <Button size="sm" variant="ghost" aria-label="Delete reminder" onClick={() => remove.mutate(r.id)}>
                    Delete
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </TileFrame>
  )
}

function ReminderLine({ r, zone, onTick, busy }: { r: HomeReminder; zone: string; onTick: () => void; busy: boolean }) {
  return (
    <li className={`home-line${r.urgent ? ' urgent' : ''}`} data-testid="reminder-open">
      <button type="button" className="home-tick" onClick={onTick} disabled={busy} aria-label={`Tick off: ${r.body}`} title="Done" />
      <div className="grow">
        <div className="home-line-text">{r.body}</div>
        <div className="home-meta">
          {r.urgent ? <Badge tone="danger">Urgent</Badge> : null} {r.fromName ?? 'Someone no longer here'} · {formatInstant(r.createdAt, zone, { withYear: false })}
          {r.dueDate ? ` · for ${formatDay(r.dueDate)}` : ''}
        </div>
      </div>
    </li>
  )
}
