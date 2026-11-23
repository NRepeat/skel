#!/usr/bin/env node
// skel CLI. Installs the pipeline into Claude Code and manages its config, so a person or the
// orchestrator agent itself can set everything up. Run `skel describe` for the agent-facing guide.
//
//   skel install   [--global] [--dry-run] [--force]   rules, agents, commands, MCP, hook (default: ./.claude)
//   skel uninstall [--global]
//   skel init      [--global]                          create SKEL_HOME with the four config files
//   skel config    list | path | get <file>.<key> | set <file>.<key> <value>
//   skel sync                                          re-render the orchestrator's agents from agents.json
//   skel doctor                                        check tools, config, MCP and access
//   skel workspace setup <workspace>                   install the agent scripts into a Coder workspace
//   skel local add <name> <repo path>                  develop a repo on THIS machine (no Coder): map + install
//   skel local remove <name>                           stop treating <name> as local
//   skel tracker key                                   store the Linear API key in the macOS Keychain
//   skel describe  [--json]                            the guide an agent reads to operate skel
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const NAME = 'skel' // the one place the name lives: commands /skel:*, MCP skel / skel-read, ~/.skel
const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['projects', 'agents', 'tracker', 'policy']
const [cmd = 'help', ...rest] = process.argv.slice(2)
const flags = new Set(rest.filter((a) => a.startsWith('--')))
const args = rest.filter((a) => !a.startsWith('--'))
const global = flags.has('--global')
const dry = flags.has('--dry-run')

const claudeDir = global ? join(homedir(), '.claude') : resolve('.claude')
const home = process.env.SKEL_HOME ?? (global ? join(homedir(), `.${NAME}`) : existsSync(resolve(`.${NAME}`)) || cmd === 'install' || cmd === 'init' ? resolve(`.${NAME}`) : join(homedir(), `.${NAME}`))
const scope = global ? 'user' : 'project'
const nodeFlags = Number(process.versions.node.split('.')[0]) < 23 ? ['--experimental-strip-types'] : []

const step = (what, fn) => { console.log(`${dry ? '[dry-run] ' : ''}${what}`); if (!dry) fn() }
const have = (c) => spawnSync('which', [c], { stdio: 'ignore' }).status === 0
const sh = (c, argv, opts = {}) => execFileSync(c, argv, { stdio: 'inherit', ...opts })
const readJson = (p, fallback) => existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback
const writeJson = (p, v) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(v, null, 2) + '\n') }
const die = (m) => { console.error(`${NAME}: ${m}`); process.exit(1) }
// Files skel renders carry this mark, so sync/uninstall never touch a user's own agent of the same name.
const MARK = `<!-- managed by ${NAME}: edit agents.json or ${NAME === 'skel' ? 'SKEL_HOME' : 'the home'}/prompts, then \`${NAME} sync\` -->`
const isOurs = (p) => { const t = readFileSync(p, 'utf8'); return t.includes(`managed by ${NAME}`) || t.includes(`mcp__${NAME}`) }

/** Validate the whole config the way the MCP server will read it (same code, run once). */
function validate() {
  const r = spawnSync('node', [...nodeFlags, '--no-warnings', '-e', `import(${JSON.stringify(join(PKG, 'mcp', 'orch.ts'))}).then(m => m.loadConfig()).then(() => process.exit(0), e => { console.error(e.message); process.exit(1) })`],
    { env: { ...process.env, SKEL_HOME: home }, encoding: 'utf8' })
  return r.status === 0 ? null : (r.stderr || r.stdout).trim()
}

function init() {
  for (const f of FILES) {
    const p = join(home, `${f}.json`)
    if (!existsSync(p)) step(`write ${p}`, () => { mkdirSync(home, { recursive: true }); cpSync(join(PKG, 'examples', NAME, `${f}.json`), p) })
  }
  const prompts = join(home, 'prompts')
  if (!existsSync(prompts)) step(`create ${prompts}/ (optional <role>.md files add instructions to a role)`, () => mkdirSync(prompts, { recursive: true }))
}

