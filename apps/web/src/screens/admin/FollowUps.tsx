import { useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, CenterLoader, Empty, Input, Notice, PageHead, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { TaskRow, useStaff, type Task } from './ClientOverview'

type View = 'open' | 'mine' | 'done'
const VIEWS: Array<{ key: View; label: string }> = [
  { key: 'open', label: 'Open' },
  { key: 'mine', label: 'Mine' },
  { key: 'done', label: 'Done' }
]

interface TaskWithClient extends Task {
  orgId: string | null
  orgName: string | null
}

interface ClientOption {
  id: string
  name: string
}

/**
 * /admin/follow-ups: every follow-up across all clients, for the people who
 * look after them. A follow-up can belong to one client or to none (an
 * internal to-do). Only Card Front Office staff ever see this list.
 */
export function AdminFollowUps() {
  const qc = useQueryClient()
  const staff = useStaff()
  const [view, setView] = useState<View>('open')
  const list = useQuery({ queryKey: ['admin', 'tasks', view], queryFn: () => api.get<{ today: string; tasks: TaskWithClient[] }>(`/api/admin/tasks?view=${view}`) })
  const clients = useQuery({ queryKey: ['admin', 'workspaces', ''], queryFn: () => api.get<ClientOption[]>('/api/admin/workspaces?q=') })
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] })

  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [orgId, setOrgId] = useState('')
  const [assignee, setAssignee] = useState('me')
  const add = useMutation({
    mutationFn: () =>
      api.post('/api/admin/tasks', {
        orgId: orgId || null,
        title,
        dueDate: due || null,
        // 'me' leaves it out, so the server gives it to whoever wrote it.
        ...(assignee === 'me' ? {} : { assigneeId: assignee === 'none' ? null : assignee })
      }),
    onSuccess: () => {
      setTitle('')
      setDue('')
      void refresh()
    }
  })
  const toggle = useMutation({ mutationFn: (t: Task) => api.patch(`/api/admin/tasks/${t.id}`, { done: !t.doneAt }), onSuccess: refresh })

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    add.mutate()
  }

  return (
    <div className="page">
      <PageHead title="Follow-ups" sub="Calls to make, things promised, renewals to chase. Due dates use the console’s time zone." />
      <div className="stack">
        <Card title="Add a follow-up">
          <form className="row wrap" onSubmit={submit}>
            <Input aria-label="New follow-up" placeholder="What needs doing" value={title} onChange={(e) => setTitle(e.target.value)} className="grow" style={{ minWidth: 220 }} />
            <Select aria-label="Client" value={orgId} onChange={(e) => setOrgId(e.target.value)} style={{ width: 200 }}>
              <option value="">No client (internal)</option>
              {(clients.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select aria-label="Assign to" value={assignee} onChange={(e) => setAssignee(e.target.value)} style={{ width: 180 }}>
              <option value="me">Me</option>
              <option value="none">Unassigned</option>
              {(staff.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Input aria-label="Due date" type="date" value={due} onChange={(e) => setDue(e.target.value)} style={{ width: 160 }} />
            <Button type="submit" variant="primary" disabled={!title.trim()} loading={add.isPending}>
              Add follow-up
            </Button>
          </form>
          {add.isError ? <Notice tone="error">{errorMessage(add.error)}</Notice> : null}
        </Card>

        <div>
          <div className="tabs" role="tablist" aria-label="Which follow-ups">
            {VIEWS.map((v) => (
              <button key={v.key} type="button" role="tab" className="tab" aria-selected={view === v.key} onClick={() => setView(v.key)}>
                {v.label}
              </button>
            ))}
          </div>
          <Card flush>
            {list.isLoading ? (
              <CenterLoader />
            ) : !list.data?.tasks.length ? (
              <Empty title={view === 'done' ? 'Nothing done yet' : 'Nothing to follow up'} />
            ) : (
              <div data-testid="follow-ups">
                {list.data.tasks.map((t) => (
                  <TaskRow
                    key={t.id}
                    t={t}
                    onToggle={() => toggle.mutate(t)}
                    client={
                      t.orgId ? (
                        <Link to="/admin/workspaces/$orgId" params={{ orgId: t.orgId }}>
                          {t.orgName}
                        </Link>
                      ) : (
                        <span>Internal</span>
                      )
                    }
                  />
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
