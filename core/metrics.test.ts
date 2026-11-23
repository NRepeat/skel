// The records behind lessons and metrics (gates.jsonl), the lessons injected into agent texts, and the
// metrics report. Pure aggregation is tested on hand-made records; the wiring through a local workspace.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

// A scratch HOME: ~/.skel/machine.json (trust) and agent folders never touch the real one.
process.env.HOME = mkdtempSync(join(tmpdir(), 'skel-test-home-'))
const { skel, trustProject } = await import('./api.ts')

/** A project config with one local workspace 'fx', trusted; SKEL_HOME points at it until the test ends. */
async function project() {
  const d = mkdtempSync(join(tmpdir(), 'skel-metrics-'))
  writeFileSync(join(d, 'projects.json'), JSON.stringify({ projects: {}, repos: {}, local: { fx: join(process.env.HOME!, 'repo') } }))
  process.env.SKEL_HOME = d
  await trustProject(d)
  return { d, records: (id: string) => readFileSync(join(d, 'tasks', id, 'gates.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) }
}

test('records: gate rounds carry rule ids, role, model and the check verdict; a rework after a passed gate is an escape, once', async () => {
  const { records } = await project()
  try {
    await skel.state({ id: 'A-1', set: { project: 'Shop', workspace: 'fx', model: 'opus' } })
    await skel.recordGate({ id: 'A-1', stage: 'code', round: 1, critic: 'GO', gate: 'REWORK', notes: 'src/a.ts parse(): F-params (5 params); A4: fs in domain/' })
    const [g] = records('A-1')
    assert.equal(g.kind, 'gate')
    assert.deepEqual(g.rules, ['F-params', 'A4'])
    assert.deepEqual([g.role, g.model, g.effort, g.project, g.checkPassed], ['coder', 'opus', undefined, 'Shop', null])
    assert.deepEqual(g.judges, { critic: 'sonnet', gate: 'sonnet' })
    assert.ok(g.at)
    // The gate failed: a rework is ordinary, no escape (the agent is not running, so delivery itself fails).
    await assert.rejects(() => skel.rework({ workspace: 'fx', id: 'A-1', notes: 'fix parse' }), /not running/)
    assert.equal(records('A-1').filter((r) => r.kind === 'escape').length, 0)
    // The gate passed, then the user sends it back: one escape, however many reworks follow before the next round.
    await skel.recordGate({ id: 'A-1', stage: 'code', round: 2, critic: 'GO', gate: 'PASS' })
    for (let i = 0; i < 2; i++) await assert.rejects(() => skel.rework({ workspace: 'fx', id: 'A-1', notes: 'the total is wrong' }), /not running/)
    assert.deepEqual(records('A-1').filter((r) => r.kind === 'escape').map((r) => [r.stage, r.by, r.notes]), [['code', 'user', 'the total is wrong']])
    // The reviewer on a passed code gate (feedback), and the user on a passed skeleton gate (<id>-skeleton).
    await skel.recordGate({ id: 'A-1', stage: 'code', round: 3, critic: 'GO', gate: 'PASS' })
    mkdirSync(join(process.env.HOME!, '.agents-review', 'fx', 'A-1'), { recursive: true })
    writeFileSync(join(process.env.HOME!, '.agents-review', 'fx', 'A-1', 'review.md'), 'VERDICT: CHANGES\n1. no test for an empty cart')
    await assert.rejects(() => skel.feedback({ workspace: 'fx', id: 'A-1' }), /not running/)
    await skel.recordGate({ id: 'A-1', stage: 'skeleton', round: 1, critic: 'GO', gate: 'PASS' })
    await assert.rejects(() => skel.rework({ workspace: 'fx', id: 'A-1-skeleton', notes: 'split parse' }), /not running/)
    assert.deepEqual(records('A-1').filter((r) => r.kind === 'escape').map((r) => [r.stage, r.by, r.role]), [['code', 'user', 'coder'], ['code', 'reviewer', 'coder'], ['skeleton', 'user', 'skeleton']])
    // The rest by hand: a prompt the user rejected after its gate passed.
    assert.equal((await skel.escape({ id: 'A-1', stage: 'prompt' }) as any).role, 'orchestrator')
    await assert.rejects(() => skel.escape({ id: 'A-1', stage: 'deploy' }), /stage must be/)
    await assert.rejects(() => skel.escape({ id: 'A-1', stage: 'code', by: 'critic' }), /by must be/)
    await assert.rejects(() => skel.rework({ workspace: 'fx', id: 'A-1', notes: 'x', by: 'bot' }), /by must be/)
  } finally { delete process.env.SKEL_HOME }
})
