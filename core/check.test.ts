// skel-check (workspace/skel-check.cjs) on fixture repos: the skeleton and code stages, markers, contracts
// run against the implementation, the human-mode description. tsc is skipped (offline) so the suite needs no
// network; the real tsc runs in the end-to-end run.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const CHECK = new URL('../workspace/skel-check.cjs', import.meta.url).pathname
const LIB = new URL('../workspace/skel-lib/', import.meta.url).pathname

function repo(files: Record<string, string>) {
  const d = mkdtempSync(join(tmpdir(), 'skel-fx-'))
  const git = (...a: string[]) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 't@t'); git('config', 'user.name', 't'); git('config', 'commit.gpgsign', 'false')
  const write = (fs: Record<string, string | null>) => {
    for (const [f, t] of Object.entries(fs)) {
      if (t === null) { git('rm', '-q', f); continue }
      mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t)
    }
    git('add', '-A'); git('commit', '-qm', 'x', '--allow-empty')
  }
  write(files)
  return { d, git, write }
}
const check = (d: string, args: string[], input?: string) => {
  const r = spawnSync('node', [CHECK, ...args, '--dir', d], { encoding: 'utf8', input, env: { ...process.env, SKEL_CHECK_OFFLINE: '1' } })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout) as { passed: boolean; failures: { component: string; rule: string; detail: string; counterexample?: string }[]; skipped: string[]; checked: string[] }
}
const rules = (r: { failures: { rule: string }[] }) => r.failures.map((f) => f.rule).sort()

const STUB = `/** Raised when the code is not NAME-<percent>. */
export declare class InvalidCode extends Error {}

/**
 * Parse a discount code.
 * @param code — e.g. SALE-10
 * @returns the percent
 * @throws InvalidCode — not NAME-<1..100>
 * Ensures:
 *   WHEN code is SALE-10 THEN percent 10
 */
export declare function parseCode(code: string): { percent: number }

/**
 * Amount after the code, whole kopecks.
 * @throws InvalidCode — from parseCode
 * Ensures:
 *   WHEN percent is p THEN result is round(amount * (100 - p) / 100)
 */
export declare function applyCode(amount: number, code: string): number
`
const CONTRACT = `import type * as Spec from './discount'
import { contract } from '../_skel.ts'

const bad = (code: string) => !/^[A-Z]+-([1-9][0-9]?|100)$/.test(code)

export const parseCode = contract<typeof Spec.parseCode>({
  examples: [['SALE-10'], ['X-100'], ['bad'], ['SALE-0']],
  ensures: [['WHEN code is SALE-10 THEN percent 10', (r, code) => code !== 'SALE-10' || r.percent === 10]],
  throws: [['InvalidCode', bad]],
})

export const applyCode = contract<typeof Spec.applyCode>({
  examples: [[1000, 'SALE-10'], [999, 'A-15'], [1001, 'B-50'], [5, 'nope']],
  ensures: [['WHEN percent is p THEN result is round(amount * (100 - p) / 100)',
    (r, amount, code) => r === Math.round(amount * (100 - Number(code.split('-')[1])) / 100)]],
  throws: [['InvalidCode', (_amount, code) => bad(code)]],
})
`
const SKELETON_IMPL = `export class InvalidCode extends Error {}

// @skel:begin parseCode
export function parseCode(code) {
  throw new Error('skeleton')
}
// @skel:end parseCode

// @skel:begin applyCode
export function applyCode(amount, code) {
  throw new Error('skeleton')
}
// @skel:end applyCode
`
const IMPL = (apply = 'return Math.round(amount * (100 - parseCode(code).percent) / 100)') => `import { strict } from 'node:assert'
export class InvalidCode extends Error {}

// @skel:begin parseCode
export function parseCode(code) {
  const m = /^[A-Z]+-([1-9][0-9]?|100)$/.exec(code)
  if (!m) throw new InvalidCode(code)
  return { percent: Number(m[1]) }
}
// @skel:end parseCode

// @skel:begin applyCode
export function applyCode(amount, code) {
  ${apply}
}
// @skel:end applyCode
`
const SUMMARY = `## Planned tests
- parseCode SALE-10 -> "WHEN code is SALE-10 THEN percent 10"
- parseCode bad -> @throws InvalidCode
- applyCode -> "WHEN percent is p THEN result is round(amount * (100 - p) / 100)"
- applyCode nope -> InvalidCode
`
const skeletonFiles = () => ({
  'spec/_skel.ts': readFileSync(join(LIB, '_skel.ts'), 'utf8'),
  'spec/src/discount.d.ts': STUB,
  'spec/src/discount.contract.ts': CONTRACT,
  'spec/INVARIANTS.md': '# Invariants\n\n## I1 — one code grammar\nparseCode and applyCode reject the same codes. A code accepted once and refused later breaks checkout.\nMust agree: parseCode, applyCode\n',
  'src/discount.js': SKELETON_IMPL,
})

