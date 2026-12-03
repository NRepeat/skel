#!/usr/bin/env node
// skel CLI. Installs the pipeline into Claude Code once per machine (like GSD) and manages each
// project's config, so a person or the orchestrator agent itself can set everything up. Run
// `skel describe` for the agent-facing guide.
//
//   skel install   [--global|--local] [--tracker none|linear|github] [--sandbox auto|deno|off] [--skeleton agent|human] [--codegraph yes|no] [--yes] [--dry-run] [--force]
//                                                    once per machine into ~/.claude (--local: ./.claude); asks on a TTY
//   skel uninstall [--local]                          remove the install; every project's .skel stays
//   skel init [--machine]                             in a project: ./.skel config + one import in ./CLAUDE.md (CLAUDE.local.md when CLAUDE.md is in git);
//                                                     --machine (automatic in a Delta worktree): ~/.skel, for every folder without its own .skel/
//   skel config    list | path | get <file>.<key> | set <file>.<key> <value> | set <file> '<json object>'
//                                                    files: projects agents tracker policy architecture (optional)
//   skel arch render [--write]                        spec/ARCHITECTURE.md from .skel/architecture.json (--write: into the repo)
//   skel sync                                         re-render the agents; project overrides go to ./.claude/agents
//   skel doctor                                       check tools, install, config and access
//   skel code      [--read] [--types] [-e '<js>']     run JS (stdin) against `skel` in the sandbox; --types: the API
//   skel workspace setup <workspace>                  install the agent scripts into a Coder workspace
//   skel local add <name> <repo path>                 develop a repo on THIS machine (no Coder): deps + map
//   skel local remove <name>                          stop treating <name> as local
//   skel tracker key                                  store the Linear API key in the macOS Keychain
//   skel trust                                        review and trust this project's security values (your terminal only)
//   skel describe  [--full] [--json]                  BRIEF.md, the one-page system an agent reads; --full: the long guide
//   skel trace     [<session>] [--otlp <url>]         the model's trace of a session (default: latest) from .skel/trace; --otlp: send it
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const NAME = 'skel' // the one place the name lives: commands /skel:*, Bash(skel *), .skel
const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['projects', 'agents', 'tracker', 'policy']
const [cmd = 'help', ...rest] = process.argv.slice(2)
const flags = new Set(rest.filter((a) => a.startsWith('--')))
// Flags that take a value (`--tracker linear`); their values are not positional args.
const VALUE_FLAGS = ['--tracker', '--sandbox', '--skeleton', '--codegraph']
const valueAt = new Set(VALUE_FLAGS.map((f) => rest.indexOf(f)).filter((i) => i >= 0).map((i) => i + 1))
const opt = (f) => (rest.includes(f) ? rest[rest.indexOf(f) + 1] : undefined)
const args = rest.filter((a, i) => !a.startsWith('--') && !valueAt.has(i))
const dry = flags.has('--dry-run')

// The install: once per machine in ~/.claude, or in ./.claude with --local. A command other than
// install finds a local install in the current folder first, as Claude Code itself would load it.
const localDir = resolve('.claude')
// R is the runtime: core/, bin/, workspace/, rules/, workflows/, references/, templates/, docs/,
// examples/, defaults/, BRIEF.md. AT is how the markdown names it, as Claude Code resolves it:
// ~/.claude/skel/ (global) or .claude/skel/ (--local, relative to the project); the package says ~/.claude/skel/.
let isLocal, claudeDir, R, AT, scope
function setScope(local) {
  isLocal = local
  claudeDir = local ? localDir : join(homedir(), '.claude')
  R = join(claudeDir, NAME)
  AT = local ? `.claude/${NAME}/` : `~/.claude/${NAME}/`
  scope = local ? 'project' : 'user'
}
setScope(flags.has('--local') || (cmd !== 'install' && existsSync(join(localDir, NAME))))
const render = (text) => text.replaceAll(`~/.claude/${NAME}/`, AT)
/** A flat folder of markdown (and stubs) from the package, with the runtime path rendered. */
function copyRendered(from, to) {
  rmSync(to, { recursive: true, force: true }); mkdirSync(to, { recursive: true })
  for (const f of readdirSync(from)) writeFileSync(join(to, f), render(readFileSync(join(from, f), 'utf8')))
}
const DOCS = ['workflows', 'references', 'templates'] // GSD's layout: steps, method knowledge, artifact templates
const nodeFlags = Number(process.versions.node.split('.')[0]) < 23 ? ['--experimental-strip-types'] : []
/** A file of the runtime when installed, else the package's own copy. */
const src = (...p) => existsSync(join(R, ...p)) ? join(R, ...p) : join(PKG, ...p)

// Where the config lives — exactly api.ts skelHome(): SKEL_HOME, else the nearest .skel/projects.json
// at or above the working directory, else ~/.skel.
const globalHome = join(homedir(), `.${NAME}`)
function findHome() {
  if (process.env.SKEL_HOME) return process.env.SKEL_HOME
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, `.${NAME}`, 'projects.json'))) return join(dir, `.${NAME}`)
    if (dirname(dir) === dir) return globalHome
  }
}
const home = findHome()

