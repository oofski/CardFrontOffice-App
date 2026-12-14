import { CONTACT_TERMS } from '@cfo/domain'
import { Button, Checkbox, Field, Input, Select, Textarea } from '@cfo/ui'
import type { Contact, ContactAddress, ContactShipTo } from './types'
import './contacts.css'

/** What the add and edit forms hold. Blank strings stand for "not given". */
export interface ContactDraft {
  name: string
  isCustomer: boolean
  isSupplier: boolean
  email: string
  phone: string
  mobile: string
  terms: string
  taxExempt: boolean
  taxExemptId: string
  filedUnder: string
  notes: string
  message: string
  bill: ContactAddress
  ship: ContactShipTo
  otherShipTos: ContactShipTo[]
}

const blankAddress = (): ContactAddress => ({ line1: null, line2: null, city: null, region: null, postalCode: null, country: null })
const blankShip = (): ContactShipTo => ({ ...blankAddress(), shipName: null })

export function newDraft(name = '', role: 'customer' | 'supplier' = 'customer'): ContactDraft {
  return {
    name,
    isCustomer: role === 'customer',
    isSupplier: role === 'supplier',
    email: '',
    phone: '',
    mobile: '',
    terms: 'Due on receipt',
    taxExempt: false,
    taxExemptId: '',
    filedUnder: '',
    notes: '',
    message: '',
    bill: blankAddress(),
    ship: blankShip(),
    otherShipTos: []
  }
}

export function draftOf(c: Contact): ContactDraft {
  return {
    name: c.name,
    isCustomer: c.isCustomer,
    isSupplier: c.isSupplier,
    email: c.email ?? '',
    phone: c.phone ?? '',
    mobile: c.mobile ?? '',
    terms: c.terms,
    taxExempt: c.taxExempt,
    taxExemptId: c.taxExemptId ?? '',
    filedUnder: c.filedUnder ?? '',
    notes: c.notes ?? '',
    message: c.message ?? '',
    bill: { ...blankAddress(), ...c.bill },
    ship: { ...blankShip(), ...c.ship },
    otherShipTos: c.otherShipTos.map((s) => ({ ...blankShip(), ...s }))
  }
}

/** The body the API takes. */
export function draftBody(d: ContactDraft) {
  const t = (s: string) => (s.trim() ? s.trim() : null)
  return {
    name: d.name.trim(),
    isCustomer: d.isCustomer,
    isSupplier: d.isSupplier,
    email: t(d.email) ?? '',
    phone: t(d.phone),
    mobile: t(d.mobile),
    terms: d.terms,
    taxExempt: d.taxExempt,
    taxExemptId: d.taxExempt ? t(d.taxExemptId) : null,
    filedUnder: t(d.filedUnder),
    notes: t(d.notes),
    message: t(d.message),
    bill: d.bill,
    ship: d.ship,
    otherShipTos: d.otherShipTos
  }
}

function AddressFields({ id, value, onChange, disabled }: { id: string; value: ContactAddress; onChange: (a: ContactAddress) => void; disabled?: boolean }) {
  const set = (k: keyof ContactAddress) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value || null })
  return (
    <div className="ct-address">
      <div className="a-line">
        <Input id={`${id}-line1`} aria-label="Street" placeholder="Street" value={value.line1 ?? ''} onChange={set('line1')} disabled={disabled} />
      </div>
      <div className="a-line">
        <Input aria-label="Street, second line" placeholder="Suite, unit (optional)" value={value.line2 ?? ''} onChange={set('line2')} disabled={disabled} />
      </div>
      <div className="a-city">
        <Input aria-label="City" placeholder="City" value={value.city ?? ''} onChange={set('city')} disabled={disabled} />
      </div>
      <div className="a-region">
        <Input aria-label="State" placeholder="State" value={value.region ?? ''} onChange={set('region')} disabled={disabled} />
      </div>
      <div className="a-zip">
        <Input aria-label="ZIP" placeholder="ZIP" value={value.postalCode ?? ''} onChange={set('postalCode')} disabled={disabled} />
      </div>
      <div className="a-country">
        <Input aria-label="Country" placeholder="Country (blank for US)" value={value.country ?? ''} onChange={set('country')} disabled={disabled} />
      </div>
    </div>
  )
}