test('skel-check skeleton: a well-formed skeleton passes; each broken rule is named', () => {
  const r = repo({ 'package.json': '{"type":"module","scripts":{"test":"node --test"}}' })
  r.git('checkout', '-qb', 'agent/T-1-skeleton')
  r.write(skeletonFiles())
  const sum = join(r.d, '..', `${r.d.split('/').pop()}-summary.md`)
  writeFileSync(sum, SUMMARY)
  const ok = check(r.d, ['skeleton', '--base', 'main', '--summary', sum])
  assert.deepEqual(ok.failures, [])
  assert.equal(ok.passed, true)
  assert.deepEqual(ok.checked, ['spec/src/discount.d.ts:parseCode', 'spec/src/discount.d.ts:applyCode'])

  // Ensures without a predicate, a stub without a contract entry, prose, logic in the marker file, no planned test.
  r.write({
    'spec/src/discount.d.ts': STUB.replace(' *   WHEN code is SALE-10 THEN percent 10', ' *   WHEN code is SALE-10 THEN percent 10\n *   WHEN code is lower case THEN InvalidCode')
      .replace('Parse a discount code.', 'Parse a discount code.\n * It is used by checkout and by the cart, so it must be fast.')
      + '\n/** Trim. */\nexport declare function trimCode(code: string): string\n',
    'src/discount.js': SKELETON_IMPL.replace("throw new Error('skeleton')\n}\n// @skel:end applyCode", "return amount\n}\n// @skel:end applyCode") + '\nexport const helper = (x) => x * 2\n',
    'spec/INVARIANTS.md': '## I1 — broken\nno must-agree line\n',
  })
  writeFileSync(sum, '## Planned tests\n- nothing\n')
  const bad = check(r.d, ['skeleton', '--base', 'main', '--summary', sum])
  assert.equal(bad.passed, false)
  for (const rule of ['ensures-without-predicate', 'no-contract', 'terse', 'region-not-empty', 'outside-region-logic', 'invariants-format', 'planned-tests', 'no-region'])
    assert.ok(rules(bad).includes(rule), `${rule} in ${rules(bad).join(', ')}`)
  assert.ok(bad.failures.some((f) => f.rule === 'no-contract' && f.component.endsWith(':trimCode')))

  // A file outside spec/ without markers is out of bounds for the skeleton.
  r.write({ ...skeletonFiles(), 'src/other.js': 'export const x = 1\n' })
  assert.deepEqual(rules(check(r.d, ['skeleton', '--base', 'main'])), ['outside-spec'])
})

