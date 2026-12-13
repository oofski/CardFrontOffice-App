import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

/**
 * The withOrg lint rule must actually fire. A rule that silently matches
 * nothing (a typo in a glob, a moved folder) would leave tenancy rule 3
 * unenforced while CI stays green, so this lints sample files placed where
 * module code lives and checks the verdict.
 */
const eslint = new ESLint({ cwd: process.cwd() })

async function messagesFor(path: string, code: string): Promise<string[]> {
  const [res] = await eslint.lintText(code, { filePath: path })
  return (res?.messages ?? []).map((m) => `${m.ruleId}: ${m.message}`)
}

describe('withOrg lint rule', () => {
  it('flags a module that imports the raw database', async () => {
    const msgs = await messagesFor(
      'apps/api/src/modules/example/routes.ts',
      "import { createDb } from '@cfo/db/platform'\nexport const x = createDb\n"
    )
    expect(msgs.join('\n')).toMatch(/no-restricted-imports: .*withOrg/)
  })

  it('flags a workspace route that opens its own connection', async () => {
    const msgs = await messagesFor('apps/api/src/routes/org/example.ts', "import pg from 'pg'\nexport const x = pg\n")
    expect(msgs.join('\n')).toMatch(/no-restricted-imports/)
  })

  it('allows the schema and helpers from @cfo/db', async () => {
    const msgs = await messagesFor('apps/api/src/modules/example/routes.ts', "import { notes } from '@cfo/db'\nexport const x = notes\n")
    expect(msgs).toEqual([])
  })

  it('does not apply to platform code', async () => {
    const msgs = await messagesFor('apps/api/src/routes/admin/example.ts', "import { createDb } from '@cfo/db/platform'\nexport const x = createDb\n")
    expect(msgs).toEqual([])
  })

  it('catches a React hook below an early return', async () => {
    const msgs = await messagesFor(
      'apps/web/src/screens/Example.tsx',
      "import { useState } from 'react'\nexport function X({ loading }: { loading: boolean }) {\n  if (loading) return null\n  const [a] = useState(1)\n  return a\n}\n"
    )
    expect(msgs.join('\n')).toMatch(/rules-of-hooks/)
  })
})
