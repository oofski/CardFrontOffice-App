import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Card, CenterLoader, Input, Notice, PageHead, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { useAdminOverview } from './AdminShell'

interface Flag {
  feature: string
  mode: string
  allowlist: string[]
  note: string | null
}

const MODE_HELP: Record<string, string> = {
  off: 'Nobody, whatever their plan.',
  internal: 'Only our internal workspaces.',
  allowlist: 'Only the workspaces listed.',
  everyone: 'Every workspace, whatever the plan says.'
}

/**
 * Release switches: turn a feature on for our own workspaces, then a few
 * customers, then everyone, independent of deploys. No switch = the plan decides.
 */
export function AdminFlags() {
  const overview = useAdminOverview()
  const qc = useQueryClient()
  const flags = useQuery({ queryKey: ['admin', 'flags'], queryFn: () => api.get<Flag[]>('/api/admin/release-flags') })
  const [editing, setEditing] = useState<string | null>(null)
  const [mode, setMode] = useState('internal')
  const [allowlist, setAllowlist] = useState('')
  const [note, setNote] = useState('')
  const save = useMutation({
    mutationFn: (feature: string) =>
      api.put(`/api/admin/release-flags/${feature}`, { mode, allowlist: allowlist.split(/[\s,]+/).filter(Boolean), note: note || null }),
    onSuccess: () => {
      setEditing(null)
      void qc.invalidateQueries({ queryKey: ['admin'] })
    }
  })
  const remove = useMutation({ mutationFn: (feature: string) => api.del(`/api/admin/release-flags/${feature}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin'] }) })

  if (flags.isLoading || overview.isLoading) return <CenterLoader />
  const byKey = new Map((flags.data ?? []).map((f) => [f.feature, f]))
  return (
    <div className="page wide">
      <PageHead title="Release switches" sub="Roll a feature out step by step. With no switch, the workspace's plan decides." />
      {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
      <Card flush>
        <table className="table">
          <thead>
            <tr>
              <th>Feature</th>
              <th>Switch</th>
              <th>Note</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(overview.data?.features ?? []).map((f) => {
              const flag = byKey.get(f.key)
              if (editing === f.key) {
                return (
                  <tr key={f.key}>
                    <td>
                      {f.label}
                      <div className="muted small mono">{f.key}</div>
                    </td>
                    <td colSpan={2}>
                      <div className="stack tight">
                        <Select aria-label="Mode" value={mode} onChange={(e) => setMode(e.target.value)}>
                          {(overview.data?.releaseModes ?? []).map((m) => (
                            <option key={m} value={m}>
                              {m}: {MODE_HELP[m]}
                            </option>
                          ))}
                        </Select>
                        {mode === 'allowlist' ? <Input aria-label="Workspace ids" placeholder="Workspace ids, separated by commas" value={allowlist} onChange={(e) => setAllowlist(e.target.value)} /> : null}
                        <Input aria-label="Note" placeholder="Note (why)" value={note} onChange={(e) => setNote(e.target.value)} />
                      </div>
                    </td>
                    <td className="nowrap" style={{ textAlign: 'right' }}>
                      <Button size="sm" onClick={() => setEditing(null)}>
                        Cancel
                      </Button>{' '}
                      <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate(f.key)}>
                        Save
                      </Button>
                    </td>
                  </tr>
                )
              }
              return (
                <tr key={f.key} className={flag ? '' : 'dim'}>
                  <td>
                    {f.label}
                    <div className="muted small mono">{f.key}</div>
                  </td>
                  <td>{flag ? <Badge tone={flag.mode === 'off' ? 'danger' : flag.mode === 'everyone' ? 'success' : 'warning'}>{flag.mode}{flag.mode === 'allowlist' ? ` (${flag.allowlist.length})` : ''}</Badge> : <span className="muted">plan decides</span>}</td>
                  <td className="muted">{flag?.note ?? ''}</td>
                  <td className="nowrap" style={{ textAlign: 'right' }}>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditing(f.key)
                        setMode(flag?.mode ?? 'internal')
                        setAllowlist((flag?.allowlist ?? []).join(', '))
                        setNote(flag?.note ?? '')
                      }}
                    >
                      {flag ? 'Change' : 'Add switch'}
                    </Button>
                    {flag ? (
                      <Button size="sm" variant="ghost" onClick={() => remove.mutate(f.key)}>
                        Remove
                      </Button>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
