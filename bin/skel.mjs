#!/usr/bin/env node
// skel CLI. Installs the pipeline into Claude Code once per machine (like GSD) and manages each
// project's config, so a person or the orchestrator agent itself can set everything up. Run
// `skel describe` for the agent-facing guide.
//
//   skel install   [--local] [--dry-run] [--force]    once per machine into ~/.claude (--local: ./.claude)
//   skel uninstall [--local]                          remove the install; every project's .skel stays
//   skel init                                         in a project: ./.skel config + one import in ./CLAUDE.md
//   skel config    list | path | get <file>.<key> | set <file>.<key> <value>
//   skel sync                                         re-render the agents; project overrides go to ./.claude/agents
//   skel doctor                                       check tools, install, config and access
//   skel code      [--read] [--types] [-e '<js>']     run JS (stdin) against `orch` in the sandbox; --types: the API
//   skel workspace setup <workspace>                  install the agent scripts into a Coder workspace
//   skel local add <name> <repo path>                 develop a repo on THIS machine (no Coder): deps + map
//   skel local remove <name>                          stop treating <name> as local
//   skel tracker key                                  store the Linear API key in the macOS Keychain
//   skel describe  [--json]                           the guide an agent reads to operate skel
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const NAME = 'skel' // the one place the name lives: commands /skel:*, Bash(skel *), .skel
const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['projects', 'agents', 'tracker', 'policy']
const [cmd = 'help', ...rest] = process.argv.slice(2)
const flags = new Set(rest.filter((a) => a.startsWith('--')))
const args = rest.filter((a) => !a.startsWith('--'))
const dry = flags.has('--dry-run')

// The install: once per machine in ~/.claude, or in ./.claude with --local. A command other than
// install finds a local install in the current folder first, as Claude Code itself would load it.
const localDir = resolve('.claude')
const isLocal = flags.has('--local') || (cmd !== 'install' && existsSync(join(localDir, NAME)))
const claudeDir = isLocal ? localDir : join(homedir(), '.claude')
const R = join(claudeDir, NAME) // the runtime: core/, bin/, workspace/, rules/, workflows/, references/, templates/, docs/, examples/
// How the markdown names the runtime, as Claude Code resolves it: ~/.claude/skel/ (global) or
// .claude/skel/ (--local, relative to the project). The package's files say ~/.claude/skel/.
const AT = isLocal ? `.claude/${NAME}/` : `~/.claude/${NAME}/`
const render = (text) => text.replaceAll(`~/.claude/${NAME}/`, AT)
/** A flat folder of markdown (and stubs) from the package, with the runtime path rendered. */
function copyRendered(from, to) {
  rmSync(to, { recursive: true, force: true }); mkdirSync(to, { recursive: true })
  for (const f of readdirSync(from)) writeFileSync(join(to, f), render(readFileSync(join(from, f), 'utf8')))
}
const DOCS = ['workflows', 'references', 'templates'] // GSD's layout: steps, method knowledge, artifact templates
const scope = isLocal ? 'project' : 'user'
const nodeFlags = Number(process.versions.node.split('.')[0]) < 23 ? ['--experimental-strip-types'] : []
/** A file of the runtime when installed, else the package's own copy. */
const src = (...p) => existsSync(join(R, ...p)) ? join(R, ...p) : join(PKG, ...p)

// Where the config lives — exactly orch.ts skelHome(): SKEL_HOME, else the nearest .skel/projects.json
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
const ALLOW = [`Bash(${NAME} *)`]
// Left by earlier versions, which served `orch` as MCP servers; uninstall and install drop them.
const LEGACY_MCP = [NAME, `${NAME}-read`]
const LEGACY_ALLOW = LEGACY_MCP.map((n) => `mcp__${n}__code`)

/** Validate the whole config the way `skel code` will read it (same code, run once). */
function validate() {
  const r = spawnSync('node', [...nodeFlags, '--no-warnings', '-e', `import(${JSON.stringify(src('core', 'orch.ts'))}).then(m => m.loadConfig()).then(() => process.exit(0), e => { console.error(e.message); process.exit(1) })`],
    { env: { ...process.env, SKEL_HOME: home }, encoding: 'utf8' })
  return r.status === 0 ? null : (r.stderr || r.stdout).trim()
}

