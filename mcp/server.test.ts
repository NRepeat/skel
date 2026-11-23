import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execute } from './server.ts'

const fake = {
  async workspaces() { return [{ name: 'demo-app', status: 'running', outdated: false }] },
  async boom() { throw new Error('nope') },
}

test('code calls the injected api and reads results back', async () => {
  const r = await execute('const [w] = await orch.workspaces(); console.log(w.name); return w.status', fake)
  assert.equal(r.ok, true)
  assert.equal(r.output, 'demo-app\nreturn: "running"')
})

test('code runs in the Linux container, not on the Mac', async () => {
  const r = await execute('console.log(Deno.build.os)', fake)
  assert.equal(r.output, 'linux')
})

test('api errors surface as exceptions in the sandbox', async () => {
  const r = await execute('try { await orch.boom() } catch (e) { console.log("caught", e.message) }', fake)
  assert.equal(r.output, 'caught nope')
})

test('unknown methods are refused', async () => {
  const r = await execute('await orch.constructor()', fake)
  assert.equal(r.ok, false)
  assert.match(r.output, /does not exist/)
})

test('the read-only door refuses every method that changes something', async () => {
  const { orch, orchRead } = await import('./orch.ts')
  for (const m of ['run', 'skeleton', 'approve', 'skeletonUpdated', 'part', 'tests', 'testsReady', 'rework', 'feedback', 'review', 'ship', 'clean', 'wait', 'answer', 'remember']) {
    const r = await execute(`await orch.${m}({ workspace: 'x', id: 'A-1' })`, orchRead)
    assert.match(r.output, /does not exist/, m)
  }
  assert.equal(orchRead.diff, orch.diff)
})

test('orch rejects bad input before touching Coder', async () => {
  const { orch } = await import('./orch.ts')
  const ws = 'demo-app'
  for (const [call, message] of [
    [() => orch.summary({ workspace: 'x; rm -rf ~', id: 'A-1' }), /invalid workspace/],
    [() => orch.run({ workspace: ws, id: '../etc', task: 't' }), /invalid id/],
    [() => orch.run({ workspace: ws, id: 'A-1', task: ' ' }), /task is empty/],
    [() => orch.run({ workspace: ws, id: 'A-1', task: 't', model: 'gpt' }), /model must be/],
    [() => orch.review({ workspace: ws, id: 'A-1', pr: 1.5 }), /pr must be/],
    [() => orch.wait({ workspace: ws, id: 'A-1', timeoutMin: 120 }), /timeoutMin/],
    [() => orch.wait({ workspace: ws, id: 'A-1', for: 'deploy' }), /for must be/],
    [() => orch.threads({ limit: 0 }), /limit/],
    [() => orch.rework({ workspace: ws, id: 'A-1', notes: '' }), /notes are empty/],
    [() => orch.skeleton({ workspace: ws, id: 'A 1', task: 't' }), /invalid id/],
    [() => orch.run({ workspace: ws, id: 'A-1', task: 't', base: 'dev; rm -rf ~' }), /invalid base/],
    [() => orch.rework({ workspace: ws, id: 'a b', notes: 'x' }), /invalid id/],
    [() => orch.part({ workspace: ws, id: 'A-1', part: 'A;', files: ['x.ts'] }), /part must be/],
    [() => orch.part({ workspace: ws, id: 'A-1', part: 'a', files: ['../etc/passwd'] }), /files must be/],
    [() => orch.part({ workspace: ws, id: 'A-1', part: 'a', files: [] }), /files must be/],
    [() => orch.part({ workspace: ws, id: 'A-1', part: 'a', files: ['-rf'] }), /files must be/],
    [() => orch.approve({ workspace: ws, id: 'A-1', task: ' ' }), /task is empty/],
    [() => orch.approve({ workspace: ws, id: 'A-1', task: 't', parts: [] }), /parts must be/],
    [() => orch.approve({ workspace: ws, id: 'A-1', task: 't', parts: ['a;b'] }), /invalid id/],
    [() => orch.skeletonUpdated({ workspace: ws, id: '../x' }), /invalid id/],
    [() => orch.answer({ workspace: ws, id: 'A-1', text: ' ' }), /answer is empty/],
    [() => orch.similar({ text: '' }), /text is empty/],
    [() => orch.similar({ text: 'x', k: 50 }), /k must be/],
    [() => orch.remember({ id: 'a;b' }), /invalid id/],
    [() => orch.remember({ id: 'A-1', title: { x: 1 } }), /title must be a string/],
    [() => orch.answer({ workspace: ws, id: '../x', text: 'y' }), /invalid id/],
    [() => orch.tests({ workspace: ws, id: 'A 1', task: 't' }), /invalid id/],
    [() => orch.tests({ workspace: ws, id: 'A-1', task: ' ' }), /task is empty/],
    [() => orch.tests({ workspace: 'x; rm -rf ~', id: 'A-1', task: 't' }), /invalid workspace/],
    [() => orch.testsReady({ workspace: ws, id: '../x' }), /invalid id/],
  ] as const) await assert.rejects(call, message)
})

