// Code Mode (after https://blog.cloudflare.com/code-mode/), behind `skel code`. The model writes
// JavaScript against the typed `orch` API; it runs in a sandbox chosen by policy.sandbox, and every
// `orch.*` call is dispatched here, in the supervisor (the CLI process), which alone holds the
// Coder credentials. `--read` is the read-only door for reviewers: same sandbox, read methods only.
//
// Modes, one protocol (see sandbox.ts) and one output format:
//   docker  a throwaway container (image built from ./Dockerfile) running Deno with no permissions
//   deno    the same Deno with no permissions, on the host (Deno from core/node_modules, else PATH)
//   off     node:vm in this process, globals `orch` and `console` only. NOT a security boundary:
//           code can reach this process through the objects it is handed; the one-door rule then
//           rests on trusting the model.
//   auto    docker when it runs and the image is built, else deno, else an error that says what to do
import { randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { loadConfig, orch, orchRead, ORCH_READ_TYPES, ORCH_TYPES } from './orch.ts'

const IMAGE = 'orch-sandbox'
// orch.wait() may block up to 55 min; leave room for the calls around it.
const TIMEOUT_MS = 60 * 60_000
const HERE = fileURLToPath(new URL('.', import.meta.url))
export type Mode = 'docker' | 'deno' | 'off'
type Result = { ok: boolean; output: string }

// No --allow-* flag: network, files, env, subprocesses and FFI are refused (--no-prompt makes them
// errors). --no-remote/--no-npm also shut remote and npm imports, which Deno 2 would otherwise fetch.
const DENO_ARGS = ['run', '--no-prompt', '--quiet', '--no-config', '--no-remote', '--no-npm', '--v8-flags=--max-old-space-size=200']

/**
 * Outside: a container with no network, a read-only root, no Linux capabilities, no privilege
 * escalation, capped pids/memory/CPU and no mounts — nothing of the host is reachable. Inside: Deno.
 */
const dockerArgs = (name: string) => [
  'run', '--rm', '-i', '--name', name,
  '--network', 'none', '--read-only', '--tmpfs', '/tmp:size=16m',
  '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
  '--pids-limit', '64',
  // Docker-in-Docker (e.g. inside a Coder workspace) cannot apply memory/CPU cgroups (threaded cgroup v2),
  // so there ORCH_SANDBOX_CGROUP_LIMITS=0 drops them; the V8 heap cap and the timeout still bound a run.
  ...(process.env.ORCH_SANDBOX_CGROUP_LIMITS === '0' ? [] : ['--memory', '256m', '--cpus', '1']),
  IMAGE, ...DENO_ARGS, 'sandbox.ts',
]

/** Docker answers and the image is built. */
export const dockerReady = () => spawnSync('docker', ['image', 'inspect', IMAGE], { stdio: 'ignore', timeout: 15_000 }).status === 0

/** The Deno binary: the npm package `deno` in core/node_modules, else `deno` on PATH, else null. */
export function denoBin(): string | null {
  const exe = process.platform === 'win32' ? 'deno.exe' : 'deno'
  const mods = join(HERE, 'node_modules')
  const scoped = existsSync(join(mods, '@deno')) ? readdirSync(join(mods, '@deno')).map((d) => join(mods, '@deno', d, exe)) : []
  const found = [join(mods, 'deno', exe), ...scoped].find((p) => existsSync(p))
  if (found) return found
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['deno'], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.split('\n')[0].trim() || null : null
}

/** The mode policy.sandbox picks, and why. Throws when auto finds neither Docker nor Deno. */
export async function sandboxMode(): Promise<{ mode: Mode; why: string }> {
  const setting = (await loadConfig().catch(() => null))?.policy?.sandbox ?? 'auto'
  if (setting !== 'auto') return { mode: setting, why: `policy.sandbox is "${setting}"` }
  if (dockerReady()) return { mode: 'docker', why: `auto: Docker runs and the ${IMAGE} image is built` }
  const deno = denoBin()
  if (deno) return { mode: 'deno', why: `auto: no Docker image ${IMAGE}; Deno at ${deno}` }
  throw new Error(`no sandbox: Docker with the ${IMAGE} image (\`skel install\` builds it) and Deno (\`skel install\` brings it) are both missing; or \`skel config set policy.sandbox off\` to run without one`)
}

/** One run's bookkeeping for every mode: log lines, orch dispatch, the final output. */
function supervisor(api: Record<string, any>) {
  const logs: string[] = []
  return {
    logs,
    async call(method: string, args: unknown[]) {
      if (!Object.hasOwn(api, method)) throw new Error(`orch.${method} does not exist`)
      return api[method](...args)
    },
    output: (tail?: string) => [...logs, tail].filter(Boolean).join('\n'),
    done: (value: unknown) => (value === undefined ? undefined : `return: ${JSON.stringify(value, null, 2)}`),
  }
}
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** docker and deno: a child process speaking the JSON-lines protocol on stdin/stdout. */
function runChild(cmd: string, args: string[], code: string, api: Record<string, any>, cleanup = () => {}): Promise<Result> {
  const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], cwd: HERE })
  const s = supervisor(api)
  const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + '\n')
  let stderr = ''
  child.stderr.on('data', (d) => (stderr += d))
  child.stdin.on('error', () => {}) // the sandbox may be gone already; `close` reports it
  const done = new Promise<Result>((resolve) => {
    let settled = false
    const finish = (ok: boolean, tail?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      cleanup()
      child.kill('SIGKILL')
      resolve({ ok, output: s.output(tail) })
    }
    const timer = setTimeout(() => finish(false, `error: timed out after ${TIMEOUT_MS / 60_000} min`), TIMEOUT_MS)
    child.on('error', (error) => finish(false, `error: cannot start the sandbox (${cmd}): ${error.message}`))
    child.on('close', () => finish(false, `error: sandbox exited${stderr ? `: ${stderr.trim()}` : ''}`))
    createInterface({ input: child.stdout }).on('line', async (line) => {
      let m
      try { m = JSON.parse(line) } catch { return s.logs.push(line) }
      if (m.type === 'log') s.logs.push(m.text)
      else if (m.type === 'done') finish(m.ok, m.ok ? s.done(m.value) : `error: ${m.error}`)
      else if (m.type === 'call') {
        try { send({ type: 'result', id: m.id, ok: true, value: await s.call(m.method, m.args) }) }
        catch (error) { send({ type: 'result', id: m.id, ok: false, error: message(error) }) }
      }
    })
  })
  send({ type: 'code', code })
  return done
}

