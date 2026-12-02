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

// Two tasks: A-1's skeleton broke F-params twice on parseOrder and A4 once, its code gate named A4; B-2 hit A4 twice.
const at = (h: number) => `2026-11-0${h < 24 ? 2 : 9}T${String(h % 24).padStart(2, '0')}:00:00.000Z`
const RECORDS = [
  { at: at(10), kind: 'check', task: 'A-1', stage: 'skeleton', role: 'skeleton', model: 'opus', project: 'Shop', passed: false,
    failures: [{ component: 'src/order.ts:parseOrder', rule: 'F-params' }, { component: 'src/order.ts:parseOrder', rule: 'F-params' }] },
  { at: at(11), kind: 'check', task: 'A-1', stage: 'skeleton', role: 'skeleton', model: 'opus', project: 'Shop', passed: false,
    failures: [{ component: 'src/order.ts:parseOrder', rule: 'F-params' }, { component: 'src/domain/cart.ts:load', rule: 'A4' }] },
  { at: at(12), kind: 'check', task: 'A-1', stage: 'skeleton', role: 'skeleton', model: 'opus', project: 'Shop', passed: true, failures: [] },
  { at: at(13), kind: 'gate', task: 'A-1', stage: 'skeleton', round: 1, role: 'skeleton', model: 'opus', project: 'Shop', critic: 'GO', gate: 'PASS', passed: true, rules: [], checkPassed: true },
  { at: at(14), kind: 'check', task: 'A-1', stage: 'code', role: 'coder', model: 'sonnet', project: 'Shop', passed: true, failures: [], ms: 1200 },
  { at: at(15), kind: 'gate', task: 'A-1', stage: 'code', round: 1, role: 'coder', model: 'sonnet', project: 'Shop', critic: 'GO', gate: 'REWORK', passed: false, rules: ['A4'], checkPassed: true },
  { at: at(16), kind: 'gate', task: 'A-1', stage: 'code', round: 2, role: 'coder', model: 'sonnet', project: 'Shop', critic: 'GO', gate: 'PASS', passed: true, rules: [], checkPassed: true },
  { at: at(17), kind: 'escape', task: 'A-1', stage: 'code', by: 'reviewer', role: 'coder', project: 'Shop' },
  { at: at(30), kind: 'check', task: 'B-2', stage: 'code', role: 'coder', model: 'haiku', project: 'Ops', passed: false, failures: [{ component: 'src/domain/pay.ts:charge', rule: 'A4' }], exhausted: ['src/domain/pay.ts:charge'], ms: 800 },
  { at: at(31), kind: 'gate', task: 'B-2', stage: 'code', round: 1, role: 'coder', model: 'haiku', project: 'Ops', critic: 'REVISE', gate: 'PASS', passed: false, rules: ['A4'], checkPassed: false },
  { at: at(32), kind: 'gate', task: 'B-2', stage: 'code', round: 3, role: 'coder', model: 'haiku', project: 'Ops', critic: 'REVISE', gate: 'PASS', passed: false, rules: [], checkPassed: false },
] as any[]

test('lessons: per rule and component in a task, per rule across tasks, by role, at most 5 lines; escapes and passes are no lessons', async () => {
  const { lessonLines, ruleIds } = await import('./metrics.ts')
  const a1 = RECORDS.filter((r) => r.task === 'A-1')
  assert.deepEqual(lessonLines(a1, { scope: 'task' }), [
    'F-params failed 2 times on src/order.ts:parseOrder (skeleton check)',
    'A4 (I/O in domain/) failed 1 time (code gate)',
    'A4 (I/O in domain/) failed 1 time on src/domain/cart.ts:load (skeleton check)',
  ])
  assert.deepEqual(lessonLines(a1, { scope: 'task', role: 'coder' }), ['A4 (I/O in domain/) failed 1 time (code gate)'])
  assert.deepEqual(lessonLines(RECORDS, { scope: 'project' }), [
    'A4 (I/O in domain/) is the most common failure: 4 times in 2 tasks, skeleton/coder; most on src/domain/pay.ts:charge',
    'F-params: 2 times in 1 task, skeleton; most on src/order.ts:parseOrder',
  ])
  assert.equal(lessonLines(RECORDS, { scope: 'project', limit: 1 }).length, 1)
  const many = Array.from({ length: 9 }, (_, i) => ({ ...RECORDS[0], failures: [{ component: `c${i}`, rule: 'F-flag' }] }))
  assert.equal(lessonLines(many, { scope: 'task' }).length, 5)
  assert.deepEqual(ruleIds('parse(): F-params; F-iface1 and A4, A9, F-x1 again F-params; FA4'), ['F-params', 'F-iface1', 'A4', 'F-x1'])
})