/** Render the orchestrator's agents from the package templates plus agents.json (model, prompt). */
function sync() {
  const agents = readJson(join(home, 'agents.json'), {})
  const roleOf = { 'critic.md': 'critic', 'gate-reviewer.md': 'gate', 'task-runner.md': null }
  for (const file of readdirSync(join(PKG, 'agents'))) {
    let text = readFileSync(join(PKG, 'agents', file), 'utf8')
      .replaceAll('mcp__orch-read__', `mcp__${NAME}-read__`).replaceAll('mcp__orch__', `mcp__${NAME}__`)
    const role = roleOf[file]
    const conf = role ? agents[role] ?? {} : {}
    if (conf.model) text = /^model:.*$/m.test(text) ? text.replace(/^model:.*$/m, `model: ${conf.model}`) : text.replace(/^---\n([\s\S]*?)\n---/, `---\n$1\nmodel: ${conf.model}\n---`)
    const promptFile = role && join(home, 'prompts', `${role}.md`)
    const extra = [conf.prompt, promptFile && existsSync(promptFile) ? readFileSync(promptFile, 'utf8') : null].filter(Boolean).join('\n\n').trim()
    if (extra) text += `\n## Project instructions (from the user's skel config)\n\n${extra}\n`
    const dest = join(claudeDir, 'agents', file)
    text += `\n${MARK}\n`
    if (existsSync(dest) && !isOurs(dest) && !flags.has('--force')) { console.log(`  skip ${dest}: not a skel agent (use --force)`); continue }
    step(`agent ${file}${conf.model ? ` (model ${conf.model})` : ''}${extra ? ' + project instructions' : ''}`, () => { mkdirSync(dirname(dest), { recursive: true }); writeFileSync(dest, text) })
  }
}

function install() {
  console.log(`${NAME}: ${global ? 'global' : 'local'} install into ${claudeDir}, code and config in ${home}`)
  for (const [c, why] of [['claude', 'Claude Code CLI'], ['coder', 'Coder CLI (backend)'], ['docker', 'sandbox for Code Mode'], ['git', 'git']])
    if (!have(c)) console.warn(`  missing: ${c} (${why})`)
  step(`copy the MCP server to ${home}/mcp and install its dependencies`, () => {
    cpSync(join(PKG, 'mcp'), join(home, 'mcp'), { recursive: true, filter: (p) => !p.includes('node_modules') })
    sh('npm', ['install', '--silent', '--no-audit', '--no-fund'], { cwd: join(home, 'mcp') })
  })
  if (have('docker')) step('build the sandbox image orch-sandbox', () => sh('docker', ['build', '-q', '-t', 'orch-sandbox', join(home, 'mcp')], { stdio: 'ignore' }))
  init()
  sync()
  step(`slash commands /${NAME}:*`, () => cpSync(join(PKG, 'commands', NAME), join(claudeDir, 'commands', NAME), { recursive: true }))
  const rules = join(claudeDir, NAME, 'ORCHESTRATOR.md')
  step(`orchestrator rules ${rules}`, () => { mkdirSync(dirname(rules), { recursive: true }); cpSync(join(PKG, 'rules', 'ORCHESTRATOR.md'), rules) })
  if (global) console.log(`  add this line to ~/.claude/CLAUDE.md yourself to load the rules everywhere:\n    @${rules}`)
  else {
    const md = resolve('CLAUDE.md'), line = `@.claude/${NAME}/ORCHESTRATOR.md`
    const cur = existsSync(md) ? readFileSync(md, 'utf8') : ''
    if (!cur.includes(line)) step(`import the rules from ./CLAUDE.md (${line})`, () => writeFileSync(md, (cur ? cur.trimEnd() + '\n\n' : '') + line + '\n'))
  }
  const server = join(home, 'mcp', 'server.ts')
  step(`MCP servers ${NAME} and ${NAME}-read (scope ${scope})`, () => {
    for (const [n, extra] of [[NAME, []], [`${NAME}-read`, ['-e', 'ORCH_READONLY=1']]]) {
      spawnSync('claude', ['mcp', 'remove', n, '-s', scope], { stdio: 'ignore' })
      sh('claude', ['mcp', 'add', n, '-s', scope, '-e', `SKEL_HOME=${home}`, ...extra, '--', 'node', ...nodeFlags, server])
    }
  })
  step('settings: allow the MCP tools, add the inbox hook', () => {
    const s = join(claudeDir, 'settings.json'), c = readJson(s, {})
    const allow = (c.permissions ??= {}).allow ??= []
    for (const t of [`mcp__${NAME}__code`, `mcp__${NAME}-read__code`, `Bash(${NAME} *)`]) if (!allow.includes(t)) allow.push(t)
    if (!global) { const on = (c.enabledMcpjsonServers ??= []); for (const n of [NAME, `${NAME}-read`]) if (!on.includes(n)) on.push(n) }
    const hook = `SKEL_HOME=${home} node ${nodeFlags.join(' ')} ${join(home, 'mcp', 'inbox.ts')} hook`.replace(/ +/g, ' ')
    c.hooks ??= {}
    c.hooks.UserPromptSubmit = (c.hooks.UserPromptSubmit ?? []).filter((h) => !JSON.stringify(h).includes('/mcp/inbox.ts')).concat([{ hooks: [{ type: 'command', command: hook, timeout: 30 }] }])
    writeJson(s, c)
  })
  console.log(`\ndone. Next: restart Claude Code here and run /${NAME}:setup — the orchestrator walks you through the config as a checklist (where code runs, projects, tracker, agents, policy), then /${NAME}:task.`)
}

