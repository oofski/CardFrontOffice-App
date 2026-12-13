// `pnpm dev`: the API (:3000), the worker and the web app (:5173) together,
// each line prefixed with where it came from. Ctrl-C stops all three.
import { spawn } from 'node:child_process'

const procs = [
  { name: 'api', color: 36, args: ['--filter', '@cfo/api', 'run', 'dev'] },
  { name: 'worker', color: 35, args: ['--filter', '@cfo/worker', 'run', 'dev'] },
  { name: 'web', color: 32, args: ['--filter', '@cfo/web', 'run', 'dev'] }
]

const children = procs.map((p) => {
  const child = spawn('pnpm', p.args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env })
  const tag = `\x1b[${p.color}m[${p.name}]\x1b[0m `
  const pipe = (stream, out) => {
    let buf = ''
    stream.on('data', (d) => {
      buf += d.toString()
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const l of lines) out.write(tag + l + '\n')
    })
  }
  pipe(child.stdout, process.stdout)
  pipe(child.stderr, process.stderr)
  child.on('exit', (code) => {
    process.stdout.write(`${tag}exited (${code})\n`)
    stop()
  })
  return child
})

let stopping = false
function stop() {
  if (stopping) return
  stopping = true
  for (const c of children) c.kill('SIGTERM')
  setTimeout(() => process.exit(0), 500)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