test('skel-check code: contracts run on the implementation; the first counterexample per rule is reported', () => {
  const r = repo({ 'package.json': '{"type":"module","scripts":{"test":"node --test"}}' })
  r.git('checkout', '-qb', 'agent/T-1-skeleton')
  r.write(skeletonFiles())
  r.git('checkout', '-qb', 'agent/T-1')
  const checkFile = { 'spec/src/discount.check.ts': "import type * as Spec from './discount'\nimport * as Impl from '../../src/discount.js'\nexport const matches: typeof Spec = Impl\n" }
  r.write({ ...checkFile, 'src/discount.js': IMPL(), 'test/discount.test.js': "import { test } from 'node:test'\ntest('ok', () => {})\n" })
  const code = ['code', '--base', 'main', '--skeleton', 'agent/T-1-skeleton']
  const ok = check(r.d, code)
  assert.deepEqual(ok.failures, [])

  // Truncation instead of rounding: the predicate catches it with the input that shows it.
  r.write({ 'src/discount.js': IMPL('return Math.floor(amount * (100 - parseCode(code).percent) / 100)') })
  const wrong = check(r.d, code)
  const f = wrong.failures.find((x) => x.rule.startsWith('WHEN percent is p'))!
  assert.equal(f.component, 'src/discount.js:applyCode')
  assert.equal(f.counterexample, '[1001,"B-50"]')
  assert.match(f.detail, /result 500/)

  // A swallowed error: returns where the contract says it throws.
  r.write({ 'src/discount.js': IMPL('try { return Math.round(amount * (100 - parseCode(code).percent) / 100) } catch { return 0 }') })
  const swallowed = check(r.d, code).failures.find((x) => x.rule === '@throws InvalidCode')!
  assert.equal(swallowed.counterexample, '[5,"nope"]')

  // Unfilled region, code outside a region, spec/ edited, a file outside the skeleton.
  r.write({
    'src/discount.js': IMPL().replace('return Math.round(amount * (100 - parseCode(code).percent) / 100)', "throw new Error('skeleton')") + '\nexport const extra = 1\n',
    'spec/src/discount.d.ts': STUB + '\n',
    'src/util.js': 'export const u = 1\n',
  })
  const scope = rules(check(r.d, code))
  for (const rule of ['region-unfilled', 'outside-region-changed', 'spec-changed', 'outside-skeleton']) assert.ok(scope.includes(rule), `${rule} in ${scope}`)

  // Only imports may change outside regions; markers must stay.
  r.write({ 'spec/src/discount.d.ts': STUB, 'src/util.js': null, 'src/discount.js': "import { ok } from 'node:assert'\n" + IMPL() })
  assert.deepEqual(check(r.d, code).failures, [])
  r.write({ 'src/discount.js': IMPL().replace('// @skel:end applyCode', '') })
  assert.ok(rules(check(r.d, code)).includes('markers'))
})

test('skel-check: `export function` without declare is a stub too; a spec with no function found never passes', () => {
  const r = repo({ 'package.json': '{"type":"module"}' })
  r.git('checkout', '-qb', 'agent/D-1-skeleton')
  r.write({ ...skeletonFiles(), 'spec/src/discount.d.ts': STUB.replaceAll('export declare ', 'export ') })
  const ok = check(r.d, ['skeleton', '--base', 'main'])
  assert.deepEqual(ok.failures, [])
  assert.equal(ok.checked.length, 2)
  r.write({ 'spec/src/discount.d.ts': '// nothing here\nexport const X = 1\n' })
  assert.ok(rules(check(r.d, ['skeleton', '--base', 'main'])).includes('no-functions'))
})