test('skel.lessons reads the records of the task, the session or the project; both doors', async () => {
  const { d } = await project()
  const { skelRead } = await import('./api.ts')
  try {
    for (const task of ['A-1', 'B-2']) {
      mkdirSync(join(d, 'tasks', task), { recursive: true })
      writeFileSync(join(d, 'tasks', task, 'gates.jsonl'), RECORDS.filter((r) => r.task === task).map((r) => JSON.stringify({ ...r, task: undefined })).join('\n') + '\n{not json\n')
    }
    // A line from before kind existed is a gate round.
    writeFileSync(join(d, 'tasks', 'B-2', 'gates.jsonl'), JSON.stringify({ at: at(33), stage: 'code', round: 2, passed: false, rules: ['F-flag'], role: 'coder' }) + '\n', { flag: 'a' })
    assert.equal((await skel.lessons({ scope: 'task', id: 'A-1' }) as string[])[0], 'F-params failed 2 times on src/order.ts:parseOrder (skeleton check)')
    assert.deepEqual(await skelRead.lessons({ scope: 'task', id: 'B-2', role: 'coder' }), [
      'F-flag failed 1 time (code gate)', 'A4 (I/O in domain/) failed 1 time (code gate)', 'A4 (I/O in domain/) failed 1 time on src/domain/pay.ts:charge (code check)'])
    // session: since the given start; B-2's records are a week after A-1's.
    assert.deepEqual(await skel.lessons({ scope: 'session', since: '2026-11-09T00:00:00Z' }), [
      'A4 (I/O in domain/) is the most common failure: 2 times in 1 task, coder; most on src/domain/pay.ts:charge', 'F-flag: 1 time in 1 task, coder'])
    assert.deepEqual(await skel.lessons({ scope: 'session' }), [], 'default: since local midnight today')
    assert.match((await skel.lessons({ scope: 'project' }) as string[])[0], /^A4 .* 4 times in 2 tasks/)
    for (const [input, message] of [[{ scope: 'week' }, /scope must be/], [{ scope: 'task' }, /invalid id/], [{ scope: 'project', role: 'pm' }, /role must be/],
      [{ scope: 'project', limit: 6 }, /limit must be/], [{ scope: 'session', since: 'yesterday' }, /since must be/]] as const)
      await assert.rejects(() => skel.lessons(input), message)
  } finally { delete process.env.SKEL_HOME }
})