/** Every field of a contact. `full` adds the second ship-to list and the invoice message. */
export function ContactFields({ draft, onChange, full, disabled }: { draft: ContactDraft; onChange: (d: ContactDraft) => void; full?: boolean; disabled?: boolean }) {
  const set = <K extends keyof ContactDraft>(k: K, v: ContactDraft[K]) => onChange({ ...draft, [k]: v })
  const known = CONTACT_TERMS as readonly string[]
  const terms = known.includes(draft.terms) ? known : [...known, draft.terms]
  return (
    <div className="ct-form">
      <div className="ct-wide">
        <Field label="Name" htmlFor="ct-name">
          <Input id="ct-name" value={draft.name} onChange={(e) => set('name', e.target.value)} maxLength={200} disabled={disabled} autoFocus={!disabled && !draft.name} />
        </Field>
      </div>
      <div className="ct-wide ct-flags">
        <Checkbox label="Customer" checked={draft.isCustomer} onChange={(e) => set('isCustomer', e.target.checked)} disabled={disabled} />
        <Checkbox label="Supplier" checked={draft.isSupplier} onChange={(e) => set('isSupplier', e.target.checked)} disabled={disabled} />
      </div>
      <Field label="Email" htmlFor="ct-email">
        <Input id="ct-email" type="email" value={draft.email} onChange={(e) => set('email', e.target.value)} disabled={disabled} />
      </Field>
      <Field label="Phone" htmlFor="ct-phone">
        <Input id="ct-phone" type="tel" value={draft.phone} onChange={(e) => set('phone', e.target.value)} disabled={disabled} />
      </Field>
      <Field label="Mobile" htmlFor="ct-mobile">
        <Input id="ct-mobile" type="tel" value={draft.mobile} onChange={(e) => set('mobile', e.target.value)} disabled={disabled} />
      </Field>
      <Field label="Terms" htmlFor="ct-terms" hint="When their invoices fall due.">
        <Select id="ct-terms" value={draft.terms} onChange={(e) => set('terms', e.target.value)} disabled={disabled}>
          {terms.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
      </Field>
      <div className="ct-wide ct-flags">
        <Checkbox label="Tax exempt" hint="Sales tax is not charged on their orders." checked={draft.taxExempt} onChange={(e) => set('taxExempt', e.target.checked)} disabled={disabled} />
      </div>
      {draft.taxExempt ? (
        <Field label="Exemption certificate number" htmlFor="ct-taxid">
          <Input id="ct-taxid" value={draft.taxExemptId} onChange={(e) => set('taxExemptId', e.target.value)} disabled={disabled} />
        </Field>
      ) : null}
      <Field label="Filed under" htmlFor="ct-filed" hint="Another name to find them by, such as a company.">
        <Input id="ct-filed" value={draft.filedUnder} onChange={(e) => set('filedUnder', e.target.value)} disabled={disabled} />
      </Field>

      <h3 className="ct-section-title">Billing address</h3>
      <div className="ct-wide">
        <AddressFields id="ct-bill" value={draft.bill} onChange={(a) => set('bill', a)} disabled={disabled} />
      </div>
      <h3 className="ct-section-title">Shipping address</h3>
      <div className="ct-wide stack tight">
        {!disabled ? (
          <div>
            <Button size="sm" variant="ghost" onClick={() => set('ship', { ...draft.bill, shipName: draft.ship.shipName })}>
              Same as billing
            </Button>
          </div>
        ) : null}
        <Input aria-label="Ship to name" placeholder="Ship to (name on the label, optional)" value={draft.ship.shipName ?? ''} onChange={(e) => set('ship', { ...draft.ship, shipName: e.target.value || null })} disabled={disabled} />
        <AddressFields id="ct-ship" value={draft.ship} onChange={(a) => set('ship', { ...draft.ship, ...a })} disabled={disabled} />
      </div>
      {full ? (
        <>
          <h3 className="ct-section-title">Other ship-to addresses</h3>
          <div className="ct-wide stack tight">
            {draft.otherShipTos.map((s, i) => (
              <div className="ct-shipto" key={i}>
                <div className="row between">
                  <Input aria-label={`Other ship-to ${i + 1} name`} placeholder="Ship to (name)" value={s.shipName ?? ''} onChange={(e) => set('otherShipTos', draft.otherShipTos.map((x, j) => (j === i ? { ...x, shipName: e.target.value || null } : x)))} disabled={disabled} />
                  {!disabled ? (
                    <Button size="sm" variant="ghost" onClick={() => set('otherShipTos', draft.otherShipTos.filter((_, j) => j !== i))}>
                      Remove
                    </Button>
                  ) : null}
                </div>
                <AddressFields id={`ct-other-${i}`} value={s} onChange={(a) => set('otherShipTos', draft.otherShipTos.map((x, j) => (j === i ? { ...x, ...a } : x)))} disabled={disabled} />
              </div>
            ))}
            {!disabled && draft.otherShipTos.length < 20 ? (
              <div>
                <Button size="sm" onClick={() => set('otherShipTos', [...draft.otherShipTos, blankShip()])}>
                  Add a ship-to address
                </Button>
              </div>
            ) : null}
          </div>
          <div className="ct-wide">
            <Field label="Message on their invoices" htmlFor="ct-message">
              <Input id="ct-message" value={draft.message} onChange={(e) => set('message', e.target.value)} maxLength={500} disabled={disabled} />
            </Field>
          </div>
        </>
      ) : null}
      <div className="ct-wide">
        <Field label="Notes" htmlFor="ct-notes">
          <Textarea id="ct-notes" rows={4} value={draft.notes} onChange={(e) => set('notes', e.target.value)} maxLength={5000} disabled={disabled} />
        </Field>
      </div>
    </div>
  )
}