test('skel-check code: the project tests run; a red test fails the gate', () => {
  const r = repo({ 'package.json': '{"type":"module","scripts":{"test":"node --test"}}' })
  r.git('checkout', '-qb', 'agent/T-2-skeleton')
  r.write(skeletonFiles())
  r.git('checkout', '-qb', 'agent/T-2')
  r.write({
    'spec/src/discount.check.ts': "import type * as Spec from './discount'\nimport * as Impl from '../../src/discount.js'\nexport const matches: typeof Spec = Impl\n",
    'src/discount.js': IMPL(), 'test/discount.test.js': "import { test } from 'node:test'\nimport assert from 'node:assert'\ntest('red', () => assert.equal(1, 2))\n",
  })
  const res = check(r.d, ['code', '--base', 'main', '--skeleton', 'agent/T-2-skeleton'])
  assert.deepEqual(rules(res), ['tests'])
  // The tester's branch holds the red test; the coder "fixing" it is caught.
  r.git('checkout', '-qb', 'agent/T-2-tests', 'agent/T-2-skeleton')
  r.write({ 'test/discount.test.js': "import { test } from 'node:test'\nimport assert from 'node:assert'\ntest('red', () => assert.equal(1, 2))\n" })
  r.git('checkout', '-q', 'agent/T-2')
  r.write({ 'test/discount.test.js': "import { test } from 'node:test'\ntest('green', () => {})\n" })
  const edited = check(r.d, ['code', '--base', 'main', '--skeleton', 'agent/T-2-skeleton', '--tests', 'agent/T-2-tests'])
  assert.deepEqual(edited.failures.map((f) => [f.component, f.rule]), [['test/discount.test.js', 'tests-changed']])
})

const PY_CONTRACT = `from spec._skel import examples, ensures, raises


class InvalidCode(ValueError):
    pass


@examples(("SALE-10",), ("bad",))
@ensures("WHEN code is SALE-10 THEN percent 10", lambda r, code: code != "SALE-10" or r == 10)
@raises(InvalidCode, when=lambda code: "-" not in code)
def parse_code(code: str) -> int:
    """Percent of a discount code."""
`
const PY_SKELETON = `class InvalidCode(ValueError):
    pass


# @skel:begin parse_code
def parse_code(code: str) -> int:
    raise NotImplementedError
# @skel:end parse_code
`
test('skel-check: Python contracts (decorators) on the skeleton and the code', { skip: spawnSync('python3', ['--version']).status !== 0 && 'no python3' }, () => {
  const r = repo({ 'README.md': 'x' })
  r.git('checkout', '-qb', 'agent/P-1-skeleton')
  r.write({ 'spec/_skel.py': readFileSync(join(LIB, '_skel.py'), 'utf8'), 'spec/disc/codes_contract.py': PY_CONTRACT, 'disc/codes.py': PY_SKELETON })
  const sk = check(r.d, ['skeleton', '--base', 'main'])
  assert.deepEqual(sk.failures, [])
  assert.deepEqual(sk.checked, ['spec/disc/codes_contract.py:parse_code'])
  r.git('checkout', '-qb', 'agent/P-1')
  r.write({ 'disc/codes.py': PY_SKELETON.replace('    raise NotImplementedError', '    return int(code.split("-")[1])') })
  const code = check(r.d, ['code', '--base', 'main', '--skeleton', 'agent/P-1-skeleton', '--test', 'true'])
  // "bad" has no "-": the contract wants InvalidCode, the code raises IndexError.
  assert.deepEqual(code.failures.map((f) => [f.component, f.rule, f.counterexample]), [['disc/codes.py:parse_code', '@raises InvalidCode', '["bad"]']])
  // Human mode, ai-functions style: a typed signature with a docstring (and the accepted additions).
  const described = '```python\ndef parse_code(code: str) -> int:\n    """Процент из кода скидки."""\n    @ensures WHEN SALE-10 THEN 10\n    @raises InvalidCode WHEN no dash\n```\n'
  r.git('checkout', '-q', 'agent/P-1-skeleton')
  assert.deepEqual(check(r.d, ['skeleton', '--base', 'main', '--pseudo', '-'], described).failures, [])
  assert.deepEqual(rules(check(r.d, ['skeleton', '--base', 'main', '--pseudo', '-'], described.replace('-> int', '-> float'))), ['pseudo-types'])
})

