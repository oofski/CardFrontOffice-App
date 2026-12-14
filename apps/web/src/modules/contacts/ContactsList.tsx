import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Badge, Button, Card, CenterLoader, Empty, Input, Modal, Notice, PageHead } from '@cfo/ui'
import { api, errorMessage, isApiError, orgApi } from '../../lib/api'
import { usePermission, useWorkspace } from '../../lib/session'
import { SubLink } from '../kit'
import { ContactFields, draftBody, newDraft, type ContactDraft } from './ContactForm'
import { CombineModal } from './CombineModal'
import type { Contact, ContactSummary } from './types'
import './contacts.css'

type Role = 'all' | 'customer' | 'supplier' | 'retired'

interface ListResponse {
  contacts: ContactSummary[]
  counts: { customers: number; suppliers: number; active: number; retired: number }
}

/** The directory: search, customers / suppliers / retired, add, combine, import and export. */
export function ContactsList() {
  const ws = useWorkspace()
  const canManage = usePermission('contacts.manage')
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [role, setRole] = useState<Role>('all')
  const [picked, setPicked] = useState<string[]>([])
  const [adding, setAdding] = useState<ContactDraft | null>(null)
  const [combining, setCombining] = useState(false)
  const params = new URLSearchParams({ q, role: role === 'retired' ? 'all' : role, status: role === 'retired' ? 'retired' : 'active', limit: '500' })
  const list = useQuery({
    queryKey: ['ws', ws.org.slug, 'contacts', 'list', q, role],
    queryFn: () => api.get<ListResponse>(orgApi(ws.org.slug, `/contacts?${params.toString()}`)),
    placeholderData: (prev) => prev
  })
  const add = useMutation({
    mutationFn: (d: ContactDraft) => api.post<Contact>(orgApi(ws.org.slug, '/contacts'), draftBody(d)),
    onSuccess: (c) => {
      setAdding(null)
      void qc.invalidateQueries({ queryKey: ['ws', ws.org.slug, 'contacts'] })
      void navigate({ to: '/$orgSlug/$module/$', params: { orgSlug: ws.org.slug, module: 'contacts', _splat: c.id } })
    }
  })

  const counts = list.data?.counts
  const rows = list.data?.contacts ?? []
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const tabs: Array<{ id: Role; label: string; n?: number }> = [
    { id: 'all', label: 'Everyone', n: counts?.active },
    { id: 'customer', label: 'Customers', n: counts?.customers },
    { id: 'supplier', label: 'Suppliers', n: counts?.suppliers },
    { id: 'retired', label: 'Retired', n: counts?.retired }
  ]
  const existing = add.error && isApiError(add.error, 'contact_exists') ? (add.error.details as { existingId?: string; existingName?: string } | undefined) : undefined

  return (
    <div className="page">
      <PageHead
        title="Contacts"
        sub="Customers and suppliers in one address book. A business can be both."
        actions={
          <div className="row wrap">
            <a className="btn btn-ghost" href={orgApi(ws.org.slug, '/contacts-export')} download>
              Export CSV
            </a>
            {canManage ? (
              <>
                <SubLink to="import" className="btn btn-secondary">
                  Import
                </SubLink>
                <Button variant="primary" onClick={() => setAdding(newDraft('', role === 'supplier' ? 'supplier' : 'customer'))}>
                  Add contact
                </Button>
              </>
            ) : null}
          </div>
        }
      />
      <div className="ct-toolbar">
        <div className="seg" role="tablist" aria-label="Show">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={role === t.id} onClick={() => { setRole(t.id); setPicked([]) }}>
              {t.label}
              {t.n !== undefined ? ` ${t.n}` : ''}
            </button>
          ))}
        </div>
        <div className="ct-search">
          <Input type="search" aria-label="Search contacts" placeholder="Search by name, email, phone…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <Card flush>
        {canManage && picked.length ? (
          <div className="ct-selectbar">
            <span className="grow">{picked.length} ticked</span>
            <Button size="sm" onClick={() => setPicked([])}>
              Clear
            </Button>
            <Button size="sm" variant="primary" disabled={picked.length < 2} onClick={() => setCombining(true)}>
              Combine
            </Button>
          </div>
        ) : null}
        {list.isLoading ? (
          <CenterLoader />
        ) : list.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(list.error)}</Notice>
          </div>
        ) : !rows.length ? (
          <Empty title={q ? 'Nobody matches that search' : role === 'retired' ? 'No retired contacts' : 'No contacts yet'}>
            {canManage && !q && role !== 'retired' ? 'Add one, or import a spreadsheet of customers or suppliers.' : null}
          </Empty>
        ) : (
          <table className="table ct-cards" data-testid="contacts-table">
            <thead>
              <tr>
                {canManage ? <th className="ct-check" aria-label="Tick to combine" /> : null}
                <th>Name</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Terms</th>
                <th>Where</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className={c.active ? '' : 'ct-retired'} data-testid="contact-row">
                  {canManage ? (
                    <td className="ct-check">
                      <input type="checkbox" aria-label={`Tick ${c.name}`} checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
                    </td>
                  ) : null}
                  <td>
                    <SubLink to={c.id} className="ct-name">
                      {c.name}
                    </SubLink>{' '}
                    <span className="ct-roles">
                      {c.isCustomer ? <Badge tone="brand">Customer</Badge> : null}
                      {c.isSupplier ? <Badge>Supplier</Badge> : null}
                      {c.taxExempt ? <Badge tone="warning">Tax exempt</Badge> : null}
                      {!c.active ? <Badge>Retired</Badge> : null}
                    </span>
                    {c.alsoKnownAs.length ? <span className="ct-aka">Also {c.alsoKnownAs.join(', ')}</span> : null}
                  </td>
                  <td data-label="Email" className={c.email ? '' : 'ct-empty'}>
                    {c.email ?? <span className="muted">—</span>}
                  </td>
                  <td data-label="Phone" className={c.phone ? 'nowrap' : 'nowrap ct-empty'}>
                    {c.phone ?? <span className="muted">—</span>}
                  </td>
                  <td data-label="Terms" className="nowrap">
                    {c.terms}
                  </td>
                  <td data-label="Where" className={c.city || c.region ? '' : 'ct-empty'}>
                    {[c.city, c.region].filter(Boolean).join(', ') || <span className="muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {adding ? (
        <Modal
          title="Add contact"
          onClose={() => setAdding(null)}
          footer={
            <>
              <Button onClick={() => setAdding(null)}>Cancel</Button>
              <Button variant="primary" loading={add.isPending} disabled={!adding.name.trim()} onClick={() => add.mutate(adding)}>
                Add contact
              </Button>
            </>
          }
        >
          <div className="stack ct-modal-scroll">
            {add.isError ? (
              <Notice tone="error">
                {errorMessage(add.error)}{' '}
                {existing?.existingId ? (
                  <SubLink to={existing.existingId} className="link-button">
                    Open {existing.existingName ?? 'it'}
                  </SubLink>
                ) : null}
              </Notice>
            ) : null}
            <ContactFields draft={adding} onChange={setAdding} />
          </div>
        </Modal>
      ) : null}

      {combining ? (
        <CombineModal
          ids={picked}
          onClose={() => setCombining(false)}
          onDone={(keptId) => {
            setCombining(false)
            setPicked([])
            void qc.invalidateQueries({ queryKey: ['ws', ws.org.slug, 'contacts'] })
            void navigate({ to: '/$orgSlug/$module/$', params: { orgSlug: ws.org.slug, module: 'contacts', _splat: keptId } })
          }}
        />
      ) : null}
    </div>
  )
}