/** off: node:vm. Values cross as JSON, as they would over the protocol. */
// ponytail: the timeout only bounds awaits; a synchronous endless loop hangs `skel code` (Ctrl-C). Use deno/docker if that matters.
async function runInProcess(code: string, api: Record<string, any>): Promise<Result> {
  const s = supervisor(api)
  const json = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)))
  const format = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2))
  const log = (...a: unknown[]) => { s.logs.push(a.map(format).join(' ')) }
  const proxy = new Proxy({}, { get: (_, m) => async (...a: unknown[]) => json(await s.call(String(m), json(a))) })
  const context = vm.createContext({ orch: proxy, console: { log, info: log, warn: log, error: log } })
  // The body is compiled by a script that has importModuleDynamically, so its import() is refused;
  // compiled from here instead, it would resolve like this module's and load node:fs and the rest.
  const noImport = () => { throw new Error('import() is not available in the sandbox') }
  const compile = vm.runInContext('(code) => new (async function () {}).constructor(code)', context, { importModuleDynamically: noImport })
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${TIMEOUT_MS / 60_000} min`)), TIMEOUT_MS) })
  try {
    const value = await Promise.race([compile(code)(), timeout])
    return { ok: true, output: s.output(s.done(json(value))) }
  } catch (error) {
    return { ok: false, output: s.output(`error: ${message(error)}`) }
  } finally { clearTimeout(timer) }
}

export async function execute(code: string, api: Record<string, any> = orch, mode?: Mode): Promise<Result> {
  if (!mode) {
    try { mode = (await sandboxMode()).mode } catch (error) { return { ok: false, output: `error: ${message(error)}` } }
  }
  if (mode === 'off') return runInProcess(code, api)
  if (mode === 'deno') {
    const deno = denoBin()
    if (!deno) return { ok: false, output: 'error: policy.sandbox is "deno" but Deno is missing: `npm install` in the runtime core/ (`skel install` does it), or install deno' }
    return runChild(deno, [...DENO_ARGS, join(HERE, 'sandbox.ts')], code, api)
  }
  const name = `orch-sandbox-${randomUUID()}`
  // Killing the docker CLI does not stop the container; kill it by name.
  return runChild('docker', dockerArgs(name), code, api, () => spawn('docker', ['kill', name], { stdio: 'ignore' }).on('error', () => {}))
}

const HELP = `Write the BODY of an async function on stdin (or -e '<js>'): \`await\` the API, \`console.log\` what you
want to read back, or \`return\` a value. It runs in a sandbox without network, files or environment; the
\`orch\` object is its only access. Chain several calls in one snippet and print only what matters.`

/** `skel code [--read] [--types] [--mode] [-e <js>]`: the body comes from stdin unless -e gives it; --mode: the sandbox it would use (for `skel doctor`). */
async function main(argv: string[]) {
  const read = argv.includes('--read')
  if (argv.includes('--types')) return console.log(`${HELP}\n${read ? ORCH_READ_TYPES : ORCH_TYPES}`)
  if (argv.includes('--mode')) {
    try {
      const m = await sandboxMode()
      const ready = m.mode === 'off' || (m.mode === 'deno' ? !!denoBin() : dockerReady())
      console.log(JSON.stringify({ ...m, ready }))
      return 0
    } catch (error) { console.error(message(error)); return 1 }
  }
  const e = argv.indexOf('-e')
  let code = e >= 0 ? argv[e + 1] : undefined
  if (code === undefined) {
    if (process.stdin.isTTY) { console.error(`usage: skel code [--read] [--types] [--mode] [-e '<js>'] < snippet.js\n\n${HELP}`); return 2 }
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
