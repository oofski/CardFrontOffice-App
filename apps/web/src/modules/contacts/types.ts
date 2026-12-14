/** Contacts as the API sends them (see apps/api/src/modules/contacts/service.ts). */
export interface ContactAddress {
  line1: string | null
  line2: string | null
  city: string | null
  region: string | null
  postalCode: string | null
  country: string | null
}

export interface ContactShipTo extends ContactAddress {
  shipName: string | null
}

export interface ContactSummary {
  id: string
  name: string
  isCustomer: boolean
  isSupplier: boolean
  email: string | null
  phone: string | null
  terms: string
  taxExempt: boolean
  city: string | null
  region: string | null
  active: boolean
  alsoKnownAs: string[]
  filedUnder: string | null
}

export interface Contact {
  id: string
  name: string
  isCustomer: boolean
  isSupplier: boolean
  email: string | null
  phone: string | null
  mobile: string | null
  terms: string
  taxExempt: boolean
  taxExemptId: string | null
  className: string | null
  location: string | null
  message: string | null
  notes: string | null
  filedUnder: string | null
  bill: ContactAddress
  ship: ContactShipTo
  otherShipTos: ContactShipTo[]
  alsoKnownAs: string[]
  mergedInto: string | null
  active: boolean
  createdAt: string
  updatedAt: string
}

export interface ContactDetail extends Contact {
  references: Array<{ label: string; count: number }>
  mergedFrom: Array<{ id: string; name: string }>
}
