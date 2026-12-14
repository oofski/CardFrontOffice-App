import { must, type ModuleFixture } from './types'

/** Contacts: one customer in workspace A, and a body each write validates. */
export const contactsFixture: ModuleFixture = async ({ A, ids, bodies }) => {
  const c = must(await A.client.post(`/api/o/${A.slug}/contacts`, { name: 'Alpha Customer', email: 'buyer.alpha@example.test', isCustomer: true, isSupplier: true }), 'contact')
  ids.contactId = c.body.id
  bodies['PATCH /contacts/:contactId'] = { name: 'Renamed by the wrong workspace' }
}