const step = (what, fn) => { console.log(`${dry ? '[dry-run] ' : ''}${what}`); if (!dry) fn() }
const have = (c) => spawnSync('which', [c], { stdio: 'ignore' }).status === 0
const sh = (c, argv, opts = {}) => execFileSync(c, argv, { stdio: 'inherit', ...opts })
const readJson = (p, fallback) => existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback
const writeJson = (p, v) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(v, null, 2) + '\n') }
const die = (m) => { console.error(`${NAME}: ${m}`); process.exit(1) }
// Files skel renders carry this mark, so sync/uninstall never touch a user's own agent of the same name.
const MARK = `<!-- managed by ${NAME}: edit .${NAME}/agents.json or .${NAME}/prompts, then \`${NAME} sync\` -->`
const isOurs = (p) => { const t = readFileSync(p, 'utf8'); return t.includes(`managed by ${NAME}`) || t.includes(`mcp__${NAME}`) }
const isInbox = (h) => /\/(core|mcp)\/inbox\.ts/.test(JSON.stringify(h)) // mcp/: earlier versions
// Pre-approved for Claude Code: the sandboxed door and two read-only commands. Everything else (install,
// config set, local add, trust, …) asks the user, and the security keys need the user's own terminal.
const ALLOW = [`Bash(${NAME} code*)`, `Bash(${NAME} describe*)`, `Bash(${NAME} doctor*)`]
const isGuard = (h) => /\/core\/guard\.mjs/.test(JSON.stringify(h))
// Left by earlier versions, which served the API as MCP servers and allowed every skel command; uninstall and install drop them.
const LEGACY_MCP = [NAME, `${NAME}-read`]
const IMAGE = `${NAME}-sandbox` // the Docker image earlier versions built for the sandbox: uninstall offers to remove it
const OLD_IMAGE = 'orch-sandbox' // its name before the rename: listed by uninstall, never removed unasked
const LEGACY_ALLOW = [...LEGACY_MCP.map((n) => `mcp__${n}__code`), `Bash(${NAME} *)`]
/** A word for a shell command line: single-quoted. */
const shq = (s) => /^[\w./:=@-]+$/.test(s) ? s : `'${String(s).replaceAll("'", `'\\''`)}'`

/** Evaluate `m => <expr>` against core/api.ts with this project's SKEL_HOME; the value comes back as JSON. */
function apiEval(expr) {
  const r = spawnSync('node', [...nodeFlags, '--no-warnings', '-e', `import(${JSON.stringify(src('core', 'api.ts'))}).then(async (m) => JSON.stringify(await (${expr})(m)) ?? 'null').then((v) => { process.stdout.write(v); process.exit(0) }, e => { console.error(e.message); process.exit(1) })`],
    { env: { ...process.env, SKEL_HOME: home }, encoding: 'utf8' })
  if (r.status !== 0) throw new Error((r.stderr || r.stdout).trim())
  return JSON.parse(r.stdout)
}
/** Validate the whole config the way `skel code` will read it (same code, run once). */
function validate() {
  try { apiEval('(m) => m.loadConfig().then(() => true)'); return null } catch (e) { return e.message }
}
/**
 * Security keys (policy.sandbox, policy.ship, agents.*.runtime|cmd|env, projects.check|local|env_files)
 * change only from a person's own terminal: never from a pipe, a script or a Claude Code session, where a
 * prompt-injected model could turn the sandbox off and then escape it.
 */
const interactive = () => !!process.stdin.isTTY && !!process.stdout.isTTY && !process.env.CLAUDECODE && !process.env.CLAUDE_CODE_ENTRYPOINT
const security = () => apiEval('async (m) => { const s = await m.securityOf(); const c = await m.loadConfig().catch(() => null); return { ...s, trusted: !!c?.trust?.trusted, ignored: c?.trust?.ignored ?? [] } }')
/** After a change: refuse it (restore) when a security key moved outside a terminal; record the user's trust when inside one. */
function guardSecurity(before, restore, what) {
  const after = security()
  if (after.hash === before.hash) return
  if (!interactive()) { restore(); die(`refused, config unchanged: ${what} changes a security key (${SECURITY_HINT}). Only the user can, in their own terminal: \`${NAME} ${process.argv.slice(2).map(shq).join(' ')}\``) }
  // Trust follows the user's own edit, unless other repo values were being ignored: those need `skel trust`, which shows them.
  if (before.trusted || !before.ignored.length) apiEval('(m) => m.trustProject()')
  else console.log(`note: this project's other security values are not trusted yet; review them with \`${NAME} trust\``)
}
const SECURITY_HINT = 'policy.sandbox, policy.ship, agents.*.runtime|cmd|env, projects.check|local|env_files'

const EMPTY_MAPPING = { projects: {}, repos: {}, preview: {}, repo_dirs: {}, preview_url: {} }
/**
 * In a project: its config in ./.skel and one line in ./CLAUDE.md that imports the installed rules. No code.
 * A Delta worktree is one thread's throwaway folder: there (or with --machine) the config and the tasks go to
 * ~/.skel, which every folder without its own .skel/ reads, so all threads share them and nothing is lost with one.
 */
function init() {
  const machine = flags.has('--machine') || /[\\/]delta[\\/]worktrees[\\/]/.test(process.cwd())
  const dir = process.env.SKEL_HOME ?? (machine ? globalHome : resolve(`.${NAME}`))
  if (!existsSync(join(R, 'rules', 'ORCHESTRATOR.md'))) console.warn(`  note: ${NAME} is not installed on this machine yet: run \`${NAME} install\``)
  for (const f of FILES) {
    const p = join(dir, `${f}.json`)
    // The installer's answers (tracker, sandbox) live in <runtime>/defaults; the rest come from the examples.
    const from = existsSync(join(R, 'defaults', `${f}.json`)) ? join(R, 'defaults', `${f}.json`) : src('examples', NAME, `${f}.json`)
    if (!existsSync(p)) step(`write ${p} (from ${from})`, () => {
      mkdirSync(dir, { recursive: true })
      // The example's workspaces are made up (doctor would probe them): a project starts with an empty mapping.
      if (f === 'projects') writeJson(p, { ...readJson(from, {}), ...EMPTY_MAPPING })
      else cpSync(from, p)
    })
  }
  const prompts = join(dir, 'prompts')
  if (!existsSync(prompts)) step(`create ${prompts}/ (optional <role>.md files add instructions to a role)`, () => mkdirSync(prompts, { recursive: true }))
  if (machine) return console.log(`\nconfig in ${dir}, for every folder without its own .${NAME}/ (no rules import: the /${NAME}: commands load their own steps).\nNext: /${NAME}:setup.`)
  // A CLAUDE.md in git is the team's: the import goes into CLAUDE.local.md, kept out of git, so nothing of skel
  // shows in the repo's diff.
  const line = `@${AT}rules/ORCHESTRATOR.md`, git = (...a) => spawnSync('git', a, { stdio: 'ignore' }).status === 0
  const read = (f) => existsSync(resolve(f)) ? readFileSync(resolve(f), 'utf8') : ''
  const local = git('ls-files', '--error-unmatch', 'CLAUDE.md')
  const name = local ? 'CLAUDE.local.md' : 'CLAUDE.md', md = resolve(name), cur = read(name)
  if (!read('CLAUDE.md').includes(line) && !read('CLAUDE.local.md').includes(line))
    step(`import the rules from ./${name} (${line})`, () => writeFileSync(md, (cur ? cur.trimEnd() + '\n\n' : '') + line + '\n'))
  if (local && !git('check-ignore', '-q', 'CLAUDE.local.md')) step('keep CLAUDE.local.md out of git (.git/info/exclude)', () => {
    const r = spawnSync('git', ['rev-parse', '--git-path', 'info/exclude'], { encoding: 'utf8' })
    const ex = resolve(r.stdout.trim())
    mkdirSync(dirname(ex), { recursive: true })
    writeFileSync(ex, (existsSync(ex) ? readFileSync(ex, 'utf8').trimEnd() + '\n' : '') + 'CLAUDE.local.md\n')
  })
  console.log(`\nNext: open Claude Code here and run /${NAME}:setup.`)
}

