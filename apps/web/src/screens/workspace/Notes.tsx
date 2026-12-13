import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, CenterLoader, Empty, Modal, Notice, PageHead, Textarea } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { moduleState, usePermission, useWorkspace } from '../../lib/session'
import type { Note } from '../../lib/types'
import { NoAccess, UpgradePanel } from './Gates'

/** Notes: the example module. List, add, edit, delete; numbered N-1001, N-1002 ... per workspace. */
export function Notes() {
  const ws = useWorkspace()
  const canWrite = usePermission('notes.write')
  const qc = useQueryClient()
  const state = moduleState(ws, 'notes')
  const key = ['ws', ws.org.slug, 'notes']
  const list = useQuery({ queryKey: key, queryFn: () => api.get<Note[]>(orgApi(ws.org.slug, '/notes')), enabled: state === 'open' })
  const [body, setBody] = useState('')
  const [editing, setEditing] = useState<Note | null>(null)
  const [editBody, setEditBody] = useState('')
  const [deleting, setDeleting] = useState<Note | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: key })
  const add = useMutation({ mutationFn: (b: string) => api.post<Note>(orgApi(ws.org.slug, '/notes'), { body: b }), onSuccess: () => { setBody(''); void refresh() } })
  const save = useMutation({ mutationFn: (n: { id: string; body: string }) => api.patch(orgApi(ws.org.slug, `/notes/${n.id}`), { body: n.body }), onSuccess: () => { setEditing(null); void refresh() } })
  const remove = useMutation({ mutationFn: (id: string) => api.del(orgApi(ws.org.slug, `/notes/${id}`)), onSuccess: () => { setDeleting(null); void refresh() } })

  if (state === 'locked') return <UpgradePanel module="notes" />
  if (state === 'no_access') return <NoAccess what="Notes" />

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (body.trim()) add.mutate(body.trim())
  }

  return (
    <div className="page">
      <PageHead title="Notes" sub="Shared with everyone in the workspace." />
      <div className="stack">
        {canWrite ? (
          <Card>
            <form className="stack tight" onSubmit={submit}>
              {add.isError ? <Notice tone="error">{errorMessage(add.error)}</Notice> : null}
              <label htmlFor="new-note" className="sr-only">
                New note
              </label>
              <Textarea id="new-note" placeholder="Write a note…" value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} rows={3} />
              <div className="row between">
                <span className="muted small">{body.length ? `${body.length} / 5000` : ''}</span>
                <Button variant="primary" type="submit" loading={add.isPending} disabled={!body.trim()}>
                  Add note
                </Button>
              </div>
            </form>
          </Card>
        ) : null}
        <Card flush>
          {list.isLoading ? (
            <CenterLoader />
          ) : list.isError ? (
            <div className="card-body">
              <Notice tone="error">{errorMessage(list.error)}</Notice>
            </div>
          ) : !list.data?.length ? (
            <Empty title="No notes yet">{canWrite ? 'Write the first one above.' : null}</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 90 }}>No.</th>
                  <th>Note</th>
                  <th style={{ width: 170 }}>Written</th>
                  {canWrite ? <th style={{ width: 130 }} /> : null}
                </tr>
              </thead>
              <tbody>
                {list.data.map((n) => (
                  <tr key={n.id} data-testid="note-row">
                    <td className="mono">{n.label}</td>
                    <td className="note-body">{n.body}</td>
                    <td className="muted nowrap">{formatInstant(n.createdAt, ws.org.timeZone)}</td>
                    {canWrite ? (
                      <td className="nowrap" style={{ textAlign: 'right' }}>
                        <Button size="sm" variant="ghost" onClick={() => { setEditing(n); setEditBody(n.body) }}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDeleting(n)}>
                          Delete
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      {editing ? (
        <Modal
          title={`Edit ${editing.label}`}
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button variant="primary" loading={save.isPending} disabled={!editBody.trim()} onClick={() => save.mutate({ id: editing.id, body: editBody.trim() })}>
                Save
              </Button>
            </>
          }
        >
          {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
          <Textarea value={editBody} onChange={(e) => setEditBody(e.target.value)} rows={6} maxLength={5000} />
        </Modal>
      ) : null}

      {deleting ? (
        <Modal
          title={`Delete ${deleting.label}?`}
          onClose={() => setDeleting(null)}
          footer={
            <>
              <Button onClick={() => setDeleting(null)}>Keep it</Button>
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(deleting.id)}>
                Delete note
              </Button>
            </>
          }
        >
          {remove.isError ? <Notice tone="error">{errorMessage(remove.error)}</Notice> : null}
          <p>This removes it for everyone. The audit log keeps a record of what it said.</p>
        </Modal>
      ) : null}
    </div>
  )
}
