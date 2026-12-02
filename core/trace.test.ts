// core/trace.mjs: the hook writes one line per event, spans pair tool calls by tool_use_id, OTLP keeps the
// parent link and Claude Code's span names.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
// @ts-ignore plain JS module
import { otlp, record, render, spans } from './trace.mjs'

const TRACE = new URL('./trace.mjs', import.meta.url).pathname
const base = { session_id: 's1', prompt_id: 'p1', cwd: '/x' }
const at = (s: number) => new Date(Date.UTC(2026, 11, 2, 10, 0, s))
const session = [
  record({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'да, делай' }, at(0)),
  record({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'u1', tool_input: { command: 'npm test' } }, at(1)),
  record({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'u1', duration_ms: 900 }, at(2)),
  record({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_use_id: 'u2', agent_id: 'a1', agent_type: 'skel-runner', tool_input: { file_path: 'src/a.ts' } }, at(3)),
  record({ ...base, hook_event_name: 'PostToolUseFailure', tool_name: 'Edit', tool_use_id: 'u2', error: 'stale file' }, at(4)),
  record({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'u3', tool_input: { command: 'rm -rf /' } }, at(5)),
  record({ ...base, hook_event_name: 'Stop' }, at(6)),
]

test('spans: ok, failed, and a call that never finished (denied)', () => {
  const ss = spans(session)
  assert.deepEqual(ss.map((s: any) => [s.kind, s.tool, s.status]), [
    ['interaction', undefined, undefined], ['tool', 'Bash', 'ok'], ['tool', 'Edit', 'error'], ['tool', 'Bash', 'open'],
  ])
  assert.equal(ss[0].text, 'да, делай')
  assert.match(render(session), /1 prompts, 3 tool calls: 1 ok, 1 failed, 1 not finished/)
})

test('otlp: tool spans are children of their prompt, named as Claude Code names them', () => {
  const s = otlp(session).resourceSpans[0].scopeSpans[0].spans
  const root = s.find((x: any) => x.name === 'claude_code.interaction')
  const tools = s.filter((x: any) => x.name === 'claude_code.tool')
  assert.equal(tools.length, 3)
  for (const t of tools) { assert.equal(t.parentSpanId, root.spanId); assert.equal(t.traceId, root.traceId) }
  assert.ok(tools[1].attributes.some((a: any) => a.key === 'agent.type' && a.value.stringValue === 'skel-runner'))
})

test('hook: writes one line into <project>/.skel/trace, git-ignored, prints nothing, never fails', () => {
  const project = mkdtempSync(join(tmpdir(), 'skel-trace-'))
  const run = (input: string) => spawnSync('node', [TRACE, 'hook'], { input, env: { ...process.env, CLAUDE_PROJECT_DIR: project }, encoding: 'utf8' })
  const ok = run(JSON.stringify({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_use_id: 'u9', tool_input: { file_path: 'a' } }))
  assert.equal(ok.status, 0); assert.equal(ok.stdout, '')
  const bad = run('not json')
  assert.equal(bad.status, 0); assert.equal(bad.stdout, '')
  const line = JSON.parse(readFileSync(join(project, '.skel/trace/s1.jsonl'), 'utf8').trim())
  assert.equal(line.in, 'a')
  assert.equal(readFileSync(join(project, '.skel/trace/.gitignore'), 'utf8'), '*\n')
})