/** A role's model and extra instructions from the config (agents.json, prompts/<role>.md). */
const ROLE = { 'skel-critic.md': 'critic', 'skel-gate.md': 'gate', 'skel-runner.md': null }
// Names earlier versions installed the agents under; removed only when they carry skel's mark.
const OLD_AGENTS = ['critic.md', 'gate-reviewer.md', 'task-runner.md']
function dropOldAgents(dir) {
  for (const a of OLD_AGENTS) { const p = join(dir, a); if (existsSync(p) && isOurs(p)) step(`remove ${p} (renamed to skel-*)`, () => rmSync(p)) }
}
function overrides(role) {
  if (!role) return {}
  const conf = readJson(join(home, 'agents.json'), {})[role] ?? {}
  const promptFile = join(home, 'prompts', `${role}.md`)
  const extra = [conf.prompt, existsSync(promptFile) ? readFileSync(promptFile, 'utf8') : null].filter(Boolean).join('\n\n').trim()
  return { model: conf.model, extra }
}
/** One agent file: the package template plus a model and instructions. */
function writeAgent(dir, file, { model, extra } = {}) {
  let text = render(readFileSync(join(PKG, 'agents', file), 'utf8'))
  if (model) text = /^model:.*$/m.test(text) ? text.replace(/^model:.*$/m, `model: ${model}`) : text.replace(/^---\n([\s\S]*?)\n---/, `---\n$1\nmodel: ${model}\n---`)
  if (extra) text += `\n## Project instructions (from the user's skel config)\n\n${extra}\n`
  text += `\n${MARK}\n`
  const dest = join(dir, file)
  if (existsSync(dest) && !isOurs(dest) && !flags.has('--force')) return console.log(`  skip ${dest}: not a skel agent (use --force)`)
  step(`agent ${dest}${model ? ` (model ${model})` : ''}${extra ? ' + project instructions' : ''}`, () => { mkdirSync(dir, { recursive: true }); writeFileSync(dest, text) })
}

/**
 * The installed agents carry the defaults. A project whose .skel overrides a role's model or prompt
 * gets that agent in its own ./.claude/agents, which Claude Code prefers over the user's by name.
 * With --local (or with the global ~/.skel config) the installed agents take the config directly.
 */
function sync({ project = true } = {}) {
  const installed = join(claudeDir, 'agents')
  const projectDir = project && home !== globalHome ? join(dirname(home), '.claude', 'agents') : installed
  if (projectDir !== installed) dropOldAgents(projectDir)
  for (const file of readdirSync(join(PKG, 'agents'))) {
    const over = project ? overrides(ROLE[file]) : {}
    if (projectDir === installed) { writeAgent(installed, file, over); continue }
    writeAgent(installed, file)
    const dest = join(projectDir, file)
    if (over.model || over.extra) writeAgent(projectDir, file, over)
    else if (existsSync(dest) && isOurs(dest)) step(`remove ${dest} (no project override any more)`, () => rmSync(dest))
  }
}

const TRACKERS = ['none', 'linear', 'github']
const SANDBOXES = ['auto', 'deno', 'off']
const SKELETONS = ['agent', 'human']
const YESNO = ['yes', 'no']
// codegraph (MIT, github.com/colbymchenry/codegraph): installed into the runtime, never into a project.
const CODEGRAPH_PKG = '@colbymchenry/codegraph'
const CODEGRAPH_VERSION = readJson(join(PKG, 'tools', 'package.json'), {}).dependencies?.[CODEGRAPH_PKG] ?? 'missing'

/** One question, options on one line, recommended first; Enter takes the default; a number or the name answers. */
async function askOne(rl, question, choices, def) {
  const line = `${question}  ${choices.map(([v, label], i) => `${i + 1}) ${label}${v === def ? ' [default]' : ''}`).join('   ')}`
  for (;;) {
    const a = (await rl.question(`${line}\n> `)).trim().toLowerCase()
    if (!a) return def
    const hit = choices[Number(a) - 1]?.[0] ?? choices.find(([v]) => v === a)?.[0]
    if (hit) return hit
  }
}

/** The installer's questions: asked on a TTY unless a flag answers them or --yes is given. */
async function answers() {
  const pick = (f, allowed) => { const v = opt(f); if (v !== undefined && !allowed.includes(v)) die(`${f} must be ${allowed.join('|')}`); return v }
  const tracker = pick('--tracker', TRACKERS), sandbox = pick('--sandbox', SANDBOXES), skeleton = pick('--skeleton', SKELETONS), codegraph = pick('--codegraph', YESNO)
  if (flags.has('--global') && flags.has('--local')) die('--global or --local, not both')
  const rl = process.stdin.isTTY && !flags.has('--yes') ? createInterface({ input: process.stdin, output: process.stdout }) : null
  const ask = (...q) => askOne(rl, ...q)
  try {
    if (rl && !flags.has('--global') && !flags.has('--local'))
      setScope(await ask('1. Install where?', [['global', 'this machine, ~/.claude (all projects)'], ['local', 'this project only, ./.claude']], 'global') === 'local')
    // With no answer, keep what an earlier install saved, else the built-in default.
    const saved = (f, k, fallback) => readJson(join(R, 'defaults', `${f}.json`), {})[k] ?? fallback
    const a = { tracker, sandbox, skeleton, codegraph, explicit: { tracker: !!tracker, sandbox: !!sandbox, skeleton: !!skeleton, codegraph: !!codegraph }, linearKey: false }
    if (!a.tracker && rl) { a.tracker = await ask('2. Tracker?', [['none', 'none, tasks as plain text'], ['linear', 'Linear'], ['github', 'GitHub issues']], saved('tracker', 'adapter', 'none')); a.explicit.tracker = true }
    a.tracker ??= saved('tracker', 'adapter', 'none')
    if (a.tracker === 'linear' && rl && process.platform === 'darwin')
      a.linearKey = await ask('   Store the Linear API key in the Keychain now (typed, never echoed)?', [['yes', 'yes'], ['later', 'later: `skel tracker key`']], 'yes') === 'yes'
    if (!a.sandbox && rl) { a.sandbox = await ask('3. Sandbox for `skel code`?', [['auto', 'deno with no permissions (skel brings it as the npm package deno)'], ['off', 'off: no sandbox, trust the model']], saved('policy', 'sandbox', 'auto')); a.explicit.sandbox = true }
    a.sandbox ??= saved('policy', 'sandbox', 'auto')
    if (a.sandbox === 'docker') a.sandbox = 'auto' // saved by versions that had a container mode
    const savedSkeleton = readJson(join(R, 'defaults', 'agents.json'), {}).skeleton?.mode ?? 'agent'
    if (!a.skeleton && rl) { a.skeleton = await ask('4. Who writes the skeleton?', [['agent', 'the skeleton agent (Opus) designs it'], ['human', 'you: describe the functions in pseudocode, the agent only formalizes']], savedSkeleton); a.explicit.skeleton = true }
    a.skeleton ??= savedSkeleton
    const savedCodegraph = saved('policy', 'codegraph', true) ? 'yes' : 'no'
    if (!a.codegraph && rl) { a.codegraph = await ask('5. Connect codegraph (a local code index the agents search before writing new code; MIT, open source)?', [['yes', 'yes'], ['no', 'no']], savedCodegraph); a.explicit.codegraph = true }
    a.codegraph ??= savedCodegraph
    return a
  } finally { rl?.close() }
}