test('skel-check: Go contracts run in the implementation package', { skip: spawnSync('go', ['version']).status !== 0 && 'no go' }, () => {
  const r = repo({ 'go.mod': 'module example.com/m\n\ngo 1.21\n' })
  r.git('checkout', '-qb', 'agent/G-1-skeleton')
  const stub = `package disc

import "errors"

// ErrInvalid: not NAME-<percent>.
var ErrInvalid = errors.New("invalid code")

// Percent of a discount code.
//
//	errors — ErrInvalid
//
// Ensures:
//
//	WHEN code is SALE-10 THEN 10
func Percent(code string) (int, error) { panic("skeleton") }
`
  const contracts = readFileSync(new URL('../templates/contracts.go', import.meta.url), 'utf8').replace(/package \w+/, 'package disc')
    .replace(/var SkelContracts[\s\S]*$/, `var SkelContracts = map[string]skelContract{
	"Percent": {
		Fn:       Percent,
		Examples: [][]any{{"SALE-10"}, {"bad"}},
		Ensures:  []skelPost{{"WHEN code is SALE-10 THEN 10", func(out, in []any) bool { return in[0] != "SALE-10" || out[0] == 10 }}},
		Throws:   []skelErr{{"ErrInvalid", ErrInvalid, func(in []any) bool { return in[0] == "bad" }}},
	},
}
`)
  r.write({
    'spec/disc/disc.go': stub, 'spec/disc/contracts.go': contracts,
    'disc/disc.go': 'package disc\n\nimport "errors"\n\nvar ErrInvalid = errors.New("invalid code")\n\n// @skel:begin Percent\nfunc Percent(code string) (int, error) {\n\tpanic("skeleton")\n}\n// @skel:end Percent\n',
  })
  const sk = check(r.d, ['skeleton', '--base', 'main'])
  assert.deepEqual(sk.failures, [])
  r.git('checkout', '-qb', 'agent/G-1')
  r.write({ 'disc/disc.go': 'package disc\n\nimport (\n\t"errors"\n\t"strconv"\n\t"strings"\n)\n\nvar ErrInvalid = errors.New("invalid code")\n\n// @skel:begin Percent\nfunc Percent(code string) (int, error) {\n\t_, p, _ := strings.Cut(code, "-")\n\treturn strconv.Atoi(p)\n}\n// @skel:end Percent\n' })
  const code = check(r.d, ['code', '--base', 'main', '--skeleton', 'agent/G-1-skeleton', '--test', 'true'])
  assert.deepEqual(code.failures.map((f) => [f.component, f.rule]), [['disc:Percent', 'errors ErrInvalid']])
})

