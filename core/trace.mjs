#!/usr/bin/env node
// The model's trace: every hook event of a session, one JSON line each, in <project>/.skel/trace/<session>.jsonl.
// No collector, no Docker: the plugin's hooks write the file, `skel trace` reads it. OTLP is opt-in
// (`skel trace --otlp <endpoint>`), with the span names Claude Code's own telemetry uses
// (claude_code.interaction > claude_code.tool), joined to it by tool_use_id and prompt.id.
//
//   node trace.mjs hook                       hooks/hooks.json: stdin = the hook input; writes one line, prints nothing
//   skel trace [<session>] [--otlp <url>]     timeline of a session (default: the latest), or send it as OTLP/JSON
//
// The file is local and git-ignored; it holds the user's prompts word for word (they ground the "yes") and the
// first 300 characters of each tool input, which can include whatever a command line carried.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const CUT = 300
const cut = (s) => (typeof s === 'string' && s.length > CUT ? s.slice(0, CUT) + '…' : s)

/** What a tool call was about, short: the command, the file, the subagent, the skill. */
export function summarize(tool, input = {}) {
  if (!input || typeof input !== 'object') return undefined
  const v = input.command ?? input.file_path ?? input.notebook_path ?? input.pattern ?? input.url ?? input.skill ??
    (input.subagent_type || input.description ? `${input.subagent_type ?? ''} ${input.description ?? ''}`.trim() : undefined)
  return cut(v ?? (tool?.startsWith('mcp__') ? Object.keys(input).join(',') : undefined))
}

/** One hook input -> one trace line. Only what the timeline and the spans need; undefined fields drop out of JSON. */
export function record(h, now = new Date()) {
  const ev = h.hook_event_name
  return {
    t: now.toISOString(),
    ev,
    session: h.session_id,
    prompt: h.prompt_id,
    agent: h.agent_id,
    agent_type: h.agent_type,
    tool: h.tool_name,
    use: h.tool_use_id,
    ms: h.duration_ms,
    in: ev === 'PreToolUse' ? summarize(h.tool_name, h.tool_input) : undefined,
    text: ev === 'UserPromptSubmit' ? h.prompt : undefined, // word for word
    error: ev === 'PostToolUseFailure' ? cut(String(h.error ?? '')) : undefined,
    source: ev === 'SessionStart' ? h.source : undefined,
    transcript: ev === 'SessionStart' ? h.transcript_path : undefined, // memory units link to it
    reason: ev === 'SessionEnd' ? h.reason : undefined,
  }
}

export const traceDir = (project) => join(project, '.skel', 'trace')

function write(h) {
  // A skel coding agent's trace goes into its state folder (agent-run wires this hook in with SKEL_AGENT_HOOK=1),
  // where skel reads it; the plugin's own copy of the hook stays out of that session.
  const agent = process.env.AGENT_STATE_DIR
  if (agent && process.env.SKEL_AGENT_HOOK !== '1') return
  const dir = agent ? join(agent, 'trace') : traceDir(process.env.CLAUDE_PROJECT_DIR || h.cwd || process.cwd())
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, '.gitignore'), '*\n')
  }
  const id = String(h.session_id || 'unknown').replace(/[^\w.-]/g, '_')
  appendFileSync(join(dir, `${id}.jsonl`), JSON.stringify(record(h)) + '\n')
}

/**
 * Lines -> spans. A tool span opens at PreToolUse and closes at PostToolUse / PostToolUseFailure with the same
 * tool_use_id; one that never closes was denied, interrupted or is still running (status 'open'). An interaction
 * span runs from a UserPromptSubmit to the next Stop (or the next prompt).
 */
export function spans(lines) {
  const out = [], tools = new Map()
  let turn = null
  const close = (t) => { if (turn) { turn.end = t; out.push(turn); turn = null } }
  for (const l of lines) {
    if (l.ev === 'UserPromptSubmit') { close(l.t); turn = { kind: 'interaction', start: l.t, prompt: l.prompt, text: l.text, session: l.session } }
    else if (l.ev === 'Stop') close(l.t)
    else if (l.ev === 'PreToolUse' && l.use) tools.set(l.use, { kind: 'tool', start: l.t, tool: l.tool, use: l.use, in: l.in, agent: l.agent, agent_type: l.agent_type, prompt: l.prompt, session: l.session, status: 'open' })
    else if ((l.ev === 'PostToolUse' || l.ev === 'PostToolUseFailure') && tools.has(l.use)) {
      const s = tools.get(l.use); tools.delete(l.use)
      out.push({ ...s, end: l.t, ms: l.ms, status: l.ev === 'PostToolUse' ? 'ok' : 'error', error: l.error })
    }
  }
  close(undefined)
  out.push(...tools.values())
  return out.sort((a, b) => a.start.localeCompare(b.start))
}

