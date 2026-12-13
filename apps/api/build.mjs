import { bundle } from '../../scripts/esbuild-node.mjs'

const cwd = new URL('.', import.meta.url).pathname
await bundle({ cwd, entry: 'src/server.ts', outfile: 'dist/server.mjs' })
await bundle({ cwd, entry: 'src/scripts/seed.ts', outfile: 'dist/seed.mjs' })
await bundle({ cwd, entry: 'src/scripts/cli.ts', outfile: 'dist/cli.mjs' })
console.log('[api] built dist/server.mjs, dist/seed.mjs, dist/cli.mjs')
