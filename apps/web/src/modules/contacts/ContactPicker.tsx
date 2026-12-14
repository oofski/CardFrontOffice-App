import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Notice } from '@cfo/ui'
import { api, errorMessage, isApiError, orgApi } from '../../lib/api'
import { usePermission, useWorkspace } from '../../lib/session'
import { Typeahead } from './Typeahead'
import type { Contact, ContactSummary } from './types'

/**
 * CONTACT PICKER: find a customer or supplier by any word of the name, an
 * email or a phone number, or add a new one without leaving the form.
 *
 *   <ContactPicker role="customer" value={buyer} onChange={setBuyer} />
 *
 * `value` is whatever was picked (or null); the picker shows it with a Change
 * button. A new contact is created with the name typed and the role asked
 * for; if somebody already has that name, that contact is picked instead.
 */
export interface ContactPick {
  id: string
  name: string
  email: string | null
  terms: string
  taxExempt: boolean
  isCustomer: boolean
  isSupplier: boolean
}

export function toContactPick(c: ContactSummary | Contact): ContactPick {
  return { id: c.id, name: c.name, email: c.email, terms: c.terms, taxExempt: c.taxExempt, isCustomer: c.isCustomer, isSupplier: c.isSupplier }
}

export function ContactPicker({
  value,
  onChange,
  role,
  id,
  placeholder,
  autoFocus,
  disabled,
  allowCreate = true
}: {
  value: ContactPick | null
  onChange: (c: ContactPick | null) => void
  /** Only customers, or only suppliers (a new contact gets this role). Default: both. */
  role?: 'customer' | 'supplier'
  id?: string
  placeholder?: string
  autoFocus?: boolean
  disabled?: boolean
  allowCreate?: boolean
}) {
  const ws = useWorkspace()
  const canCreate = usePermission('contacts.manage') && allowCreate
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const word = role === 'supplier' ? 'supplier' : role === 'customer' ? 'customer' : 'contact'

  const create = async (name: string): Promise<void> => {
    setError(null)
    setCreating(true)
    try {
      const c = await api.post<Contact>(orgApi(ws.org.slug, '/contacts'), { name, isCustomer: role !== 'supplier', isSupplier: role === 'supplier' })
      void qc.invalidateQueries({ queryKey: ['ws', ws.org.slug, 'contacts'] })
      onChange(toContactPick(c))
    } catch (e) {
      const existing = isApiError(e, 'contact_exists') ? (e.details as { existingId?: string } | undefined)?.existingId : undefined
      if (existing) {
        try {
          const c = await api.get<Contact>(orgApi(ws.org.slug, `/contacts/${existing}`))
          onChange(toContactPick(c))
        } catch (e2) {
          setError(errorMessage(e2))
        }
      } else setError(errorMessage(e))
    } finally {
      setCreating(false)
    }
  }

  if (value) {
    return (
      <div className="picked" data-testid="contact-picked">
        <span className="t-main">
          <span className="t-name">{value.name}</span>
          <span className="t-sub">{[value.email, value.terms, value.taxExempt ? 'Tax exempt' : null].filter(Boolean).join(' · ')}</span>
        </span>
        {!disabled ? (
          <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
            Change
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <div className="stack tight">
      <Typeahead<ContactSummary>
        id={id}
        aria-label={`Find a ${word}`}
        queryKey={['ws', ws.org.slug, 'contacts', 'pick', role ?? 'all']}
        search={(q) =>
          api
            .get<{ contacts: ContactSummary[] }>(orgApi(ws.org.slug, `/contacts?limit=8&role=${role ?? 'all'}&q=${encodeURIComponent(q)}`))
            .then((r) => r.contacts)
        }
        itemKey={(c) => c.id}
        renderItem={(c) => (
          <>
            <span className="t-main">
              <span className="t-name">{c.name}</span>
              <span className="t-sub">{[c.email, c.phone, [c.city, c.region].filter(Boolean).join(', ')].filter(Boolean).join(' · ') || (c.isSupplier && !c.isCustomer ? 'Supplier' : 'Customer')}</span>
            </span>
            {c.isCustomer && c.isSupplier ? <span className="t-side">Customer and supplier</span> : null}
          </>
        )}
        onPick={(c) => onChange(toContactPick(c))}
        placeholder={placeholder ?? `Search ${word}s by name, email or phone`}
        autoFocus={autoFocus}
        disabled={disabled || creating}
        emptyText={canCreate ? undefined : `No ${word} matches.`}
        extra={canCreate ? (q) => ({ label: <span>+ Add “{q}” as a new {word}</span>, onPick: () => void create(q) }) : undefined}
      />
      {error ? <Notice tone="error">{error}</Notice> : null}
    </div>
  )
}
