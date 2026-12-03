#!/usr/bin/env node
// PreToolUse hook (Edit|Write|MultiEdit|NotebookEdit) of a skel coding agent: a file edit outside the task's
// scope is denied. No LLM: the scope is ~/.agents/<ws>/<id>/scope.json, written by skel from what the user
// approved (the skeleton commit and PARTS, or the approved prompt's "Relevant files"). agent-run wires this
// in with --settings; AGENT_STATE_DIR names the agent. Any other session passes through.
// Bash is not parsed here (a shell can write a file in more ways than a pattern knows): skel.check fails on
// any changed file outside the scope, so a write through Bash is caught there.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** The test files skel-check lets a coder add (skel-check.cjs TEST_FILE; a test keeps the two in step). */
export const TEST_FILE = /(^|\/)__tests__\/|^tests?\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]*\.py$/
const FROZEN_SPEC = /^spec\/.+(?<!\.check\.ts)$/

/** Paths of an approved prompt's "Relevant files" bullet: the tokens in it that are paths, without :symbol or #anchor. */
export function relevantFiles(prompt) {
  const lines = String(prompt ?? '').split('\n')
  const at = lines.findIndex((l) => /^\s*(?:[-*]\s*|#+\s*)?(?:\*\*)?relevant files/i.test(l))
  if (at < 0) return []
  const indent = lines[at].match(/^\s*/)[0].length
  let end = at + 1
  while (end < lines.length && !/^#/.test(lines[end]) && (/^#/.test(lines[at]) || !(/^\s*[-*]\s/.test(lines[end]) && lines[end].match(/^\s*/)[0].length <= indent)) && (/^#/.test(lines[at]) || lines[end].trim())) end++
  const text = lines.slice(at, end).join('\n').replace(/^.*?relevant files(?:\s+and\s+modules)?/i, '').replace(/(?:and\s+)?the existing pattern to follow[\s\S]*$/i, '') // a pattern is read, not changed
  const tokens = text.match(/`[^`\n]+`|[^\s,;`]+/g) ?? []
  const out = tokens.map((t) => t.replace(/^[`(*]+|[`)*.,;:]+$/g, '').replace(/^\.\//, '').replace(/[#:].*$/, ''))
    .filter((t) => /^[A-Za-z0-9_.@([][A-Za-z0-9_./@()[\]*-]*$/.test(t) && !t.split('/').includes('..') && !t.startsWith('/') && (t.includes('/') || /\.[a-z]{1,5}$/i.test(t)))
  return [...new Set(out)]
}

/** Whether a repo-relative file is one of the scope's entries: a file, a folder (with or without `/`), or a `*` pattern. */
export function covers(entries, file) {
  return entries.some((e) => {
    if (e.includes('*')) {
      const re = e.split(/(\*\*\/?|\*)/).map((p) => p === '*' ? '[^/]*' : p.startsWith('**') ? '(?:.*/)?' : p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('')
      return new RegExp(`^${re}$`).test(file) || (e.endsWith('**') && file.startsWith(e.slice(0, -2)))
    }
    const d = e.replace(/\/$/, '')
    return file === d || file.startsWith(`${d}/`)
  })
}

/**
 * Why an agent may not edit this repo-relative file, or null. scope: { role, files: string[] | null, frozen }.
 * files null = no approved list (the skeleton agent: skel-check holds it to spec/ and region files).
 */
export function outOfScope(scope, file) {
  if (file === '.git' || file.startsWith('.git/') || file.startsWith('.claude/') || file.startsWith('.skel/')) return `${file} is not part of the task`
  if (scope.role === 'skeleton') return null
  if (covers(scope.frozen ?? [], file)) return `${file} is the tester's: it stays as written`
  if (scope.role === 'tester') return TEST_FILE.test(file) || covers(scope.files ?? [], file) && TEST_FILE.test(file) ? null : `${file} is not a test file: the tester writes tests only`
  if (scope.from === 'skeleton' && FROZEN_SPEC.test(file)) return `${file}: spec/ is the approved skeleton and is frozen`
  if (scope.from === 'skeleton' && file.startsWith('spec/')) return null // new *.check.ts
  if (TEST_FILE.test(file)) return null // which of them may change is skel-check's (tests-existing-changed)
  if (!scope.files || covers(scope.files, file)) return null
  return `${file} is outside the task's scope (${scope.files.slice(0, 12).join(', ')}${scope.files.length > 12 ? ', …' : ''})`
}

/** The agent's own files in its state folder that it may write. */
const OWN = /^(?:summary\.md|public\.md|question\.md|ack-[\w-]+|verify\/.+)$/
const real = (p) => { // of the nearest folder that exists: a new file has no realpath of its own
  let d = p, rest = []
  while (!existsSync(d) && dirname(d) !== d) { rest.unshift(basename(d)); d = dirname(d) }
  try { return join(realpathSync(d), ...rest) } catch { return p }
}
const inside = (root, p) => { const r = relative(real(root), real(p)); return r !== '' && r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r) ? r.split(sep).join('/') : null }

/** The verdict on one hook input: a reason to deny, or null. */
export function judge(input, stateDir, scope) {
  const target = input.tool_input?.file_path ?? input.tool_input?.notebook_path
  if (typeof target !== 'string' || !target) return null
  const path = resolve(input.cwd ?? scope.dir, target)
  const own = inside(stateDir, path)
  if (own !== null) return OWN.test(own) ? null : `${own} in the agent's state folder is skel's`
  const file = inside(scope.dir, path)
  if (file === null && ['/tmp', tmpdir()].some((t) => inside(t, path) !== null)) return null // scratch files
  if (file === null) return `${path} is outside this task's worktree ${scope.dir}`
  return outOfScope(scope, file)
}

if (process.argv[1]?.endsWith('scope.mjs')) {
  const stateDir = process.env.AGENT_STATE_DIR
  const at = stateDir && join(stateDir, 'scope.json')
  if (!at || !existsSync(at)) process.exit(0) // not a skel agent, or one whose task has no scope
  let why
  try {
    const input = JSON.parse(readFileSync(0, 'utf8') || '{}')
    if (!['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(input.tool_name)) process.exit(0)
    why = judge(input, stateDir, JSON.parse(readFileSync(at, 'utf8')))
  } catch (e) { why = `skel could not read the task's scope (${e.message})` } // a broken scope file denies: it exists to limit
  if (why) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
    permissionDecisionReason: `${why}. The scope is what the user approved. If the task cannot be done inside it, write question.md (kind: question) naming the file and why, and stop; do not work around it with Bash: skel.check fails on any file outside the scope.` } }))
}