test('lessons are injected: a rework gets the rules its agent already broke, a new agent the task\'s, a new task the project\'s top 3', async () => {
  const { d } = await project()
  const { reworkText, startLessons } = await import('./api.ts')
  const { chmodSync } = await import('node:fs')
  const bin = join(process.env.HOME!, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'agent-run'), '#!/bin/sh\ncat > "$HOME/agent-task.txt"\necho started\n')
  chmodSync(join(bin, 'agent-run'), 0o755)
  const PATH = process.env.PATH
  process.env.PATH = `${bin}:${PATH}`
  try {
    await skel.state({ id: 'A-1', set: { phase: 'coding' } })
    for (const task of ['A-1', 'B-2']) {
      mkdirSync(join(d, 'tasks', task), { recursive: true })
      writeFileSync(join(d, 'tasks', task, 'gates.jsonl'), RECORDS.filter((r) => r.task === task).map((r) => JSON.stringify(r)).join('\n') + '\n')
    }
    const sk = await reworkText('A-1-skeleton', 'split parseOrder')
    assert.match(sk, /<situation>\n# Rework requested\n\n<notes>\nsplit parseOrder\n<\/notes>\n\n## You already broke these rules in this task\n/)
    assert.match(sk, /- F-params failed 2 times on src\/order\.ts:parseOrder \(skeleton check\)/)
    assert.doesNotMatch(sk, /code gate/, 'only the skeleton\'s own failures')
    assert.match(sk, /never copy these lines into summary\.md, public\.md, commit messages or the PR/)
    assert.match(sk, /skel\.lessons\(\{ scope: "task", id: "A-1" \}\)' \| skel code --read/)
    assert.match(await reworkText('A-1', 'x'), /You already broke[\s\S]*- A4 \(I\/O in domain\/\) failed 1 time \(code gate\)[\s\S]*## Verification \(mandatory/)
    assert.doesNotMatch(await reworkText('A-1-tests', 'x'), /You already broke/, 'the tester broke nothing yet')
    // A new agent of the task sees everything the task tripped on, the skeleton's too.
    assert.match(await startLessons('A-1-tests'), /What this task tripped on so far[\s\S]*F-params failed 2 times/)
    assert.match(await startLessons('N-1-skeleton'), /^\n## Most common failures in this project\n[\s\S]*- A4 \(I\/O in domain\/\) is the most common failure/)
    // Wired into run(): whatever starts the agent (skeleton, approve, part, tests) goes through it.
    assert.equal(await skel.run({ workspace: 'fx', id: 'A-1-tests', task: 'write the tests', role: 'tester' }), 'started')
    const sent = readFileSync(join(process.env.HOME!, 'agent-task.txt'), 'utf8')
    assert.match(sent, /<task>\nwrite the tests\n<\/task>\n[\s\S]*## What this task tripped on so far\n[\s\S]*F-params failed 2 times[\s\S]*<question>\nQuestions and access/)
    rmTasks(d)
    assert.equal(await startLessons('A-1'), '', 'no records anywhere: nothing added')
  } finally { process.env.PATH = PATH; delete process.env.SKEL_HOME }
})
test('metrics: rules by project, model and stage; first pass, rounds and to-the-user per stage; roles; script vs gate; ε; weekly', async () => {
  const { metricsOf } = await import('./metrics.ts')
  const m = metricsOf(RECORDS)
  assert.deepEqual([m.records, m.tasks], [RECORDS.length, 2])
  assert.deepEqual(m.rules, [
    { rule: 'A4', failures: 4, tasks: 2, byProject: { Shop: 2, Ops: 2 }, byModel: { opus: 1, sonnet: 1, haiku: 2 }, byStage: { 'skeleton check': 1, 'code gate': 2, 'code check': 1 } },
    { rule: 'F-params', failures: 2, tasks: 1, byProject: { Shop: 2 }, byModel: { opus: 2 }, byStage: { 'skeleton check': 2 } },
  ])
  assert.deepEqual(m.stages, {
    prompt: { tasks: 0, gateFirstPass: null, meanRounds: null, gateToUser: 0 },
    skeleton: { tasks: 1, gateFirstPass: 1, meanRounds: 1, gateToUser: 0, checkFirstPass: 0, meanChecks: 3, checkToUser: 0 },
    code: { tasks: 2, gateFirstPass: 0, meanRounds: 2.5, gateToUser: 1, checkFirstPass: 0.5, meanChecks: 1, checkToUser: 1 },
  })
  assert.deepEqual(m.roles, [
    { role: 'skeleton', model: 'opus', effort: null, checks: 3, checkPassRate: 0.33, meanCheckMs: null, gates: 1, gatePassRate: 1 },
    { role: 'coder', model: 'haiku', effort: null, checks: 1, checkPassRate: 0, meanCheckMs: 800, gates: 2, gatePassRate: 0 },
    { role: 'coder', model: 'sonnet', effort: null, checks: 1, checkPassRate: 1, meanCheckMs: 1200, gates: 2, gatePassRate: 0.5 },
  ])
  // A-1 round 1: the script passed, the gate said REWORK; B-2: the script failed, the gate said PASS (twice).
  assert.deepEqual(m.disagreement, { compared: 5, scriptPassGateRework: 1, scriptFailGatePass: 2 })
  assert.deepEqual(m.epsilon, { prompt: { passes: 0, escapes: 0, epsilon: null }, skeleton: { passes: 1, escapes: 0, epsilon: 0 }, code: { passes: 1, escapes: 1, epsilon: 1 } })
  assert.deepEqual(m.weekly, [
    { week: '2026-11-02', tasks: 1, checks: 4, checkPassRate: 0.5, gates: 3, gatePassRate: 0.67, failures: 4, escapes: 1 },
    { week: '2026-11-09', tasks: 1, checks: 1, checkPassRate: 0, gates: 2, gatePassRate: 0, failures: 2, escapes: 0 },
  ])
  assert.deepEqual([metricsOf(RECORDS, { since: at(30) }).tasks, metricsOf(RECORDS, { project: 'Shop' }).rules.map((r) => [r.rule, r.failures])], [1, [['A4', 2], ['F-params', 2]]])
  assert.ok(!('cost' in m) && !JSON.stringify(m).includes('token'), 'no cost figures without token data')

  // Through the API: the same numbers from the files; format json writes them under SKEL_HOME/metrics/; not in the read door.
  const { d } = await project()
  const { skelRead } = await import('./api.ts')
  try {
    for (const task of ['A-1', 'B-2']) {
      mkdirSync(join(d, 'tasks', task), { recursive: true })
      writeFileSync(join(d, 'tasks', task, 'gates.jsonl'), RECORDS.filter((r) => r.task === task).map((r) => JSON.stringify(r)).join('\n') + '\n')
    }
    assert.deepEqual(await skel.metrics(), m)
    const j = await skel.metrics({ format: 'json', project: 'Ops' }) as any
    assert.match(j.file, /\/metrics\/metrics-\d{4}-\d{2}-\d{2}\.json$/)
    assert.deepEqual(JSON.parse(readFileSync(j.file, 'utf8')).epsilon, metricsOf(RECORDS, { project: 'Ops' }).epsilon)
    assert.equal('metrics' in skelRead, false)
    for (const [input, message] of [[{ since: 'last week' }, /since must be/], [{ format: 'csv' }, /format must be/], [{ project: 1 }, /project must be/]] as const)
      await assert.rejects(() => skel.metrics(input), message)
  } finally { delete process.env.SKEL_HOME }
})

test('lessons and metrics never reach the client: ship sends the agent\'s summary only, templates have no place for them', async () => {
  const { d } = await project()
  const { chmodSync, existsSync } = await import('node:fs')
  const home = process.env.HOME!
  const bin = join(home, 'bin-ship')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'agent-ship'), '#!/bin/sh\n{ echo "ARGS $*"; env; cat; } > "$HOME/ship.txt"\necho shipped\n')
  chmodSync(join(bin, 'agent-ship'), 0o755)
  const PATH = process.env.PATH
  process.env.PATH = `${bin}:${PATH}`
  try {
    mkdirSync(join(d, 'tasks', 'S-1'), { recursive: true })
    writeFileSync(join(d, 'tasks', 'S-1', 'gates.jsonl'), RECORDS.filter((r) => r.task === 'A-1').map((r) => JSON.stringify(r)).join('\n') + '\n')
    const lessons = await skel.lessons({ scope: 'task', id: 'S-1' }) as string[]
    assert.ok(lessons.length)
    await skel.recordGate({ id: 'S-1', stage: 'code', round: 3, critic: 'GO', gate: 'PASS' })
    await skel.approval({ id: 'S-1', stage: 'ship' })
    const state = join(home, '.agents', 'fx', 'S-1')
    mkdirSync(state, { recursive: true })
    writeFileSync(join(state, 'summary.md'), 'Adds the order parser.\n\n## Verification\n- npm test: 4 passed\n')
    writeFileSync(join(state, 'public.md'), 'Orders import faster.\n')
    assert.equal(await skel.ship({ workspace: 'fx', id: 'S-1' }), 'shipped')
    const sent = readFileSync(join(home, 'ship.txt'), 'utf8')
    assert.match(sent, /^ARGS S-1$/m)
    for (const l of [...lessons, 'F-params', 'Internal, for you only', 'most common failure', 'epsilon']) assert.ok(!sent.includes(l), `ship carries no lesson: ${l}`)
    assert.equal(await skel.clientNote({ workspace: 'fx', id: 'S-1' }), 'Orders import faster.')
    assert.equal(existsSync(join(d, 'metrics')), false, 'nothing exported unasked')
    // The PR body is the agent's summary.md plus the issue line, nothing skel adds.
    const script = readFileSync(new URL('../workspace/agent-ship.sh', import.meta.url), 'utf8')
    assert.match(script, /\{ cat "\$state\/summary\.md" 2>\/dev\/null \|\| true; echo; echo "Issue: \$issue"; \} > "\$body"/)
    for (const t of ['delivery-report.md', 'agent-summary.md', 'handoff.md'])
      assert.doesNotMatch(readFileSync(new URL(`../templates/${t}`, import.meta.url), 'utf8'), /lesson|metric|epsilon|ε/i, t)
  } finally { process.env.PATH = PATH; delete process.env.SKEL_HOME }
})

const rmTasks = (d: string) => { for (const t of ['A-1', 'B-2']) writeFileSync(join(d, 'tasks', t, 'gates.jsonl'), '') }