test('skel-check: Rust stubs, contract entries and markers; cargo compiles and runs them when present', () => {
  const r = repo({ 'Cargo.toml': '[package]\nname = "fx"\nversion = "0.1.0"\nedition = "2021"\n', 'src/lib.rs': '', '.gitignore': 'target/\nCargo.lock\n' })
  r.git('checkout', '-qb', 'agent/R-1-skeleton')
  const stub = `#[derive(Debug, Clone, PartialEq)]
pub enum CodeError {
    Invalid,
}

/// Percent of a discount code.
///
/// # Errors
/// - \`CodeError::Invalid\` — no dash
///
/// # Ensures
/// - WHEN code is SALE-10 THEN 10
pub fn percent(code: &str) -> Result<u32, CodeError> {
    todo!("skeleton")
}
`
  const contract = `pub fn examples_percent() -> Vec<(&'static str,)> { vec![("SALE-10",), ("bad",)] }

/// WHEN code is SALE-10 THEN 10
pub fn ensures_percent__sale10(code: &str, out: &Result<u32, CodeError>) -> bool { code != "SALE-10" || *out == Ok(10) }

pub fn raises_percent__Invalid(code: &str) -> bool { !code.contains('-') }
`
  const impl = (body: string) => `#[derive(Debug, Clone, PartialEq)]\npub enum CodeError {\n    Invalid,\n}\n\n// @skel:begin percent\npub fn percent(code: &str) -> Result<u32, CodeError> {\n    ${body}\n}\n// @skel:end percent\n`
  r.write({ 'spec/src/discount.rs': stub, 'spec/src/discount_contract.rs': contract, 'src/discount.rs': impl('todo!("skeleton")'), 'src/lib.rs': 'pub mod discount;\n' })
  const sk = check(r.d, ['skeleton', '--base', 'main'])
  assert.deepEqual(sk.failures, [])
  assert.deepEqual(sk.checked, ['spec/src/discount.rs:percent'])
  // Contract entries out of step with the stub, and a stub with a body.
  r.write({ 'spec/src/discount.rs': stub.replace('todo!("skeleton")', 'Ok(1)').replace('/// - WHEN code is SALE-10 THEN 10', '/// - WHEN code is SALE-10 THEN 10\n/// - WHEN code is X-5 THEN 5') })
  assert.deepEqual(rules(check(r.d, ['skeleton', '--base', 'main'])), ['ensures-without-predicate', 'stub-body'])
  r.write({ 'spec/src/discount.rs': stub })
  // Human mode: a Rust signature with a `///` doc (decorators in the doc belong to the fn below them).
  const described = '```rust\n/// Процент из кода.\n/// @ensures КОГДА SALE-10 ТО 10\n/// @raises CodeError::Invalid КОГДА нет дефиса\npub fn percent(code: &str) -> Result<u32, CodeError>\n```\n'
  assert.deepEqual(check(r.d, ['skeleton', '--base', 'main', '--pseudo', '-'], described).failures, [])
  assert.deepEqual(rules(check(r.d, ['skeleton', '--base', 'main', '--pseudo', '-'], described.replace('&str', 'String'))), ['pseudo-types'])
  r.git('checkout', '-qb', 'agent/R-1')
  r.write({ 'src/discount.rs': impl('Ok(code.split(\'-\').nth(1).unwrap().parse().unwrap())') })
  const code = check(r.d, ['code', '--base', 'main', '--skeleton', 'agent/R-1-skeleton', '--test', 'true'])
  if (spawnSync('cargo', ['--version']).status !== 0) return assert.ok(code.skipped.some((s) => /cargo/.test(s)))
  assert.deepEqual(code.failures.map((f) => [f.component, f.rule, f.counterexample]), [['src/discount.rs:percent', 'panic', '("bad",)']])
  r.write({ 'src/discount.rs': impl("code.split_once('-').and_then(|(_, p)| p.parse().ok()).ok_or(CodeError::Invalid)") })
  assert.deepEqual(check(r.d, ['code', '--base', 'main', '--skeleton', 'agent/R-1-skeleton', '--test', 'true']).failures, [])
})

