// Code Mode (after https://blog.cloudflare.com/code-mode/), behind `skel code`. The model writes
// JavaScript against the typed `orch` API; it runs in a throwaway Docker container (image built
// from ./Dockerfile) under Deno with all permissions denied, and every `orch.*` call is dispatched
// here, in the supervisor (the CLI process), which alone holds the Coder credentials.
// `--read` is the read-only door for reviewers: same sandbox, read methods only.
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { orch, orchRead, ORCH_READ_TYPES, ORCH_TYPES } from './orch.ts'

const IMAGE = 'orch-sandbox'
// orch.wait() may block up to 55 min; leave room for the calls around it.
const TIMEOUT_MS = 60 * 60_000

/**
 * Two layers. Outside: a container with no network, a read-only root, no Linux capabilities, no
 * privilege escalation, capped pids/memory/CPU and no mounts — nothing of the Mac is reachable.
 * Inside: Deno with no --allow-* flag, so network, files, env, subprocesses and FFI are refused
 * (--no-prompt makes them errors). The only channel is stdin/stdout to this process.
 */
const sandboxArgs = (name: string) => [
  'run', '--rm', '-i', '--name', name,
  '--network', 'none', '--read-only', '--tmpfs', '/tmp:size=16m',
  '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
  '--pids-limit', '64',
  // Docker-in-Docker (e.g. inside a Coder workspace) cannot apply memory/CPU cgroups (threaded cgroup v2),
  // so there ORCH_SANDBOX_CGROUP_LIMITS=0 drops them; the V8 heap cap and the timeout still bound a run.
  ...(process.env.ORCH_SANDBOX_CGROUP_LIMITS === '0' ? [] : ['--memory', '256m', '--cpus', '1']),
  IMAGE, 'run', '--no-prompt', '--quiet', '--v8-flags=--max-old-space-size=200', 'sandbox.ts',
]

export async function execute(code: string, api: typeof orch = orch): Promise<{ ok: boolean; output: string }> {
  const name = `orch-sandbox-${randomUUID()}`
  const child = spawn('docker', sandboxArgs(name), { stdio: ['pipe', 'pipe', 'pipe'] })
  const logs: string[] = []
  const send = (message: unknown) => child.stdin.write(JSON.stringify(message) + '\n')
  let stderr = ''
  child.stderr.on('data', (d) => (stderr += d))
  child.stdin.on('error', () => {}) // the container may be gone already; `close` reports it

  const done = new Promise<{ ok: boolean; output: string }>((resolve) => {
    let settled = false
    const finish = (ok: boolean, tail?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // Killing the docker CLI does not stop the container; kill it by name.
      spawn('docker', ['kill', name], { stdio: 'ignore' }).on('error', () => {})
      child.kill('SIGKILL')
      resolve({ ok, output: [...logs, tail].filter(Boolean).join('\n') })
    }
    const timer = setTimeout(() => finish(false, `error: timed out after ${TIMEOUT_MS / 60_000} min`), TIMEOUT_MS)
    child.on('error', (error) => finish(false, `error: cannot start the sandbox (is Docker running?): ${error.message}`))
    child.on('close', () => finish(false, `error: sandbox exited${stderr ? `: ${stderr.trim()}` : ''}`))
    createInterface({ input: child.stdout }).on('line', async (line) => {
      let message
      try { message = JSON.parse(line) } catch { return logs.push(line) }
      if (message.type === 'log') logs.push(message.text)
      else if (message.type === 'done')
        finish(message.ok, message.ok
          ? message.value === undefined ? undefined : `return: ${JSON.stringify(message.value, null, 2)}`
          : `error: ${message.error}`)
      else if (message.type === 'call') {
        const method = api[message.method]
        try {
          if (!Object.hasOwn(api, message.method)) throw new Error(`orch.${message.method} does not exist`)
          send({ type: 'result', id: message.id, ok: true, value: await method(...message.args) })
        } catch (error) {
          send({ type: 'result', id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      }
    })
  })
  send({ type: 'code', code })
  return done
}

const HELP = `Write the BODY of an async function on stdin (or -e '<js>'): \`await\` the API, \`console.log\` what you
want to read back, or \`return\` a value. It runs in a sandbox without network, files or environment; the
\`orch\` object is its only access. Chain several calls in one snippet and print only what matters.`

/** `skel code [--read] [--types] [-e <js>]`: the body comes from stdin unless -e gives it. */
async function main(argv: string[]) {
  const read = argv.includes('--read')
  if (argv.includes('--types')) return console.log(`${HELP}\n${read ? ORCH_READ_TYPES : ORCH_TYPES}`)
  const e = argv.indexOf('-e')
  let code = e >= 0 ? argv[e + 1] : undefined
  if (code === undefined) {
    if (process.stdin.isTTY) { console.error(`usage: skel code [--read] [--types] [-e '<js>'] < snippet.js\n\n${HELP}`); return 2 }
    let text = ''
    for await (const chunk of process.stdin) text += chunk
    code = text
  }
  if (!code.trim()) { console.error('skel code: the snippet is empty'); return 2 }
  const { ok, output } = await execute(code, read ? orchRead : orch)
  ;(ok ? console.log : console.error)(output || '(no output)')
  return ok ? 0 : 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2))
