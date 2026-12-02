#!/usr/bin/env node
// PreToolUse hook (matcher Bash), installed by `skel install`: narrows Bash for skel's own subagents, which
// agent frontmatter cannot do per command. Claude Code puts agent_type in the hook input of a subagent's
// tool call; this denies, for
//   skel-gate    anything but the read-only door: `skel code --read` (heredoc with a quoted delimiter, -e, --types)
//   skel-runner  anything but `skel code` in those same forms
// Every other session and agent passes through untouched (no output, exit 0).
import { readFileSync } from 'node:fs'

const RULES = { 'skel-gate': { read: true }, 'skel-runner': { read: false } }

/** The command is exactly one `skel code` call: --types, -e '<js without quotes>', or a heredoc with a quoted delimiter. */
export function isDoor(command, readOnly) {
  if (typeof command !== 'string') return false
  const [first, ...rest] = command.replace(/\s+$/, '').split('\n')
  const m = first.match(/^\s*skel code( --read)?(?: (--types)| -e '([^']*)'| <<-?'([A-Za-z_]\w*)')?\s*$/)
  if (!m || (readOnly && !m[1])) return false
  const delim = m[4]
  if (!delim) return rest.length === 0
  // The body ends at the first line that is exactly the delimiter, and nothing may follow it.
  const end = rest.findIndex((l) => l === delim)
  return end >= 0 && end === rest.length - 1
}

if (process.argv[1]?.endsWith('guard.mjs')) {
  let input = {}
  try { input = JSON.parse(readFileSync(0, 'utf8') || '{}') } catch { process.exit(0) }
  // The plugin's own copy of an agent is named `skel:<agent>`; the installed one `<agent>`. Both are held.
  const rule = RULES[String(input.agent_type ?? '').replace(/^skel:/, '')]
  if (!rule || input.tool_name !== 'Bash') process.exit(0)
  if (isDoor(input.tool_input?.command, rule.read)) process.exit(0)
  const door = rule.read ? '`skel code --read`' : '`skel code`'
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `${input.agent_type} may run only ${door} in Bash: one call, the snippet in a heredoc with a quoted delimiter (<<'EOF'), -e '<js>', or --types.`,
    },
  }))
}