test('orch.check runs skel-check in the agent worktree (local backend), counts attempts per component, writes rework notes', async () => {
  const { symlinkSync, mkdirSync: mk, writeFileSync: w } = await import('node:fs')
  const { orch, orchRead } = await import('./orch.ts')
  const home = mkdtempSync(join(tmpdir(), 'skel-home-'))
  const r = repo({ 'package.json': '{"type":"module","scripts":{"test":"node --test"}}' })
  r.git('checkout', '-qb', 'agent/C-1-skeleton')
  r.write(skeletonFiles())
  r.git('checkout', '-q', 'main')
  r.git('worktree', 'add', '-q', join(home, 'agents', 'C-1-skeleton'), 'agent/C-1-skeleton')
  r.git('worktree', 'add', '-q', '-b', 'agent/C-1', join(home, 'agents', 'C-1'), 'agent/C-1-skeleton')
  for (const a of ['C-1-skeleton', 'C-1']) { mk(join(home, '.agents', a), { recursive: true }); w(join(home, '.agents', a, 'base'), 'main\n') }
  w(join(home, '.agents', 'C-1-skeleton', 'summary.md'), SUMMARY)
  const bin = join(home, 'bin'); mk(bin); symlinkSync(CHECK, join(bin, 'skel-check'))
  const conf = mkdtempSync(join(tmpdir(), 'skel-conf-'))
  w(join(conf, 'projects.json'), JSON.stringify({ projects: {}, repos: {}, local: { fx: r.d }, check: { fx: { test: 'true' } } }))
  w(join(conf, 'policy.json'), JSON.stringify({ checkAttempts: 2 }))
  const saved = { HOME: process.env.HOME, PATH: process.env.PATH }
  Object.assign(process.env, { HOME: home, PATH: `${bin}:${process.env.PATH}`, SKEL_HOME: conf, SKEL_CHECK_OFFLINE: '1' })
  try {
    const sk = await orch.check({ workspace: 'fx', id: 'C-1', stage: 'skeleton' }) as any
    assert.equal(sk.passed, true, JSON.stringify(sk.failures))
    assert.equal(sk.notes, null)
    // The coder leaves applyCode on the skeleton body: one component fails, twice, then it is exhausted.
    const wt = join(home, 'agents', 'C-1')
    const g = (...a: string[]) => execFileSync('git', ['-C', wt, ...a])
    w(join(wt, 'src/discount.js'), IMPL("throw new Error('skeleton')"))
    w(join(wt, 'spec/src/discount.check.ts'), "import type * as Spec from './discount'\nimport * as Impl from '../../src/discount.js'\nexport const matches: typeof Spec = Impl\n")
    g('add', '-A'); g('commit', '-qm', 'code')
    const first = await orch.check({ workspace: 'fx', id: 'C-1', stage: 'code' }) as any
    assert.equal(first.passed, false)
    assert.deepEqual(first.attempts, { 'src/discount.js:applyCode': 1 })
    assert.deepEqual(first.exhausted, [])
    assert.match(first.notes, /Fix ONLY these components[\s\S]*src\/discount\.js:applyCode — region-unfilled/)
    assert.equal((await orchRead.check({ workspace: 'fx', id: 'C-1', stage: 'code' }) as any).attempts['src/discount.js:applyCode'], 1, 'the read door counts nothing')
    const second = await orch.check({ workspace: 'fx', id: 'C-1', stage: 'code' }) as any
    assert.deepEqual(second.exhausted, ['src/discount.js:applyCode'])
    assert.equal((await orch.state({ id: 'C-1' })).checks.code.failures, second.failures.length)
    w(join(wt, 'src/discount.js'), IMPL()); g('commit', '-qam', 'fix')
    assert.equal((await orch.check({ workspace: 'fx', id: 'C-1', stage: 'code' }) as any).passed, true)
  } finally {
    Object.assign(process.env, saved)
    delete process.env.SKEL_HOME; delete process.env.SKEL_CHECK_OFFLINE
  }
})

test('skel-check: human mode matches the description 1:1 (names, arity, types, counts, errors), in any language', () => {
  const r = repo({ 'package.json': '{"type":"module"}' })
  r.git('checkout', '-qb', 'agent/H-1-skeleton')
  r.write(skeletonFiles())
  const pseudo = (extra = '') => `Моё описание.

\`\`\`
parseCode(code) -> percent
  @ensures КОГДА code SALE-10 ТО percent 10
  @raises InvalidCode КОГДА код не вида NAME-<1..100>

function applyCode(amount: number, code: string): number /** сумма после кода */
  @ensures WHEN percent p THEN round(amount * (100 - p) / 100)
  @raises InvalidCode WHEN parseCode raises
${extra}\`\`\`
`
  assert.deepEqual(check(r.d, ['skeleton', '--base', 'main', '--pseudo', '-'], pseudo()).failures, [])
  const extra = check(r.d, ['skeleton', '--base', 'main', '--pseudo', '-'], pseudo('\ntotal(items) -> sum\n  @ensures WHEN [] THEN 0\n'))
  assert.deepEqual(rules(extra), ['pseudo-missing'])
  const typed = check(r.d, ['skeleton', '--base', 'main', '--pseudo', '-'], pseudo().replace('amount: number', 'amount: bigint').replace('parseCode(code)', 'parseCode(code, strict)'))
  assert.deepEqual(rules(typed), ['pseudo-arity', 'pseudo-types'])
  const fewer = check(r.d, ['skeleton', '--base', 'main', '--pseudo', '-'], pseudo().replace('  @raises InvalidCode WHEN parseCode raises\n', ''))
  assert.deepEqual(rules(fewer), ['pseudo-raises'])
  const missing = check(r.d, ['skeleton', '--base', 'main', '--pseudo', '-'], '```\nparseCode(code) -> percent\n  @ensures КОГДА SALE-10 ТО 10\n  @raises InvalidCode WHEN bad\n```\n')
  assert.deepEqual(missing.failures.map((f) => [f.rule, f.component]), [['pseudo-extra', 'spec/src/discount.d.ts:applyCode']])
})

