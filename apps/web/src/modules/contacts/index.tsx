import { useSubPath } from '../kit'
import { ContactDetail } from './ContactDetail'
import { ContactsList } from './ContactsList'
import { ImportContacts } from './ImportContacts'
import './contacts.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

/** Contacts: the directory (''), one contact ('<id>'), and the importer ('import'). */
export default function ContactsModule() {
  const sub = useSubPath()
  const first = sub[0] ?? ''
  if (first === 'import') return <ImportContacts />
  if (first) return <ContactDetail key={first} id={first} />
  return <ContactsList />
}
