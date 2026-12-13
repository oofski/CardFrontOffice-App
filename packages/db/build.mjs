import { bundle } from '../../scripts/esbuild-node.mjs'

const cwd = new URL('.', import.meta.url).pathname
await bundle({ cwd, entry: 'src/scripts/migrate.ts', outfile: 'dist/migrate.mjs' })
console.log('[db] built dist/migrate.mjs')