function uninstall() {
  step(`remove MCP servers ${NAME}, ${NAME}-read`, () => { for (const n of [NAME, `${NAME}-read`]) spawnSync('claude', ['mcp', 'remove', n, '-s', scope], { stdio: 'ignore' }) })
  step(`remove commands, rules, skel agents and the hook from ${claudeDir}`, () => {
    rmSync(join(claudeDir, 'commands', NAME), { recursive: true, force: true })
    rmSync(join(claudeDir, NAME), { recursive: true, force: true })
    for (const a of readdirSync(join(PKG, 'agents'))) { const p = join(claudeDir, 'agents', a); if (existsSync(p) && isOurs(p)) rmSync(p) }
    const s = join(claudeDir, 'settings.json'), c = readJson(s, null)
    if (c?.hooks?.UserPromptSubmit) { c.hooks.UserPromptSubmit = c.hooks.UserPromptSubmit.filter((h) => !JSON.stringify(h).includes('/mcp/inbox.ts')); writeJson(s, c) }
  })
  console.log(`kept ${home} (your config). Delete it by hand when you are sure.`)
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
  const before = readFileSync(file, 'utf8')
  let o = data; for (const k of path.slice(0, -1)) o = (o[k] ??= {})
  o[path.at(-1)] = value
  writeJson(file, data)
  const err = validate()
  if (err) { writeFileSync(file, before); die(`refused, config unchanged: ${err}`) }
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
  if (remote.length) check('coder on PATH (Coder workspaces are mapped)', have('coder'), 'install the Coder CLI and `coder login`, or make them local with `skel local add`')
  for (const [ws, repo] of Object.entries(locals)) {
    check(`local ${ws}: ${repo} is a git clone`, existsSync(join(String(repo), '.git')), `\`${NAME} local add ${ws} <path>\``)
    check(`local ${ws}: agent scripts installed`, existsSync(join(home, 'bin', 'agent-run')), `\`${NAME} local add ${ws} ${repo}\``)
  }
  if (Object.keys(locals).length) check('dtach on PATH (local agent sessions)', have('dtach'), '`brew install dtach`')
  check(`config in ${home}`, existsSync(join(home, 'projects.json')), '`skel init`')
  const err = existsSync(join(home, 'projects.json')) ? validate() : 'missing'
  check('config is valid', !err, err ?? '')
  if (have('coder') && remote.length) check('coder is logged in', spawnSync('coder', ['whoami'], { stdio: 'ignore' }).status === 0, '`coder login <url>`')
  if (have('docker')) check('sandbox image orch-sandbox', spawnSync('docker', ['image', 'inspect', 'orch-sandbox'], { stdio: 'ignore' }).status === 0, '`skel install` builds it')
  if (have('claude')) check(`MCP server ${NAME} registered`, spawnSync('claude', ['mcp', 'get', NAME], { stdio: 'ignore' }).status === 0, '`skel install`')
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
  step(`install the agent scripts into ${join(home, 'bin')}`, () => sh('bash', [join(PKG, 'workspace', 'setup.sh')], { env: { ...process.env, SKEL_PREFIX: join(home, 'bin') } }))
  step(`map ${ws} -> ${repo} (local)`, () => {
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
    const tar = spawnSync('tar', ['-C', join(PKG, 'workspace'), '-c', '.'], { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, COPYFILE_DISABLE: '1' } })
    sh('coder', ['ssh', ws, '--', 'mkdir -p /tmp/skel && tar -C /tmp/skel -x && bash /tmp/skel/setup.sh'], { input: tar.stdout, stdio: ['pipe', 'inherit', 'inherit'] })
  })
}

function tracker() {
  if (args[0] !== 'key') die('tracker key')
  if (process.platform !== 'darwin') die('on Linux, export SKEL_LINEAR_API_KEY in the environment the MCP server runs in')
  console.log('Paste the Linear personal API key when asked (it is not echoed, and goes only to the Keychain).')
  sh('security', ['add-generic-password', '-U', '-s', 'skel-linear-api-key', '-a', NAME, '-w'])
}

function describe() {
  const guide = readFileSync(join(PKG, 'docs', 'agent-guide.md'), 'utf8')
  if (!flags.has('--json')) return console.log(guide)
  const examples = Object.fromEntries(FILES.map((f) => [f, readJson(join(PKG, 'examples', NAME, `${f}.json`), {})]))
  console.log(JSON.stringify({ name: NAME, home, files: examples, commands: ['install', 'uninstall', 'init', 'config', 'sync', 'doctor', 'workspace setup', 'tracker key', 'describe'] }, null, 2))
}

const commands = { install, uninstall, init, config, sync, doctor, workspace, local: localCmd, tracker, describe }
if (!commands[cmd]) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//   ')).map((l) => l.slice(5)).join('\n'))
  process.exit(cmd === 'help' ? 0 : 1)
}
commands[cmd]()
