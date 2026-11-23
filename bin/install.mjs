#!/usr/bin/env node
// skel installer, GSD-style: copies the orchestrator rules, agents, slash commands, MCP server and
// inbox hook into Claude Code. --local (default) installs into ./.claude of the current project,
// --global into ~/.claude. --dry-run prints every step and changes nothing. It never edits an
// existing CLAUDE.md beyond appending one import line (--local only).
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const NAME = 'skel' // the one place the name lives: commands /skel:*, MCP skel / skel-read, ~/.skel
const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const global = args.has('--global')
const dry = args.has('--dry-run')
const force = args.has('--force')

const claudeDir = global ? join(homedir(), '.claude') : resolve('.claude')
const base = global ? join(homedir(), `.${NAME}`) : resolve(`.${NAME}`)
const scope = global ? 'user' : 'project'
const nodeFlags = Number(process.versions.node.split('.')[0]) < 23 ? ['--experimental-strip-types'] : []

const step = (what, fn) => { console.log(`${dry ? '[dry-run] ' : ''}${what}`); if (!dry) fn() }
const have = (cmd) => { try { execFileSync('which', [cmd], { stdio: 'ignore' }); return true } catch { return false } }
const sh = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: 'inherit', ...opts })
const readJson = (p, fallback) => existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback
const writeJson = (p, v) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(v, null, 2) + '\n') }
// Agents ship naming the MCP tools of our own setup; rename them to this install's MCP names.
const rename = (text) => text.replaceAll('mcp__orch-read__', `mcp__${NAME}-read__`).replaceAll('mcp__orch__', `mcp__${NAME}__`)

if (args.has('--help')) {
  console.log(`npx ${NAME} [--local | --global] [--dry-run] [--force] [--uninstall]`)
  process.exit(0)
}

console.log(`${NAME}: ${global ? 'global' : 'local'} install into ${claudeDir}, code in ${base}`)
for (const [cmd, why] of [['claude', 'Claude Code CLI'], ['coder', 'Coder CLI (backend)'], ['docker', 'sandbox for Code Mode'], ['git', 'git']])
  if (!have(cmd)) console.warn(`  missing: ${cmd} (${why})`)

if (args.has('--uninstall')) {
  step(`remove MCP servers ${NAME}, ${NAME}-read`, () => {
    for (const n of [NAME, `${NAME}-read`]) try { sh('claude', ['mcp', 'remove', n, '-s', scope], { stdio: 'ignore' }) } catch {}
  })
  step(`remove ${join(claudeDir, 'commands', NAME)}, ${join(claudeDir, NAME)}, skel agents and hook`, () => {
    rmSync(join(claudeDir, 'commands', NAME), { recursive: true, force: true })
    rmSync(join(claudeDir, NAME), { recursive: true, force: true })
    for (const a of readdirSync(join(PKG, 'agents'))) rmSync(join(claudeDir, 'agents', a), { force: true })
    const s = join(claudeDir, 'settings.json'), c = readJson(s, null)
    if (c?.hooks?.UserPromptSubmit) { c.hooks.UserPromptSubmit = c.hooks.UserPromptSubmit.filter((h) => !JSON.stringify(h).includes(`.${NAME}/mcp/inbox.ts`)); writeJson(s, c) }
  })
  console.log(`kept ${base} (config, sandbox). Remove it by hand when you are sure.`)
  process.exit(0)
}

step(`copy the MCP server to ${base}/mcp and install its dependencies`, () => {
  cpSync(join(PKG, 'mcp'), join(base, 'mcp'), { recursive: true, filter: (p) => !p.includes('node_modules') })
  sh('npm', ['install', '--silent', '--no-audit', '--no-fund'], { cwd: join(base, 'mcp') })
})
if (have('docker')) step('build the sandbox image orch-sandbox', () => sh('docker', ['build', '-q', '-t', 'orch-sandbox', join(base, 'mcp')], { stdio: 'ignore' }))

const config = join(base, 'config.json')
if (!existsSync(config)) step(`write ${config} from the example (edit it: your projects and repos)`, () => cpSync(join(PKG, 'config.example.json'), config))

for (const a of readdirSync(join(PKG, 'agents'))) {
  const dest = join(claudeDir, 'agents', a), text = rename(readFileSync(join(PKG, 'agents', a), 'utf8'))
  if (existsSync(dest) && readFileSync(dest, 'utf8') !== text && !force) { console.log(`  skip agent ${a}: a different one exists (use --force)`); continue }
  step(`agent ${a}`, () => { mkdirSync(dirname(dest), { recursive: true }); writeFileSync(dest, text) })
}

step(`slash commands /${NAME}:*`, () => cpSync(join(PKG, 'commands', NAME), join(claudeDir, 'commands', NAME), { recursive: true }))

const rules = join(claudeDir, NAME, 'ORCHESTRATOR.md')
step(`orchestrator rules ${rules}`, () => { mkdirSync(dirname(rules), { recursive: true }); cpSync(join(PKG, 'rules', 'ORCHESTRATOR.md'), rules) })
if (global) {
  console.log(`  add this line to ~/.claude/CLAUDE.md yourself to load the rules everywhere:\n    @${rules}`)
} else {
  const md = resolve('CLAUDE.md'), line = `@.claude/${NAME}/ORCHESTRATOR.md`
  const cur = existsSync(md) ? readFileSync(md, 'utf8') : ''
  if (!cur.includes(line)) step(`import the rules from ./CLAUDE.md (${line})`, () => writeFileSync(md, (cur ? cur.trimEnd() + '\n\n' : '') + line + '\n'))
}

const server = join(base, 'mcp', 'server.ts')
step(`MCP servers ${NAME} and ${NAME}-read (scope ${scope})`, () => {
  for (const [n, extra] of [[NAME, []], [`${NAME}-read`, ['-e', 'ORCH_READONLY=1']]]) {
    try { sh('claude', ['mcp', 'remove', n, '-s', scope], { stdio: 'ignore' }) } catch {}
    sh('claude', ['mcp', 'add', n, '-s', scope, '-e', `SKEL_CONFIG=${config}`, ...extra, '--', 'node', ...nodeFlags, server])
  }
})

step('settings: allow the two MCP tools, add the inbox hook', () => {
  const s = join(claudeDir, 'settings.json'), c = readJson(s, {})
  const allow = (c.permissions ??= {}).allow ??= []
  for (const t of [`mcp__${NAME}__code`, `mcp__${NAME}-read__code`]) if (!allow.includes(t)) allow.push(t)
  // Project-scope servers from .mcp.json wait for approval; the user ran this installer, so approve ours.
  if (!global) {
    const on = (c.enabledMcpjsonServers ??= [])
    for (const n of [NAME, `${NAME}-read`]) if (!on.includes(n)) on.push(n)
  }
  const ups = ((c.hooks ??= {}).UserPromptSubmit ??= [])
  const cmd = `SKEL_CONFIG=${config} node ${nodeFlags.join(' ')} ${join(base, 'mcp', 'inbox.ts')} hook`.replace(/ +/g, ' ')
  c.hooks.UserPromptSubmit = ups.filter((h) => !JSON.stringify(h).includes(`.${NAME}/mcp/inbox.ts`)).concat([{ hooks: [{ type: 'command', command: cmd, timeout: 30 }] }])
  writeJson(s, c)
})

console.log(`
done. Next:
  1. edit ${config}: your projects -> Coder workspaces -> repos
  2. set up each Coder workspace once: ${join(PKG, 'workspace', 'setup.sh')} (see docs/workflow.md)
  3. restart Claude Code here, then: /${NAME}:task <issue id or text>`)
