// Agents' open questions for the orchestrator session (outside the sandbox; uses orch directly).
//   node inbox.ts hook   — UserPromptSubmit hook: prints open questions into the prompt context, so the
//                          orchestrator relays them in the thread.
//   node inbox.ts watch  — launchd on the Mac, every 2 min: writes the hook text to ~/.config/orch/inbox.txt
//                          (the Mac hook only cats it: a live scan costs ~3 s per prompt in every session) and
//                          shows a macOS notification once per NEW question. (`delta thread send` cannot push
//                          here: it only sends from a thread with a running agent turn.)
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { orch, skelHome } from './orch.ts'

type Question = { workspace: string; id: string; question: string }
// Installed globally, the hook runs in every project: outside a skel project, do nothing and do it fast.
if (process.argv[2] === 'hook' && !existsSync(join(skelHome(), 'projects.json'))) process.exit(0)
const questions = await (orch.inbox() as Promise<Question[]>).catch(() => [] as Question[])

const hookText = questions.map((q) => `Agent question — ${q.id} (workspace ${q.workspace}). Relay it to the user in the thread; send their answer with orch.answer({ workspace: '${q.workspace}', id: '${q.id}', text }):\n${q.question}\n`).join('\n')

if (process.argv[2] === 'hook') {
  if (hookText) console.log(hookText)
} else if (process.argv[2] === 'watch') {
  await writeFile(join(homedir(), '.config/orch/inbox.txt'), hookText)
  const file = join(homedir(), '.config/orch/inbox-seen.json')
  const seen: string[] = JSON.parse(await readFile(file, 'utf8').catch(() => '[]'))
  const key = (q: Question) => `${q.id}:${q.question.length}:${q.question.slice(0, 80)}`
  for (const q of questions.filter((q) => process.platform === 'darwin' && !seen.includes(key(q)))) {
    const line = q.question.split('\n').find((l) => l.trim() && !/^kind:/.test(l))?.trim() ?? ''
    // Values travel as osascript argv, never spliced into the script text.
    await promisify(execFile)('osascript', ['-e', 'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"\nend run',
      `${q.id} ждёт ответа`, line.slice(0, 200)])
    seen.push(key(q))
  }
  const open = new Set(questions.map(key))
  await writeFile(file, JSON.stringify(seen.filter((k) => open.has(k))))
} else {
  console.error('usage: node inbox.ts hook|watch')
  process.exit(2)
}