/**
 * What of core/ the runtime gets: everything but its own node_modules (npm installs them there) and tests.
 * Judged by the path inside core/: a global npm install puts the package itself under some node_modules/.
 */
function coreFilter(from) {
  return (p) => {
    const rel = relative(from, p).split(sep)
    return rel[0] !== 'node_modules' && !p.endsWith('.test.ts')
  }
}

async function install() {
  const a = await answers()
  console.log(`${NAME}: ${isLocal ? 'local install into ./.claude' : 'global install, once for this machine, into ~/.claude'} (runtime ${R}); tracker ${a.tracker}, sandbox ${a.sandbox}, skeleton ${a.skeleton}, codegraph ${a.codegraph}`)
  for (const [c, why] of [['claude', 'Claude Code CLI'], ['git', 'git'], ['coder', 'Coder CLI (only for the Coder backend)']])
    if (!have(c)) console.warn(`  missing: ${c} (${why})`)
  if (a.sandbox === 'off') console.warn('  note: sandbox off runs snippets in node:vm inside skel itself; that is not a security boundary')
  dropLegacyMcp()
  step(`${NAME} API and sandbox -> ${R}/core (\`${NAME} code\` runs it)`, () => {
    rmSync(join(R, 'mcp'), { recursive: true, force: true })
    rmSync(join(R, 'core'), { recursive: true, force: true })
    cpSync(join(PKG, 'core'), join(R, 'core'), { recursive: true, filter: coreFilter(join(PKG, 'core')) })
  })
  const deps = Object.keys(readJson(join(PKG, 'core', 'package.json'), {}).dependencies ?? {})
  if (deps.length) step(`npm install in ${R}/core (${deps.join(', ')}: the Deno binary for the deno sandbox, no sudo)`, () =>
    sh('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: join(R, 'core') }))
  step(`defaults for new projects -> ${R}/defaults (tracker.adapter ${a.tracker}, policy.sandbox ${a.sandbox}, policy.codegraph ${a.codegraph === 'yes'}, agents.skeleton.mode ${a.skeleton}; \`${NAME} init\` copies them)`, () => {
    writeJson(join(R, 'defaults', 'tracker.json'), { ...readJson(join(PKG, 'examples', NAME, 'tracker.json'), {}), adapter: a.tracker })
    writeJson(join(R, 'defaults', 'policy.json'), { ...readJson(join(PKG, 'examples', NAME, 'policy.json'), {}), sandbox: a.sandbox, codegraph: a.codegraph === 'yes' })
    const ex = readJson(join(PKG, 'examples', NAME, 'agents.json'), {})
    writeJson(join(R, 'defaults', 'agents.json'), { ...ex, skeleton: { ...ex.skeleton, mode: a.skeleton } })
  })
  // The machine's own sandbox: what every project gets until the user trusts a project's own value.
  const machine = join(homedir(), `.${NAME}`, 'machine.json')
  step(`machine default policy.sandbox ${a.sandbox} -> ${machine}`, () => {
    const m = readJson(machine, {})
    writeJson(machine, { ...m, defaults: { ...m.defaults, policy: { ...m.defaults?.policy, sandbox: a.sandbox } } })
  })
  // A local install into a project that already has .skel/: answers given now apply to it too.
  const projectConf = resolve(`.${NAME}`)
  if (isLocal && existsSync(join(projectConf, 'projects.json'))) {
    const sec = security(), saved = Object.fromEntries(['policy', 'agents', 'tracker'].map((f) => [f, existsSync(join(projectConf, `${f}.json`)) ? readFileSync(join(projectConf, `${f}.json`), 'utf8') : null]))
    for (const [f, k, v, given] of [['tracker', 'adapter', a.tracker, a.explicit.tracker], ['policy', 'sandbox', a.sandbox, a.explicit.sandbox], ['policy', 'codegraph', a.codegraph === 'yes', a.explicit.codegraph]])
      if (given) step(`${projectConf}/${f}.json: ${k} = ${v}`, () => writeJson(join(projectConf, `${f}.json`), { ...readJson(join(projectConf, `${f}.json`), {}), [k]: v }))
    if (a.explicit.skeleton) step(`${projectConf}/agents.json: skeleton.mode = ${a.skeleton}`, () => {
      const cur = readJson(join(projectConf, 'agents.json'), {})
      writeJson(join(projectConf, 'agents.json'), { ...cur, skeleton: { ...cur.skeleton, mode: a.skeleton } })
    })
    // policy.sandbox is a security key: from the user's terminal it is trusted, from anywhere else refused.
    if (!dry) guardSecurity(sec, () => { for (const [f, t] of Object.entries(saved)) t === null ? rmSync(join(projectConf, `${f}.json`), { force: true }) : writeFileSync(join(projectConf, `${f}.json`), t) }, 'install --sandbox')
  }
  step(`agent scripts -> ${R}/bin (their dependencies come with \`${NAME} local add\`)`, () =>
    sh('bash', [join(PKG, 'workspace', 'setup.sh')], { env: { ...process.env, SKEL_PREFIX: join(R, 'bin'), SKEL_NO_DEPS: '1' }, stdio: ['ignore', 'ignore', 'inherit'] }))
  // codegraph into the runtime (no sudo, never into a project): R/bin/codegraph is on the agent scripts' PATH,
  // R/codegraph-mcp.json is the MCP server skel hands local agents. Its MIT LICENSE stays in node_modules.
  // Pinned with its integrity: tools/package.json + package-lock.json from the package, installed with `npm ci`.
  if (a.codegraph === 'yes') step(`codegraph (${CODEGRAPH_PKG}@${CODEGRAPH_VERSION}, MIT) -> ${R}/tools; ${R}/bin/codegraph; ${R}/codegraph-mcp.json`, () => {
    mkdirSync(join(R, 'tools'), { recursive: true })
    for (const f of ['package.json', 'package-lock.json']) cpSync(join(PKG, 'tools', f), join(R, 'tools', f))
    sh('npm', ['ci', '--prefix', join(R, 'tools'), '--no-audit', '--no-fund', '--loglevel=error'])
    rmSync(join(R, 'bin', 'codegraph'), { force: true })
    symlinkSync(join(R, 'tools', 'node_modules', '.bin', 'codegraph'), join(R, 'bin', 'codegraph'))
    writeJson(join(R, 'codegraph-mcp.json'), { mcpServers: { codegraph: { type: 'stdio', command: join(R, 'bin', 'codegraph'), args: ['serve', '--mcp'] } } })
  })
  else step(`codegraph off: remove ${R}/codegraph-mcp.json if present`, () => rmSync(join(R, 'codegraph-mcp.json'), { force: true }))
  step(`workspace/, docs/, examples/ -> ${R}`, () => {
    for (const d of ['workspace', 'docs', 'examples']) { rmSync(join(R, d), { recursive: true, force: true }); cpSync(join(PKG, d), join(R, d), { recursive: true }) }
  })
  step(`BRIEF.md, orchestrator rules, ${DOCS.join(', ')} -> ${R} (paths as ${AT})`, () => {
    for (const d of ['rules', ...DOCS]) copyRendered(join(PKG, d), join(R, d))
    writeFileSync(join(R, 'BRIEF.md'), render(readFileSync(join(PKG, 'BRIEF.md'), 'utf8')))
  })
  step(`slash commands /${NAME}:* -> ${claudeDir}/commands/${NAME} (they load ${AT}workflows/)`, () => copyRendered(join(PKG, 'commands', NAME), join(claudeDir, 'commands', NAME)))
  dropOldAgents(join(claudeDir, 'agents'))
  sync({ project: false })
  // The hooks (trace, inbox, Bash guard) live in the plugin's hooks/hooks.json now; settings.json keeps only
  // the permissions, and loses the hook entries earlier versions wrote there.
  step(`${claudeDir}/settings.json: allow ${ALLOW.join(', ')}; remove the hooks earlier versions wrote there`, () => {
    const s = join(claudeDir, 'settings.json'), c = scrubLegacy(readJson(s, {}))
    const allow = (c.permissions ??= {}).allow ??= []
    for (const t of ALLOW) if (!allow.includes(t)) allow.push(t)
    dropHooks(c)
    writeJson(s, c)
  })
  step(`Claude Code plugin ${NAME}@${NAME} from ${PKG} (scope ${scope}): hooks trace, inbox, memory and control, and the Bash guard`, () => {
    sh('claude', ['plugin', 'marketplace', 'add', PKG, '--scope', scope])
    sh('claude', ['plugin', 'install', `${NAME}@${NAME}`, '--scope', scope])
  })
  if (a.linearKey) step('Linear API key -> macOS Keychain (`skel tracker key`)', () => tracker())
  console.log(isLocal
    ? `\ndone, for this folder only. Next: \`${NAME} init\` here, then restart Claude Code here and run /${NAME}:setup.`
    : `\ndone: installed once for this machine. In a project: \`${NAME} init\`, then open Claude Code there and run /${NAME}:setup.\nProjects opened from now on need no restart; restart only Claude Code sessions that are already open.`)
}

/** Earlier versions registered MCP servers skel / skel-read; remove them if they are still there. */
function dropLegacyMcp() {
  if (!have('claude')) return
  const left = LEGACY_MCP.filter((n) => spawnSync('claude', ['mcp', 'get', n], { stdio: 'ignore' }).status === 0)
  if (left.length) step(`remove the old MCP servers ${left.join(', ')} (scope ${scope}); \`${NAME} code\` replaces them`, () => {
    for (const n of left) spawnSync('claude', ['mcp', 'remove', n, '-s', scope], { stdio: 'ignore' })
  })
}
/** Drop the hook entries earlier versions put into settings.json; the plugin carries them now. */
function dropHooks(c) {
  if (c.hooks?.UserPromptSubmit) c.hooks.UserPromptSubmit = c.hooks.UserPromptSubmit.filter((h) => !isInbox(h))
  if (c.hooks?.PreToolUse) c.hooks.PreToolUse = c.hooks.PreToolUse.filter((h) => !isGuard(h))
  for (const k of ['UserPromptSubmit', 'PreToolUse']) if (c.hooks?.[k]?.length === 0) delete c.hooks[k]
  if (c.hooks && !Object.keys(c.hooks).length) delete c.hooks
}
/** A settings object without the MCP entries earlier versions added. */
function scrubLegacy(c) {
  if (c.permissions?.allow) c.permissions.allow = c.permissions.allow.filter((t) => !LEGACY_ALLOW.includes(t))
  if (c.enabledMcpjsonServers) c.enabledMcpjsonServers = c.enabledMcpjsonServers.filter((n) => !LEGACY_MCP.includes(n))
  if (c.enabledMcpjsonServers?.length === 0) delete c.enabledMcpjsonServers
  return c
}

async function uninstall() {
  dropLegacyMcp()
  if (have('claude')) step(`uninstall the Claude Code plugin ${NAME}@${NAME} and its marketplace (scope ${scope})`, () => {
    spawnSync('claude', ['plugin', 'uninstall', `${NAME}@${NAME}`, '--scope', scope], { stdio: 'inherit' })
    spawnSync('claude', ['plugin', 'marketplace', 'remove', NAME], { stdio: 'inherit' })
  })
  // Settings first: a hook or a permission that outlives its files breaks every prompt; files without them are inert.
  step(`remove the permissions and the hooks from ${claudeDir}/settings.json`, () => {
    const s = join(claudeDir, 'settings.json'), c = readJson(s, null)
    if (!c) return
    scrubLegacy(c)
    dropHooks(c)
    if (c.permissions?.allow) c.permissions.allow = c.permissions.allow.filter((t) => !ALLOW.includes(t))
    writeJson(s, c)
  })
  // The trust entries agent-run added to ~/.claude.json for local agents (it records each one).
  const revert = join(R, 'bin', 'agent-claude-config')
  if (existsSync(revert)) step('revert the folder trust agent-run recorded in ~/.claude.json', () => { spawnSync(revert, ['revert'], { stdio: 'inherit' }) })
  step(`remove ${R}, the commands and the skel agents from ${claudeDir}`, () => {
    rmSync(R, { recursive: true, force: true })
    rmSync(join(claudeDir, 'commands', NAME), { recursive: true, force: true })
    for (const a of [...readdirSync(join(PKG, 'agents')), ...OLD_AGENTS]) { const p = join(claudeDir, 'agents', a); if (existsSync(p) && isOurs(p)) rmSync(p) }
  })
  console.log(`kept every project's .${NAME}/ config. The import line in their CLAUDE.md now points at nothing; drop it or run \`${NAME} install\` again.`)
  // What skel leaves outside the runtime: listed, and removed one by one only on the user's yes.
  const h = homedir()
  const left = [
    [join(h, '.agents'), 'agent state (local backend)'], [join(h, 'agents'), 'agent worktrees (local backend)'],
    [join(h, '.agents-review'), 'review state'], [join(h, '.agents-archive'), 'archives of cleaned agents'],
    [join(h, `.${NAME}`, 'machine.json'), 'machine defaults and project trust'],
  ].filter(([p]) => existsSync(p))
  const keychain = process.platform === 'darwin' && spawnSync('security', ['find-generic-password', '-s', 'skel-linear-api-key'], { stdio: 'ignore' }).status === 0
  const hasImage = (i) => have('docker') && spawnSync('docker', ['image', 'inspect', i], { stdio: 'ignore', timeout: 15_000 }).status === 0
  const image = hasImage(IMAGE)
  // The name earlier versions built the image under; another tool may use it too, so it is only listed.
  const oldImage = hasImage(OLD_IMAGE)
  if (!left.length && !keychain && !image && !oldImage) return
  console.log('\nleft on this machine:')
  for (const [p, what] of left) console.log(`  ${p}  (${what})`)
  if (keychain) console.log('  Keychain item skel-linear-api-key  (the Linear key)')
  if (image) console.log(`  docker image ${IMAGE}  (the sandbox image of earlier ${NAME} versions; unused now)`)
  if (oldImage) console.log(`  docker image ${OLD_IMAGE}  (built by earlier ${NAME} versions, or by another tool: \`docker image rm ${OLD_IMAGE}\` if unused)`)
  if (!interactive() || dry) return console.log(`remove them yourself if you no longer need them (\`${NAME} uninstall\` in a terminal asks for each)`)
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const yes = async (q) => /^y(es)?$/i.test((await rl.question(`${q} [y/N] `)).trim())
  try {
    for (const [p, what] of left) if (await yes(`remove ${p} (${what})?`)) rmSync(p, { recursive: true, force: true })
    if (keychain && await yes('remove the Keychain item skel-linear-api-key?')) spawnSync('security', ['delete-generic-password', '-s', 'skel-linear-api-key'], { stdio: 'ignore' })
    if (image && await yes(`remove the docker image ${IMAGE}?`)) spawnSync('docker', ['image', 'rm', IMAGE], { stdio: 'ignore' })
  } finally { rl.close() }
}

// architecture.json is optional and never written by init: absent = no architecture checks.
const CONF_FILES = [...FILES, 'architecture']
/** `<file>.<a.b.c>` -> [file path, key path]; a bare `<file>` (set only: a whole JSON object) -> [file path, []]. */
function locate(key, whole = false) {
  const [file, ...path] = String(key ?? '').split('.')
  if (!CONF_FILES.includes(file) || (!path.length && !whole)) die(`key must look like <${CONF_FILES.join('|')}>.<path>, e.g. policy.ship or agents.coder.model`)
  return [join(home, `${file}.json`), path]
}

function config() {
  const [sub, key, ...valueParts] = args
  if (sub === 'path') return console.log(home)
  if (sub === 'list' || !sub) { for (const f of CONF_FILES) if (f !== 'architecture' || existsSync(join(home, `${f}.json`))) console.log(`# ${f}.json\n${JSON.stringify(readJson(join(home, `${f}.json`), {}), null, 2)}\n`); return }
  const [file, path] = locate(key, sub === 'set')
  const data = readJson(file, {})
  if (sub === 'get') return console.log(JSON.stringify(path.reduce((o, k) => o?.[k], data), null, 2) ?? 'undefined')
  if (sub !== 'set') die('config list | path | get <key> | set <key> <value>')
  const raw = valueParts.join(' ')
  let value; try { value = JSON.parse(raw) } catch { value = raw }
  if (!path.length && (typeof value !== 'object' || value === null || Array.isArray(value))) die(`set ${key} takes a whole JSON object`)
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null
  const restore = () => { before === null ? rmSync(file) : writeFileSync(file, before) }
  const sec = file.endsWith('architecture.json') ? null : security()
  let next = value
  if (path.length) { let o = data; for (const k of path.slice(0, -1)) o = (o[k] ??= {}); o[path.at(-1)] = value; next = data }
  writeJson(file, next)
  const err = validate()
  if (err) { restore(); die(`refused, config unchanged: ${err}`) }
  if (sec) guardSecurity(sec, restore, `set ${key}`)
  console.log(`${key} = ${JSON.stringify(value)}`)
  if (file.endsWith('agents.json')) sync()
  if (file.endsWith('architecture.json')) console.log(`the repo's spec/ARCHITECTURE.md follows the map: \`${NAME} arch render --write\` once the user confirms it`)
}

/** spec/ARCHITECTURE.md, rendered from .skel/architecture.json in one fixed format; --write puts it in the repo beside .skel/. */
function archCmd() {
  if (args[0] !== 'render') die('arch render [--write]')
  const conf = readJson(join(home, 'architecture.json'), null) ?? die(`no ${join(home, 'architecture.json')}: /${NAME}:setup proposes the map`)
  const err = validate()
  if (err) die(err)
  const md = createRequire(import.meta.url)(src('workspace', 'skel-lib', 'arch.cjs')).render(conf)
  if (!flags.has('--write')) return process.stdout.write(md)
  const repo = dirname(home)
  if (!existsSync(join(repo, '.git'))) die(`${repo} is not a git repo: run without --write and add the output to the repo as spec/ARCHITECTURE.md`)
  step(`write ${join(repo, 'spec', 'ARCHITECTURE.md')} (the user commits it)`, () => { mkdirSync(join(repo, 'spec'), { recursive: true }); writeFileSync(join(repo, 'spec', 'ARCHITECTURE.md'), md) })
}

function doctor() {
  let ok = true
  const check = (label, pass, fix) => { console.log(`${pass ? 'ok  ' : 'FAIL'} ${label}${pass ? '' : `  -> ${fix}`}`); ok &&= !!pass }
  const projectsConf = readJson(join(home, 'projects.json'), {})
  const locals = projectsConf.local ?? {}
  const remote = Object.keys(projectsConf.repos ?? {}).filter((w) => !locals[w])
  for (const [c, fix] of [['claude', 'install Claude Code'], ['git', 'install git'], ['gh', 'install the GitHub CLI (PRs, github tracker)']])
    check(`${c} on PATH`, have(c), fix)
  check(`${NAME} installed (${isLocal ? 'local' : 'global'}): ${R}/core`, existsSync(join(R, 'core', 'sandbox-run.ts')), `\`${NAME} install\``)
  check(`agent scripts in ${R}/bin (agent-run, skel-check)`, existsSync(join(R, 'bin', 'agent-run')) && existsSync(join(R, 'bin', 'skel-check')), `\`${NAME} install\``)
  check(`workflows, references, templates in ${R}`, DOCS.every((d) => existsSync(join(R, d))) && existsSync(join(R, 'workflows', 'task.md')), `\`${NAME} install\``)
  check(`\`${NAME}\` on PATH (agents run \`${NAME} code\`)`, have(NAME), `\`npm link\` in the ${NAME} clone, or \`npm i -g\` the package`)
  check(`config: ${home}${home === globalHome ? ` (this machine's, for every folder without its own .${NAME}/)` : ''}`, existsSync(join(home, 'projects.json')), `\`${NAME} init\` (in a Delta worktree it goes to ~/.${NAME} by itself; elsewhere \`${NAME} init --machine\` does that)`)
  const err = existsSync(join(home, 'projects.json')) ? validate() : `no ${join(home, 'projects.json')}`
  if (!err) {
    const s = security()
    check(`security settings trusted on this machine${s.ignored.length ? ` (ignored until then: ${s.ignored.join(', ')})` : ''}`, s.trusted || !s.ignored.length,
      `the user reviews them and runs \`${NAME} trust\` in their own terminal`)
  }
  check('config is valid', !err, err ?? '')
  if (remote.length) check('coder on PATH (Coder workspaces are mapped)', have('coder'), 'install the Coder CLI and `coder login`, or make them local with `skel local add`')
  for (const [ws, repo] of Object.entries(locals))
    check(`local ${ws}: ${repo} is a git clone`, existsSync(join(String(repo), '.git')), `\`${NAME} local add ${ws} <path>\``)
  if (Object.keys(locals).length) check('dtach on PATH (local agent sessions)', have('dtach'), `\`${NAME} local add\` installs it (or \`brew install dtach\`)`)
  if (have('coder') && remote.length) check('coder is logged in', spawnSync('coder', ['whoami'], { stdio: 'ignore' }).status === 0, '`coder login <url>`')
  // Coder credentials under the names used before the rename are never read: say so, so the user stores them again.
  const inKeychain = (s) => process.platform === 'darwin' && spawnSync('security', ['find-generic-password', '-s', s], { stdio: 'ignore', timeout: 15_000 }).status === 0
  const inConfig = (d) => existsSync(join(homedir(), '.config', d, 'token'))
  if ((inKeychain('orch-coder-url') && !inKeychain(`${NAME}-coder-url`)) || (inConfig('orch') && !inConfig(NAME)))
    console.log(`note Coder credentials found only under the old names (Keychain orch-coder-url / orch-coder-token, ~/.config/orch/): ${NAME} does not read them; store them again as Keychain ${NAME}-coder-url / ${NAME}-coder-token (or ~/.config/${NAME}/url, token), then delete the old ones`)
  // The mode `skel code` would use (policy.sandbox), and whether it can run.
  const m = spawnSync('node', [...nodeFlags, '--no-warnings', src('core', 'sandbox-run.ts'), '--mode'], { env: { ...process.env, SKEL_HOME: home }, encoding: 'utf8' })
  const mode = m.status === 0 ? JSON.parse(m.stdout) : null
  const fixes = {
    deno: '`skel install` (npm installs Deno into the runtime), or install deno, or `skel config set policy.sandbox off`',
  }
  check(mode ? `sandbox: ${mode.mode} (${mode.why})` : 'sandbox available', mode?.ready, mode ? fixes[mode.mode] : (m.stderr || m.stdout).trim())
  if (mode?.mode === 'off') console.log('note sandbox off: snippets run in node:vm inside skel itself, which is not a security boundary')
  // codegraph: the binary agents index their worktrees with, and the main clone's index (/skel:arch edges, F-dup).
  if (readJson(join(home, 'policy.json'), {}).codegraph === true) {
    check(`codegraph installed (policy.codegraph): ${join(R, 'bin', 'codegraph')} or on PATH`, existsSync(join(R, 'bin', 'codegraph')) || have('codegraph'), `\`${NAME} install --codegraph yes\``)
    for (const [ws, repo] of Object.entries(locals)) check(`codegraph index in local ${ws} (${repo}/.codegraph)`, existsSync(join(String(repo), '.codegraph')), `\`codegraph init ${repo}\``)
  } else console.log(`note codegraph off (policy.codegraph): agents get no code index; \`${NAME} install --codegraph yes\` connects it`)
  if (have('coder')) {
    // Each mapped workspace: reachable, skel's scripts installed (skel workspace setup), and, when Delta is there,
    // signed in (agent sessions reach Delta only then; otherwise no thread appears). One ssh per workspace.
    for (const ws of remote) {
      const r = spawnSync('coder', ['ssh', ws, '--', 'echo skel-ok; for c in agent-run skel-check; do command -v $c >/dev/null || echo missing-$c; done; d=$(command -v delta || echo ~/.local/bin/delta); if [ -x "$d" ]; then "$d" auth status; else echo no-delta; fi'], { encoding: 'utf8' })
      const out = `${r.stdout}${r.stderr}`
      if (!out.includes('skel-ok')) { check(`workspace ${ws} reachable`, false, `\`coder start ${ws}\``); continue }
      check(`skel scripts in ${ws} (agent-run, skel-check)`, !out.includes('missing-'), `\`${NAME} workspace setup ${ws}\``)
      if (!out.includes('no-delta')) check(`Delta signed in on ${ws} (agent threads)`, !out.includes('Not signed in'), `\`coder ssh ${ws} -t -- ~/.local/bin/delta auth login\``)
    }
    const sshConfig = join(homedir(), '.ssh', 'config')
    check('editor SSH hosts (coder config-ssh)', existsSync(sshConfig) && /Host coder\./.test(readFileSync(sshConfig, 'utf8')), '`coder config-ssh`')
  }
  const tracker = readJson(join(home, 'tracker.json'), {}).adapter
  if (tracker === 'linear') check('Linear key available', !!process.env.SKEL_LINEAR_API_KEY || spawnSync('security', ['find-generic-password', '-s', 'skel-linear-api-key'], { stdio: 'ignore' }).status === 0, '`skel tracker key`')
  if (tracker === 'github') check('gh is logged in', spawnSync('gh', ['auth', 'status'], { stdio: 'ignore' }).status === 0, '`gh auth login`')
  process.exit(ok ? 0 : 1)
}

/** Local backend: a repo on this machine. Agents get worktrees in ~/agents and state in ~/.agents. */
function localCmd() {
  const [sub, ws, path] = args
  const file = join(home, 'projects.json')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(ws ?? '')) die('local add <name> <repo path> | local remove <name>')
  const data = readJson(file, null) ?? die(`no ${file}: run \`${NAME} init\``)
  // projects.local is a security key: only from the user's own terminal (see interactive()).
  const text = readFileSync(file, 'utf8'), sec = security(), restore = () => writeFileSync(file, text)
  if (sub === 'remove') { delete data.local?.[ws]; writeJson(file, data); guardSecurity(sec, restore, `local remove ${ws}`); return console.log(`${ws} is no longer local`) }
  if (sub !== 'add' || !path) die('local add <name> <repo path>')
  if (!interactive()) die(`local add changes projects.local, a security key: only the user can, in their own terminal: \`${NAME} local add ${shq(ws)} ${shq(path)}\``)
  const repo = resolve(path.replace(/^~(?=\/|$)/, homedir()))
  if (!existsSync(join(repo, '.git'))) die(`${repo} is not a git clone`)
  if (spawnSync('git', ['-C', repo, 'remote', 'get-url', 'origin'], { stdio: 'ignore' }).status !== 0) console.warn(`  note: ${repo} has no origin remote; agents can work, but shipping a PR needs one`)
  step(`install dtach and gh if missing, and the agent scripts into ${join(R, 'bin')}`, () => sh('bash', [src('workspace', 'setup.sh')], { env: { ...process.env, SKEL_PREFIX: join(R, 'bin') } }))
  step(`map ${ws} -> ${repo} (local) in ${file}`, () => {
    (data.local ??= {})[ws] = repo
    const remote = spawnSync('git', ['-C', repo, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).stdout.trim()
    const slug = remote.match(/github\.com[:/](.+?)(\.git)?$/)?.[1]
    if (slug) (data.repos ??= {})[ws] ??= slug
    writeJson(file, data)
    guardSecurity(sec, restore, `local add ${ws}`)
  })
  console.log(`done. Map a tracker project to it: \`${NAME} config set projects.projects.<Project> ${ws}\``)
}

/** `skel trust`: the user reviews this project's security values and trusts exactly them on this machine. */
async function trust() {
  if (!interactive()) die(`trust is the user's: run \`${NAME} trust\` in your own terminal (not through Claude Code or a pipe)`)
  const s = security()
  if (s.trusted) return console.log(`${s.home}: trusted (these values: ${JSON.stringify(s.view)})`)
  console.log(`${s.home} sets these security values (they decide what runs on this machine):\n${JSON.stringify(s.view, null, 2)}\n` +
    (s.ignored.length ? `Ignored until trusted: ${s.ignored.join(', ')}\n` : ''))
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const a = (await rl.question('Trust exactly these values for this project? [y/N] ')).trim().toLowerCase()
  rl.close()
  if (a !== 'y' && a !== 'yes') return console.log('not trusted; the machine defaults stay in effect')
  apiEval('(m) => m.trustProject()')
  console.log(`trusted, recorded in ${join(homedir(), `.${NAME}`, 'machine.json')}; a later change to them needs trust again`)
}

function workspace() {
  const [sub, ws] = args
  if (sub !== 'setup' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(ws ?? '')) die('workspace setup <workspace>')
  const codegraph = readJson(join(home, 'policy.json'), {}).codegraph === true
  step(`install the agent scripts, skel-check and the design references into ${ws}${codegraph ? ', and codegraph (policy.codegraph)' : ''}`, () => {
    const root = dirname(dirname(src('workspace', 'setup.sh')))
    const tar = spawnSync('tar', ['-C', root, '-c', 'workspace', 'references', 'core/scope.mjs', 'core/trace.mjs'], { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, COPYFILE_DISABLE: '1' } })
    sh('coder', ['ssh', ws, '--', `rm -rf /tmp/skel && mkdir -p /tmp/skel && tar -C /tmp/skel -x && ${codegraph ? 'SKEL_CODEGRAPH=1 ' : ''}bash /tmp/skel/workspace/setup.sh`], { input: tar.stdout, stdio: ['pipe', 'inherit', 'inherit'] })
  })
}

function tracker() {
  if (cmd === 'tracker' && args[0] !== 'key') die('tracker key')
  if (process.platform !== 'darwin') die('on Linux, export SKEL_LINEAR_API_KEY in the environment Claude Code (and so `skel code`) runs in')
  console.log('Paste the Linear personal API key when asked (it is not echoed, and goes only to the Keychain).')
  sh('security', ['add-generic-password', '-U', '-s', 'skel-linear-api-key', '-a', NAME, '-w'])
}

function describe() {
  const guide = readFileSync(src('docs', 'agent-guide.md'), 'utf8')
  const method = src('docs', 'method.md')
  if (!flags.has('--json') && !flags.has('--full')) return console.log(readFileSync(src('BRIEF.md'), 'utf8').trimEnd() + `\n\nThe long guide: \`${NAME} describe --full\`.`)
  if (!flags.has('--json')) return console.log(`${guide}\n## The method\n\nThe flow of a task: ${src('workflows', 'task.md')} (each step names the workflow to load). The method in pieces: ${src('references')}/ (contracts, branches, tester, gates, models, policy). The overview and the reasons: ${method}.`)
  const examples = Object.fromEntries(FILES.map((f) => [f, readJson(src('examples', NAME, `${f}.json`), {})]))
  console.log(JSON.stringify({ name: NAME, home, runtime: R, method, files: examples, commands: ['install', 'uninstall', 'init', 'config', 'arch render', 'sync', 'doctor', 'code', 'workspace setup', 'local add', 'local remove', 'tracker key', 'trust', 'describe'] }, null, 2))
}

/** Code Mode: the snippet runs in the sandbox; `skel` calls (and the credentials) stay in this process tree. */
function code() {
  const r = spawnSync('node', [...nodeFlags, '--no-warnings', src('core', 'sandbox-run.ts'), ...rest], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}

/** The hooks' trace (core/trace.mjs), read from this project's .skel/trace. */
async function trace() {
  await (await import(join(PKG, 'core', 'trace.mjs'))).cli(rest)
}

const commands = { install, uninstall, init, config, sync, doctor, code, workspace, local: localCmd, tracker, describe, arch: archCmd, trust, trace }
if (!commands[cmd]) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//   ')).map((l) => l.slice(5)).join('\n'))
  process.exit(cmd === 'help' ? 0 : 1)
}
await commands[cmd]()