/** The timeline a person reads: one line per prompt and per tool call, then the totals. */
export function render(lines) {
  const ss = spans(lines), rows = []
  for (const s of ss) {
    const at = s.start.slice(11, 19)
    if (s.kind === 'interaction') rows.push(`${at}  > ${(s.text ?? '').replace(/\s+/g, ' ').slice(0, 120)}`)
    else rows.push(`${at}    ${s.agent_type ? `[${s.agent_type}] ` : ''}${s.tool}  ${s.status}${s.ms != null ? ` ${s.ms}ms` : ''}  ${(s.in ?? '').replace(/\s+/g, ' ').slice(0, 100)}${s.error ? `  ! ${s.error.slice(0, 100)}` : ''}`)
  }
  const tools = ss.filter((s) => s.kind === 'tool')
  const by = (k) => tools.filter((s) => s.status === k).length
  rows.push('', `${ss.length - tools.length} prompts, ${tools.length} tool calls: ${by('ok')} ok, ${by('error')} failed, ${by('open')} not finished (denied, interrupted or running)`)
  return rows.join('\n')
}

const hex = (s, n) => createHash('sha256').update(String(s)).digest('hex').slice(0, n)
const nanos = (t) => (t ? String(BigInt(Date.parse(t)) * 1000000n) : undefined)
const attrs = (o) => Object.entries(o).filter(([, v]) => v != null).map(([key, v]) => ({ key, value: typeof v === 'number' ? { intValue: v } : { stringValue: String(v) } }))

/** Spans -> one OTLP/JSON ExportTraceServiceRequest. One trace per prompt; tool calls are children of their prompt. */
export function otlp(lines) {
  const otel = spans(lines).map((s) => {
    const trace = hex(`${s.session}:${s.prompt ?? 'none'}`, 32)
    const root = hex(`${trace}:root`, 16)
    const base = { traceId: trace, startTimeUnixNano: nanos(s.start), endTimeUnixNano: nanos(s.end ?? s.start), kind: 1 }
    if (s.kind === 'interaction') return { ...base, spanId: root, name: 'claude_code.interaction', attributes: attrs({ 'session.id': s.session, 'prompt.id': s.prompt }) }
    return {
      ...base, spanId: hex(s.use, 16), parentSpanId: root, name: 'claude_code.tool',
      status: { code: s.status === 'error' ? 2 : s.status === 'ok' ? 1 : 0, message: s.error },
      attributes: attrs({ 'session.id': s.session, 'prompt.id': s.prompt, tool_name: s.tool, tool_use_id: s.use, 'agent.id': s.agent, 'agent.type': s.agent_type, 'skel.status': s.status, 'skel.input': s.in }),
    }
  })
  return { resourceSpans: [{ resource: { attributes: attrs({ 'service.name': 'skel' }) }, scopeSpans: [{ scope: { name: 'skel.trace' }, spans: otel }] }] }
}

const read = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })

/** `skel trace [<session>] [--otlp <url>]`, from the project folder. */
export async function cli(argv, project = process.cwd()) {
  const dir = traceDir(project)
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.jsonl')) : []
  if (!files.length) return console.log(`no trace yet in ${dir} (the plugin's hooks write it)`)
  const url = argv.includes('--otlp') ? argv[argv.indexOf('--otlp') + 1] : undefined
  const want = argv.find((a) => !a.startsWith('--') && a !== url)
  const file = want ? files.find((f) => f.startsWith(want)) : files.sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs)[0]
  if (!file) return console.log(`no session ${want} in ${dir}; sessions: ${files.map((f) => f.slice(0, -6)).join(', ')}`)
  const lines = read(join(dir, file))
  if (!url) return console.log(`${file.slice(0, -6)}\n${render(lines)}`)
  const r = await fetch(url.replace(/\/$/, '') + (url.endsWith('/v1/traces') ? '' : '/v1/traces'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(otlp(lines)) })
  console.log(`${r.status} ${r.statusText}: ${spans(lines).length} spans of ${file.slice(0, -6)} sent to ${url}`)
  if (!r.ok) process.exitCode = 1
}

if (process.argv[1]?.endsWith('trace.mjs')) {
  if (process.argv[2] === 'hook') {
    // A hook must never break the session: any failure is swallowed, nothing is printed, exit 0.
    try { write(JSON.parse(readFileSync(0, 'utf8') || '{}')) } catch {}
  } else await cli(process.argv.slice(2))
}
