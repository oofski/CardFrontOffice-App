import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CONTACT_COMBINE_FIELDS, contactCombineValue, type ContactCombinePicks, type ContactFold } from '@cfo/domain'
import { Button, Checkbox, CenterLoader, Modal, Notice } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { useWorkspace } from '../../lib/session'
import type { Contact } from './types'
import './contacts.css'

interface CombineInfo {
  keepId: string
  picks: ContactCombinePicks
  members: Array<{ id: string; name: string; active: boolean; updatedAt: string; references: Array<{ label: string; count: number }>; notes: string | null; fold: ContactFold }>
}

/**
 * COMBINE: two or more records that are one person become one. The record kept
 * holds on to its history and everything that pointed at the others moves to
 * it. For each detail the person picks whose value to keep; the rest can be
 * saved into the notes so nothing is lost.
 */
export function CombineModal({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: (keptId: string) => void }) {
  const ws = useWorkspace()
  const [keepId, setKeepId] = useState<string | null>(null)
  const [picks, setPicks] = useState<ContactCombinePicks | null>(null)
  const [leftovers, setLeftovers] = useState(true)
  const info = useQuery({
    queryKey: ['ws', ws.org.slug, 'contacts', 'combine', ids.join(','), keepId ?? ''],
    queryFn: () => api.get<CombineInfo>(orgApi(ws.org.slug, `/contacts-combine?ids=${ids.join(',')}${keepId ? `&keepId=${keepId}` : ''}`))
  })
  useEffect(() => {
    if (info.data) setPicks(info.data.picks)
  }, [info.data])
  const run = useMutation({
    mutationFn: () =>
      api.post<Contact>(orgApi(ws.org.slug, '/contacts-combine'), {
        memberIds: ids,
        keepId: info.data!.keepId,
        picks,
        leftoversToNotes: leftovers,
        stamps: Object.fromEntries(info.data!.members.map((m) => [m.id, m.updatedAt]))
      }),
    onSuccess: (c) => onDone(c.id)
  })

  const members = info.data?.members ?? []
  return (
    <Modal
      title={`Combine ${ids.length} contacts`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={run.isPending} disabled={!picks || !info.data} onClick={() => run.mutate()}>
            Combine into one
          </Button>
        </>
      }
    >
      {info.isLoading ? (
        <CenterLoader />
      ) : info.isError ? (
        <Notice tone="error">{errorMessage(info.error)}</Notice>
      ) : (
        <div className="stack ct-modal-scroll">
          {run.isError ? <Notice tone="error">{errorMessage(run.error)}</Notice> : null}
          <fieldset className="choice-group" style={{ gridTemplateColumns: '1fr' }}>
            <legend>Keep this record (its history stays, the others point to it)</legend>
            {members.map((m) => (
              <label key={m.id} className={`choice${info.data!.keepId === m.id ? ' is-on' : ''}`}>
                <input type="radio" name="keep" checked={info.data!.keepId === m.id} onChange={() => setKeepId(m.id)} />
                <span>
                  <strong>{m.name}</strong>
                  <span className="muted small">{m.references.length ? m.references.map((r) => `${r.count} ${r.label}`).join(' · ') : 'Not used on any record yet'}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {picks ? (
            <div className="table-scroll">
              <table className="ct-combine">
                <thead>
                  <tr>
                    <th>Detail</th>
                    {members.map((m) => (
                      <th key={m.id}>{m.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {CONTACT_COMBINE_FIELDS.filter((f) => members.some((m) => contactCombineValue(m.fold, f.key))).map((f) => (
                    <tr key={f.key}>
                      <td className="nowrap">{f.label}</td>
                      {members.map((m) => {
                        const v = contactCombineValue(m.fold, f.key)
                        return (
                          <td key={m.id}>
                            {v ? (
                              <label>
                                <input type="radio" name={`pick-${f.key}`} checked={picks.fields[f.key] === m.id} onChange={() => setPicks({ ...picks, fields: { ...picks.fields, [f.key]: m.id } })} />
                                <span>{v}</span>
                              </label>
                            ) : (
                              <span className="none">—</span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                  {members.some((m) => m.notes) ? (
                    <tr>
                      <td>Notes</td>
                      <td colSpan={members.length}>
                        <label>
                          <input type="radio" name="pick-notes" checked={picks.notes === 'all'} onChange={() => setPicks({ ...picks, notes: 'all' })} />
                          <span>Join everyone&apos;s notes</span>
                        </label>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}
          <Checkbox label="Save the details I did not pick in the notes" hint="Nothing is lost: every other value is written into the notes in plain words." checked={leftovers} onChange={(e) => setLeftovers(e.target.checked)} />
        </div>
      )}
    </Modal>
  )
}
