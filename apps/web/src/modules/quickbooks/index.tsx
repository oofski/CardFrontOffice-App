import { ModuleSoon } from '../kit'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = false

/** Quickbooks: the module's root screen. Sub-pages come from useSubPath(). */
export default function QuickbooksModule() {
  return <ModuleSoon module="quickbooks" />
}