test('_skel.ts contract helper: ensures and throws pass and fail, with the counterexample', async () => {
  const { contract, check: run, describe } = await import(join(LIB, '_skel.ts'))
  class ParseError extends Error {}
  const contracts = {
    parse: contract({
      examples: [[''], ['a=1'], ['oops']],
      requires: [['text is a string', (t: unknown) => typeof t === 'string']],
      ensures: [['WHEN text empty THEN items []', (r: any, t: string) => t !== '' || r.items.length === 0]],
      throws: [['ParseError', (t: string) => t !== '' && !t.includes('=')]],
    }),
    notAContract: 1,
  }
  assert.deepEqual(describe(contracts), { parse: { examples: 3, arbitraries: false, requires: ['text is a string'], ensures: ['WHEN text empty THEN items []'], throws: ['ParseError'] } })
  const good = { parse: (t: string) => { if (t && !t.includes('=')) throw new ParseError(t); return { items: t ? [t] : [] } } }
  assert.deepEqual(await run(good, contracts), [])
  const leaky = { parse: (t: string) => ({ items: [t] }) }
  assert.deepEqual(await run(leaky, contracts, { component: 'src/p.ts' }), [
    { component: 'src/p.ts:parse', rule: 'WHEN text empty THEN items []', detail: 'result {"items":[""]}', counterexample: '[""]' },
    { component: 'src/p.ts:parse', rule: '@throws ParseError', detail: 'returned {"items":["oops"]} instead of throwing ParseError', counterexample: '["oops"]' },
  ])
  const wrongError = { parse: (t: string) => { if (t === 'oops') throw new RangeError('x'); if (t === 'a=1') throw new TypeError('y'); return { items: [] } } }
  assert.deepEqual((await run(wrongError, contracts)).map((f: any) => f.rule), ['unexpected TypeError', '@throws ParseError'])
  assert.deepEqual((await run({}, contracts)).map((f: any) => f.rule), ['missing'])
  // fast-check, when given: samples join the examples.
  const fc = { tuple: (...a: unknown[]) => a, sample: () => [['b'], ['c=2']] }
  const sampled = contract({ examples: [], arbitraries: () => [1], ensures: [['WHEN text has = THEN one item', (r: any, t: string) => !t.includes('=') || r.items.length === 1]] })
  assert.deepEqual((await run({ parse: () => ({ items: [] }) }, { parse: sampled }, { fc })).map((f: any) => f.counterexample), ['["c=2"]'])
})

test('skel-check helper prints the helpers; usage errors exit 2', () => {
  assert.equal(spawnSync('node', [CHECK, 'helper', 'ts'], { encoding: 'utf8' }).stdout, readFileSync(join(LIB, '_skel.ts'), 'utf8'))
  assert.equal(spawnSync('node', [CHECK, 'helper', 'py'], { encoding: 'utf8' }).stdout, readFileSync(join(LIB, '_skel.py'), 'utf8'))
  assert.equal(spawnSync('node', [CHECK, 'deploy'], { encoding: 'utf8' }).status, 2)
})