/** In a project: its config in ./.skel and one line in ./CLAUDE.md that imports the installed rules. No code. */
function init() {
  const dir = process.env.SKEL_HOME ?? resolve(`.${NAME}`)
  if (!existsSync(join(R, 'rules', 'ORCHESTRATOR.md'))) console.warn(`  note: ${NAME} is not installed on this machine yet: run \`${NAME} install\``)
  for (const f of FILES) {
    const p = join(dir, `${f}.json`)
    if (!existsSync(p)) step(`write ${p}`, () => { mkdirSync(dir, { recursive: true }); cpSync(src('examples', NAME, `${f}.json`), p) })
  }
  const prompts = join(dir, 'prompts')
  if (!existsSync(prompts)) step(`create ${prompts}/ (optional <role>.md files add instructions to a role)`, () => mkdirSync(prompts, { recursive: true }))
  const md = resolve('CLAUDE.md'), line = `@${AT}rules/ORCHESTRATOR.md`
  const cur = existsSync(md) ? readFileSync(md, 'utf8') : ''
  if (!cur.includes(line)) step(`import the rules from ./CLAUDE.md (${line})`, () => writeFileSync(md, (cur ? cur.trimEnd() + '\n\n' : '') + line + '\n'))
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

function install() {
  console.log(`${NAME}: ${isLocal ? 'local install into ./.claude' : 'global install, once for this machine, into ~/.claude'} (runtime ${R})`)
  for (const [c, why] of [['claude', 'Claude Code CLI'], ['docker', 'sandbox for Code Mode'], ['git', 'git'], ['coder', 'Coder CLI (only for the Coder backend)']])
    if (!have(c)) console.warn(`  missing: ${c} (${why})`)
  dropLegacyMcp()
  step(`orch API and sandbox -> ${R}/core (no dependencies; \`${NAME} code\` runs it)`, () => {
    rmSync(join(R, 'mcp'), { recursive: true, force: true })
    rmSync(join(R, 'core'), { recursive: true, force: true })
    cpSync(join(PKG, 'core'), join(R, 'core'), { recursive: true, filter: (p) => !p.includes('node_modules') && !p.endsWith('.test.ts') })
  })
  if (have('docker')) step('build the sandbox image orch-sandbox', () => sh('docker', ['build', '-q', '-t', 'orch-sandbox', join(R, 'core')], { stdio: 'ignore' }))
  step(`agent scripts -> ${R}/bin (their dependencies come with \`${NAME} local add\`)`, () =>
    sh('bash', [join(PKG, 'workspace', 'setup.sh')], { env: { ...process.env, SKEL_PREFIX: join(R, 'bin'), SKEL_NO_DEPS: '1' }, stdio: ['ignore', 'ignore', 'inherit'] }))
  step(`workspace/, docs/, examples/ -> ${R}`, () => {
    for (const d of ['workspace', 'docs', 'examples']) { rmSync(join(R, d), { recursive: true, force: true }); cpSync(join(PKG, d), join(R, d), { recursive: true }) }
  })
  step(`orchestrator rules, ${DOCS.join(', ')} -> ${R} (paths as ${AT})`, () => {
    for (const d of ['rules', ...DOCS]) copyRendered(join(PKG, d), join(R, d))
  })
  step(`slash commands /${NAME}:* -> ${claudeDir}/commands/${NAME} (they load ${AT}workflows/)`, () => copyRendered(join(PKG, 'commands', NAME), join(claudeDir, 'commands', NAME)))
  dropOldAgents(join(claudeDir, 'agents'))
  sync({ project: false })
  const hook = ['node', ...nodeFlags, join(R, 'core', 'inbox.ts'), 'hook'].join(' ')
  step(`${claudeDir}/settings.json: allow ${ALLOW.join(', ')}; inbox hook \`${hook}\``, () => {
    const s = join(claudeDir, 'settings.json'), c = scrubLegacy(readJson(s, {}))
    const allow = (c.permissions ??= {}).allow ??= []
    for (const t of ALLOW) if (!allow.includes(t)) allow.push(t)
    c.hooks ??= {}
    c.hooks.UserPromptSubmit = (c.hooks.UserPromptSubmit ?? []).filter((h) => !isInbox(h)).concat([{ hooks: [{ type: 'command', command: hook, timeout: 30 }] }])
    writeJson(s, c)
  })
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
/** A settings object without the MCP entries earlier versions added. */
function scrubLegacy(c) {
  if (c.permissions?.allow) c.permissions.allow = c.permissions.allow.filter((t) => !LEGACY_ALLOW.includes(t))
  if (c.enabledMcpjsonServers) c.enabledMcpjsonServers = c.enabledMcpjsonServers.filter((n) => !LEGACY_MCP.includes(n))
  if (c.enabledMcpjsonServers?.length === 0) delete c.enabledMcpjsonServers
  return c
}

function uninstall() {
  dropLegacyMcp()
  step(`remove ${R}, the commands, the skel agents, the permissions and the hook from ${claudeDir}`, () => {
    rmSync(R, { recursive: true, force: true })
    rmSync(join(claudeDir, 'commands', NAME), { recursive: true, force: true })
    for (const a of [...readdirSync(join(PKG, 'agents')), ...OLD_AGENTS]) { const p = join(claudeDir, 'agents', a); if (existsSync(p) && isOurs(p)) rmSync(p) }
    const s = join(claudeDir, 'settings.json'), c = readJson(s, null)
    if (!c) return
    scrubLegacy(c)
    if (c.hooks?.UserPromptSubmit) c.hooks.UserPromptSubmit = c.hooks.UserPromptSubmit.filter((h) => !isInbox(h))
    if (c.permissions?.allow) c.permissions.allow = c.permissions.allow.filter((t) => !ALLOW.includes(t))
    writeJson(s, c)
  })
  console.log(`kept every project's .${NAME}/ config. The import line in their CLAUDE.md now points at nothing; drop it or run \`${NAME} install\` again.`)
}

/** `<file>.<a.b.c>` -> [file path, key path]. */
function locate(key) {
  const [file, ...path] = String(key ?? '').split('.')
  if (!FILES.includes(file) || !path.length) die(`key must look like <${FILES.join('|')}>.<path>, e.g. policy.ship or agents.coder.model`)
  return [join(home, `${file}.json`), path]
}

function config() {
  const [sub, key, ...valueParts] = args
  if (sub === 'path') return console.log(home)
  if (sub === 'list' || !sub) { for (const f of FILES) console.log(`# ${f}.json\n${JSON.stringify(readJson(join(home, `${f}.json`), {}), null, 2)}\n`); return }
  const [file, path] = locate(key)
  const data = readJson(file, {})
  if (sub === 'get') return console.log(JSON.stringify(path.reduce((o, k) => o?.[k], data), null, 2) ?? 'undefined')
  if (sub !== 'set') die('config list | path | get <key> | set <key> <value>')
  const raw = valueParts.join(' ')
  let value; try { value = JSON.parse(raw) } catch { value = raw }
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null
  let o = data; for (const k of path.slice(0, -1)) o = (o[k] ??= {})
  o[path.at(-1)] = value
  writeJson(file, data)
  const err = validate()
  if (err) { before === null ? rmSync(file) : writeFileSync(file, before); die(`refused, config unchanged: ${err}`) }
  console.log(`${key} = ${JSON.stringify(value)}`)
  if (file.endsWith('agents.json')) sync()
}

function doctor() {
  let ok = true
  const check = (label, pass, fix) => { console.log(`${pass ? 'ok  ' : 'FAIL'} ${label}${pass ? '' : `  -> ${fix}`}`); ok &&= !!pass }
  const projectsConf = readJson(join(home, 'projects.json'), {})
  const locals = projectsConf.local ?? {}
  const remote = Object.keys(projectsConf.repos ?? {}).filter((w) => !locals[w])
  for (const [c, fix] of [['claude', 'install Claude Code'], ['docker', 'install Docker (or OrbStack)'], ['git', 'install git'], ['gh', 'install the GitHub CLI (PRs, github tracker)']])
    check(`${c} on PATH`, have(c), fix)
  check(`${NAME} installed (${isLocal ? 'local' : 'global'}): ${R}/core`, existsSync(join(R, 'core', 'sandbox-run.ts')), `\`${NAME} install\``)
  check(`agent scripts in ${R}/bin`, existsSync(join(R, 'bin', 'agent-run')), `\`${NAME} install\``)
  check(`workflows, references, templates in ${R}`, DOCS.every((d) => existsSync(join(R, d))) && existsSync(join(R, 'workflows', 'task.md')), `\`${NAME} install\``)
  check(`\`${NAME}\` on PATH (agents run \`${NAME} code\`)`, have(NAME), `\`npm link\` in the ${NAME} clone, or \`npm i -g\` the package`)
  check(`this project has .${NAME}/ (config: ${home})`, home !== globalHome, `\`${NAME} init\` in the project folder`)
  const err = existsSync(join(home, 'projects.json')) ? validate() : `no ${join(home, 'projects.json')}`
  check('config is valid', !err, err ?? '')
  if (remote.length) check('coder on PATH (Coder workspaces are mapped)', have('coder'), 'install the Coder CLI and `coder login`, or make them local with `skel local add`')
  for (const [ws, repo] of Object.entries(locals))
    check(`local ${ws}: ${repo} is a git clone`, existsSync(join(String(repo), '.git')), `\`${NAME} local add ${ws} <path>\``)
  if (Object.keys(locals).length) check('dtach on PATH (local agent sessions)', have('dtach'), `\`${NAME} local add\` installs it (or \`brew install dtach\`)`)
  if (have('coder') && remote.length) check('coder is logged in', spawnSync('coder', ['whoami'], { stdio: 'ignore' }).status === 0, '`coder login <url>`')
  if (have('docker')) check('sandbox image orch-sandbox', spawnSync('docker', ['image', 'inspect', 'orch-sandbox'], { stdio: 'ignore' }).status === 0, '`skel install` builds it')
  if (have('coder')) {
    // Agent sessions reach Delta only when Delta is signed in inside the workspace; otherwise no thread appears.
    for (const ws of remote) {
      const r = spawnSync('coder', ['ssh', ws, '--', 'd=$(command -v delta || echo ~/.local/bin/delta); [ -x "$d" ] || { echo no-delta; exit 0; }; "$d" auth status'], { encoding: 'utf8' })
      const out = `${r.stdout}${r.stderr}`
      if (out.includes('no-delta')) continue
      if (!/Signed in|Not signed in/.test(out)) check(`workspace ${ws} reachable`, false, `\`coder start ${ws}\``)
      else check(`Delta signed in on ${ws} (agent threads)`, !out.includes('Not signed in'), `\`coder ssh ${ws} -t -- ~/.local/bin/delta auth login\``)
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
  if (sub === 'remove') { delete data.local?.[ws]; writeJson(file, data); return console.log(`${ws} is no longer local`) }
  if (sub !== 'add' || !path) die('local add <name> <repo path>')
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
  })
  console.log(`done. Map a tracker project to it: \`${NAME} config set projects.projects.<Project> ${ws}\``)
}

function workspace() {
  const [sub, ws] = args
  if (sub !== 'setup' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(ws ?? '')) die('workspace setup <workspace>')
  step(`install the agent scripts into ${ws}`, () => {
    const tar = spawnSync('tar', ['-C', dirname(src('workspace', 'setup.sh')), '-c', '.'], { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, COPYFILE_DISABLE: '1' } })
    sh('coder', ['ssh', ws, '--', 'mkdir -p /tmp/skel && tar -C /tmp/skel -x && bash /tmp/skel/setup.sh'], { input: tar.stdout, stdio: ['pipe', 'inherit', 'inherit'] })
  })
}

function tracker() {
  if (args[0] !== 'key') die('tracker key')
  if (process.platform !== 'darwin') die('on Linux, export SKEL_LINEAR_API_KEY in the environment Claude Code (and so `skel code`) runs in')
  console.log('Paste the Linear personal API key when asked (it is not echoed, and goes only to the Keychain).')
  sh('security', ['add-generic-password', '-U', '-s', 'skel-linear-api-key', '-a', NAME, '-w'])
}

function describe() {
  const guide = readFileSync(src('docs', 'agent-guide.md'), 'utf8')
  const method = src('docs', 'method.md')
  if (!flags.has('--json')) return console.log(`${guide}\n## The method\n\nThe flow of a task: ${src('workflows', 'task.md')} (each step names the workflow to load). The method in pieces: ${src('references')}/ (contracts, branches, tester, gates, models, policy). The overview and the reasons: ${method}.`)
  const examples = Object.fromEntries(FILES.map((f) => [f, readJson(src('examples', NAME, `${f}.json`), {})]))
  console.log(JSON.stringify({ name: NAME, home, runtime: R, method, files: examples, commands: ['install', 'uninstall', 'init', 'config', 'sync', 'doctor', 'code', 'workspace setup', 'local add', 'local remove', 'tracker key', 'describe'] }, null, 2))
}

/** Code Mode: the snippet runs in the sandbox; `orch` calls (and the credentials) stay in this process tree. */
function code() {
  const r = spawnSync('node', [...nodeFlags, '--no-warnings', src('core', 'sandbox-run.ts'), ...rest], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}

const commands = { install, uninstall, init, config, sync, doctor, code, workspace, local: localCmd, tracker, describe }
if (!commands[cmd]) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//   ')).map((l) => l.slice(5)).join('\n'))
  process.exit(cmd === 'help' ? 0 : 1)
}
commands[cmd]()
