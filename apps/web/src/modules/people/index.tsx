import { ModuleSoon } from '../kit'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = false

/** People: the module's root screen. Sub-pages come from useSubPath(). */
export default function PeopleModule() {
  return <ModuleSoon module="people" />
}
