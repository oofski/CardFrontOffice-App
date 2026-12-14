import { useState } from 'react'
import { Notice } from '@cfo/ui'
import { errorMessage } from '../../../lib/api'
import { homeApi, useHomeWrite, useRecurring, useTodos } from '../api'
import { useHomeView } from '../view'
import { AddTodo, JobDueLine, JobTickedLine, TodoLine } from '../parts'
import { TileFrame, TileStatus } from './Frame'

/** How many ticked to-dos stay on the tile; the rest are on Lists. */
const SHOW_DONE = 3

/**
 * YOUR LIST: the repeating jobs asking for something today, then your to-dos.
 * Ported from RM's owner board "To do" card and the staff board's list. A job
 * ticked here can be undone until the page is left (only the last tick can be).
 */
export function YourListTile() {
  const todos = useTodos('me')
  const jobs = useRecurring('me')
  const view = useHomeView()
  const [ticked, setTicked] = useState<Array<{ id: string; title: string; occurrence: string }>>([])
  const tick = useHomeWrite(homeApi.tickJob)
  const undo = useHomeWrite(homeApi.undoJob)
  const add = useHomeWrite(homeApi.addTodo)
  const toggle = useHomeWrite(homeApi.patchTodo)

  const due = jobs.data?.due ?? []
  const open = (todos.data?.todos ?? []).filter((t) => !t.done)
  const done = (todos.data?.todos ?? []).filter((t) => t.done).slice(0, SHOW_DONE)
  const error = tick.error ?? undo.error ?? add.error ?? toggle.error

  return (
    <TileFrame
      title="Your list"
      count={due.length + open.length || null}
      testId="tile-your-list"
      action={
        <button type="button" className="link-button" onClick={() => view.set('lists')}>
          All lists
        </button>
      }
    >
      <TileStatus loading={todos.isLoading || jobs.isLoading} error={todos.error ?? jobs.error} />
      {error ? <Notice tone="error">{errorMessage(error)}</Notice> : null}
      {todos.data && jobs.data ? (
        <>
          <ul className="home-list">
            {due.map((d) => (
              <JobDueLine
                key={d.id}
                due={d}
                busy={tick.isPending}
                onTick={() => tick.mutate({ id: d.id, occurrence: d.dueOn }, { onSuccess: () => setTicked((x) => [{ id: d.id, title: d.title, occurrence: d.dueOn }, ...x.filter((y) => y.id !== d.id)]) })}
              />
            ))}
            {ticked.map((t) => (
              <JobTickedLine
                key={`t-${t.id}`}
                title={t.title}
                occurrence={t.occurrence}
                busy={undo.isPending && undo.variables?.id === t.id}
                onUndo={() => undo.mutate({ id: t.id, occurrence: t.occurrence }, { onSuccess: () => setTicked((x) => x.filter((y) => y.id !== t.id)) })}
              />
            ))}
            {open.map((t) => (
              <TodoLine key={t.id} t={t} busy={toggle.isPending && toggle.variables?.id === t.id} onToggle={() => toggle.mutate({ id: t.id, done: true })} />
            ))}
            {done.map((t) => (
              <TodoLine key={t.id} t={t} busy={toggle.isPending && toggle.variables?.id === t.id} onToggle={() => toggle.mutate({ id: t.id, done: false })} />
            ))}
          </ul>
          {!due.length && !open.length && !ticked.length ? <p className="home-empty">Nothing on your list. Add a to-do below, or set up a repeating job under All lists.</p> : null}
          <AddTodo busy={add.isPending} onAdd={(body) => add.mutate({ body })} />
        </>
      ) : null}
    </TileFrame>
  )
}