test('the tester writes tests from the contract, red before any code; the coder may not touch them', async () => {
  const { testsRule, testsBranch, skeletonBranch, verifyRule } = await import('./orch.ts')
  assert.equal(testsBranch('A-1'), 'agent/A-1-tests')
  const withSkeleton = testsRule('A-1', skeletonBranch('A-1'))
  for (const part of ['Ensures', '@throws', 'INVARIANTS.md', 'Never look at the implementation', 'agent/A-1', 'throwaway stubs',
    'at least one test per stub', 'intermediate values', 'end-to-end tests only for the',
    'FAIL on an assertion', 'A-1: tests', '## Test files', '## Verification', 'A-1-tests/verify/red.log', 'STOP'])
    assert.ok(withSkeleton.includes(part), `skeleton-mode tester rule mentions ${part}`)
  const smallFix = testsRule('A-1', null)
  assert.ok(smallFix.includes('the bug, reproduced'), 'small fix: red on the base branch')
  assert.ok(!smallFix.includes('spec/'), 'small fix: no skeleton to read')
  for (const rule of [withSkeleton, smallFix])
    assert.ok(!rule.includes(verifyRule('A-1')), 'the tester does not get the coder verification rule')
})

test('the skeleton rule asks for structure only; implementing carries the verification rule', async () => {
  const { skeletonRule, verifyRule } = await import('./orch.ts')
  const s = skeletonRule('A-1')
  for (const part of ['spec/', '@throws', 'Ensures:', 'INVARIANTS.md', 'A-1: skeleton', 'STOP', 'Contracts terse', 'most complex functions', 'intermediate values'])
    assert.ok(s.includes(part), `skeleton rule mentions ${part}`)
  assert.ok(!s.includes('## Verification (mandatory'), 'no verification demanded before any code exists')
  for (const part of ['## Verification', 'erosion', 'CC > 10'])
    assert.ok(verifyRule('A-1').includes(part), `verify rule mentions ${part}`)
})

test('Opus writes the skeleton unless the caller picks a model; the coder stays on the sonnet default', async () => {
  const { orch } = await import('./orch.ts')
  const seen: unknown[] = []
  const run = orch.run
  orch.run = async (input) => { seen.push(input.model); return 'ok' }
  try {
    await orch.skeleton({ workspace: 'w', id: 'A-1', task: 't' })
    await orch.skeleton({ workspace: 'w', id: 'A-1', task: 't', model: 'sonnet' })
  } finally { orch.run = run }
  assert.deepEqual(seen, ['opus', 'sonnet'])
})

test('the coder treats the skeleton branch as the fixed reference', async () => {
  const { implementRule, skeletonBranch } = await import('./orch.ts')
  assert.equal(skeletonBranch('A-1'), 'agent/A-1-skeleton')
  const r = implementRule('A-1', skeletonBranch('A-1'))
  for (const part of ['--diff-filter=MDR agent/A-1-skeleton -- spec/', 'Never change or delete its files in spec/', 'question.md', '## Verification'])
    assert.ok(r.includes(part), `implement rule mentions ${part}`)
})

test('projects() reads the user config; the example maps every project to a workspace with a repo', async () => {
  process.env.SKEL_CONFIG = new URL('../config.example.json', import.meta.url).pathname
  const { orch } = await import('./orch.ts')
  const { projects, repos } = await orch.projects() as any
  const workspaces = Object.values(projects).flatMap((v: any) => typeof v === 'string' ? [v] : Object.values(v))
  for (const w of workspaces) assert.ok(repos[w], `repo for ${w}`)
})

test('only a summary with verification evidence counts as verified', async () => {
  const { isVerified } = await import('./orch.ts')
  assert.equal(isVerified(null), false)
  assert.equal(isVerified('## Summary\nDone.'), false)
  assert.equal(isVerified('## Summary\nDone.\n\n## Verification\n\n## Left\nnothing'), false)
  assert.equal(isVerified('## Verification\n- `npm test`: 42 passed'), true)
  assert.equal(isVerified('## Summary\nx\n## Verification\n### Chrome\n/en/rings: no console errors\n## Left\n-'), true)
})

for (const [what, code] of [
  ['network', 'await fetch("https://example.com")'],
  ['files', 'await Deno.readTextFile("/etc/hosts")'],
  ['env', 'Deno.env.get("HOME")'],
  ['subprocess', 'await new Deno.Command("ls").output()'],
] as const) {
  test(`sandbox has no ${what}`, async () => {
    const r = await execute(code, fake)
    assert.equal(r.ok, false)
    assert.match(r.output, /NotCapable|PermissionDenied|Requires .* access/)
  })
}
