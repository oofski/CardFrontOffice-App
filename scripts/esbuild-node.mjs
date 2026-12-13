import { build } from 'esbuild'

/**
 * Bundle a Node entry point: our own @cfo/* packages are compiled in (they
 * ship TypeScript source), every other package stays an import resolved from
 * node_modules at run time.
 */
export async function bundle({ entry, outfile, cwd }) {
  await build({
    absWorkingDir: cwd,
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: true,
    logLevel: 'warning',
    banner: { js: "import { createRequire as __cfoCreateRequire } from 'node:module'; const require = __cfoCreateRequire(import.meta.url);" },
    plugins: [
      {
        name: 'externalize-deps',
        setup(b) {
          b.onResolve({ filter: /^[^./]/ }, (args) => {
            if (args.path.startsWith('@cfo/')) return undefined
            if (args.path.startsWith('node:')) return { path: args.path, external: true }
            return { path: args.path, external: true }
          })
        }
      }
    ]
  })
}
