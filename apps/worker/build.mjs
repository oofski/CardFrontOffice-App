import { bundle } from '../../scripts/esbuild-node.mjs'

const cwd = new URL('.', import.meta.url).pathname
await bundle({ cwd, entry: 'src/index.ts', outfile: 'dist/index.mjs' })
console.log('[worker] built dist/index.mjs')
