import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { contactAddressLines } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Modal, Notice, PageHead } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { usePermission, useWorkspace } from '../../lib/session'
import { SubLink } from '../kit'
import { ContactFields, draftBody, draftOf, type ContactDraft } from './ContactForm'
import type { Contact, ContactDetail as Detail } from './types'
import './contacts.css'

/** One contact: every detail editable in place, where they are used, retire or restore. */
export function ContactDetail({ id }: { id: string }) {
  const ws = useWorkspace()
  const canManage = usePermission('contacts.manage')
  const qc = useQueryClient()
  const key = ['ws', ws.org.slug, 'contacts', 'one', id]
  const one = useQuery({ queryKey: key, queryFn: () => api.get<Detail>(orgApi(ws.org.slug, `/contacts/${id}`)) })
  const [draft, setDraft] = useState<ContactDraft | null>(null)
  const [saved, setSaved] = useState(false)
  const [retiring, setRetiring] = useState(false)
  useEffect(() => {
    if (one.data) setDraft(draftOf(one.data))
  }, [one.data])
  const refresh = () => qc.invalidateQueries({ queryKey: ['ws', ws.org.slug, 'contacts'] })
  const save = useMutation({
    mutationFn: (d: ContactDraft) => api.patch<Contact>(orgApi(ws.org.slug, `/contacts/${one.data!.id}`), draftBody(d)),
    onSuccess: () => {
      setSaved(true)
      void refresh()
    }
  })
  const active = useMutation({
    mutationFn: (verb: 'retire' | 'restore') => api.post<Contact>(orgApi(ws.org.slug, `/contacts/${one.data!.id}/${verb}`)),
    onSuccess: () => {
      setRetiring(false)
      void refresh()
    }
  })
  useEffect(() => {
    if (!saved) return
    const t = setTimeout(() => setSaved(false), 2500)
    return () => clearTimeout(t)
  }, [saved])

  if (one.isLoading || (!draft && !one.isError)) return <CenterLoader />
  if (one.isError || !one.data || !draft) {
    return (
      <div className="page">
        <Notice tone="error">{errorMessage(one.error)}</Notice>
        <p>
          <SubLink to="">Back to contacts</SubLink>
        </p>
      </div>
    )
  }
  const c = one.data
  const dirty = JSON.stringify(draftBody(draft)) !== JSON.stringify(draftBody(draftOf(c)))
  return (
    <div className="page">
      <PageHead
        title={
          <span>
            {c.name} {!c.active ? <Badge>Retired</Badge> : null}
          </span>
        }
        sub={
          <span>
            <SubLink to="">Contacts</SubLink> · {[c.isCustomer ? 'Customer' : null, c.isSupplier ? 'Supplier' : null].filter(Boolean).join(' and ') || 'Neither customer nor supplier yet'}
          </span>
        }
        actions={
          canManage ? (
            c.active ? (
              <Button variant="ghost" onClick={() => setRetiring(true)}>
                Retire
              </Button>
            ) : (
              <Button loading={active.isPending} onClick={() => active.mutate('restore')}>
                Restore
              </Button>
            )
          ) : null
        }
      />
      <div className="ct-detail">
        <Card>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              save.mutate(draft)
            }}
          >
            {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
            <ContactFields draft={draft} onChange={setDraft} full disabled={!canManage} />
            {canManage ? (
              <div className="row between">
                <span className="muted small">{saved ? 'Saved.' : dirty ? 'Unsaved changes.' : ''}</span>
                <div className="row">
                  <Button disabled={!dirty} onClick={() => setDraft(draftOf(c))}>
                    Undo changes
                  </Button>
                  <Button variant="primary" type="submit" loading={save.isPending} disabled={!dirty || !draft.name.trim()}>
                    Save
                  </Button>
                </div>
              </div>
            ) : null}
          </form>
        </Card>
        <div className="stack ct-side">
          <Card title="Where they are used">
            {c.references.length ? (
              <ul className="plain-list">
                {c.references.map((r) => (
                  <li key={r.label}>
                    {r.label.charAt(0).toUpperCase() + r.label.slice(1)}: <strong>{r.count}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">Not on any record yet.</p>
            )}
          </Card>
          <Card title="At a glance">
            <dl>
              {contactAddressLines(c.ship).length ? (
                <>
                  <dt>Ships to</dt>
                  <dd>
                    {[c.ship.shipName, ...contactAddressLines(c.ship)].filter(Boolean).map((l, i) => (
                      <div key={i}>{l}</div>
                    ))}
                  </dd>
                </>
              ) : null}
              {c.alsoKnownAs.length ? (
                <>
                  <dt>Also known as</dt>
                  <dd>{c.alsoKnownAs.join(', ')}</dd>
                </>
              ) : null}
              {c.mergedFrom.length ? (
                <>
                  <dt>Combined from</dt>
                  <dd>{c.mergedFrom.map((m) => m.name).join(', ')}</dd>
                </>
              ) : null}
              <dt>Added</dt>
              <dd>{formatInstant(c.createdAt, ws.org.timeZone, { withYear: true })}</dd>
              <dt>Last changed</dt>
              <dd>{formatInstant(c.updatedAt, ws.org.timeZone, { withYear: true })}</dd>
            </dl>
          </Card>
        </div>
      </div>
      {retiring ? (
        <Modal
          title={`Retire ${c.name}?`}
          onClose={() => setRetiring(false)}
          footer={
            <>
              <Button onClick={() => setRetiring(false)}>Keep</Button>
              <Button variant="primary" loading={active.isPending} onClick={() => active.mutate('retire')}>
                Retire
              </Button>
            </>
          }
        >
          {active.isError ? <Notice tone="error">{errorMessage(active.error)}</Notice> : null}
          <p>They leave the pickers and the directory. Their history stays, and you can restore them from Retired at any time.</p>
        </Modal>
      ) : null}
    </div>
  )
}
