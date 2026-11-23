#!/usr/bin/env node
// skel-check: the mechanical gate, run in an agent's worktree where the code is (orch.check calls it).
// A script, not an LLM, checks the skeleton and the code against the executable contracts.
//
//   skel-check skeleton [--dir <worktree>] [--base <ref>] [--summary <summary.md>] [--pseudo <file>|-]
//   skel-check code     [--dir <worktree>] [--base <ref>] --skeleton <ref> [--tests <ref>] [--test <cmd>] [--mutation <cmd>]
//   skel-check arch     [--dir <repo>]                       the architecture report over the whole repo (/skel:arch)
//   both stages also take --checks <json|file> (policy.json `checks`: rule id -> error|warn|off) and --arch <json|file>
//   (architecture.json); without them, the worktree's own .skel/policy.json and .skel/architecture.json if present.
//   skel-check helper ts|py|go   print the contract helper (the skeleton writes it to spec/_skel.ts, spec/_skel.py,
//                                or as the head of spec/<pkg>/contracts.go with PKG replaced)
//
// Prints one JSON object: { stage, passed, failures: [{ component, rule, detail, counterexample? }], warnings, skipped, checked }.
// Signature rules (F-*, P-*: references/functions.md, patterns.md) and architecture rules (A1-A8:
// references/architecture.md) are filed by severity: error -> failures, warn -> warnings, off -> dropped.
// Exit 0 whatever the verdict; 2 on a usage error. SKEL_CHECK_OFFLINE=1: never fall back to npx.
'use strict'
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const LIB = path.join(path.dirname(fs.realpathSync(__filename)), 'skel-lib')
const argv = process.argv.slice(2)
const opt = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined)
const stage = argv[0]
const usage = () => { console.error('usage: skel-check skeleton|code [--dir d] [--base ref] [--skeleton ref] [--tests ref] [--summary f] [--pseudo f|-] [--test cmd] [--mutation cmd] [--checks json|f] [--arch json|f] | arch [--dir d] [--arch json|f] | helper ts|py|go'); process.exit(2) }

if (stage === 'helper') {
  const f = { ts: '_skel.ts', py: '_skel.py', go: 'contracts.go.txt' }[argv[1]] ?? usage()
  process.stdout.write(fs.readFileSync(path.join(LIB, f)))
  process.exit(0)
}
if (!['skeleton', 'code', 'arch'].includes(stage)) usage()

// --dir is the agent's worktree; every check runs in a temporary worktree of its HEAD (main() switches
// `dir`), so nothing skel-check or the project's tests write lands in the agent's tree.
const origDir = path.resolve(opt('--dir') ?? '.')
let dir = origDir
// stdin: with --nonce-stdin the first line is the nonce that tags the verdict (only this process reads
// it, so nothing the checked code or the tests print can forge one); the rest is the --pseudo - text.
const stdinText = argv.includes('--nonce-stdin') || opt('--pseudo') === '-' ? fs.readFileSync(0, 'utf8') : ''
const nl = stdinText.indexOf('\n')
const nonce = argv.includes('--nonce-stdin') ? (nl < 0 ? stdinText : stdinText.slice(0, nl)).trim() || usage() : null
const stdinRest = nonce === null ? stdinText : nl < 0 ? '' : stdinText.slice(nl + 1)
const runNonce = require('node:crypto').randomUUID() // the same idea for the contract runners below
const base = opt('--base') ?? 'origin/main'
// Refs go to git as arguments: a leading "-" would make one an option.
for (const f of ['--base', '--skeleton', '--tests', '--frozen', '--skeleton-ref', '--tests-ref'])
  if (opt(f) !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._/^~-]*$/.test(opt(f))) { console.error(`skel-check: ${f} ${JSON.stringify(opt(f))} is not a ref`); process.exit(2) }
const skelRef = stage === 'code' ? (opt('--skeleton') ?? usage()) : 'HEAD'
const offline = process.env.SKEL_CHECK_OFFLINE === '1'
const failures = [], skipped = [], checked = [], warnings = []
const fail = (component, rule, detail, counterexample) =>
  failures.push(counterexample === undefined ? { component, rule, detail } : { component, rule, detail, counterexample })
const rules = require(path.join(LIB, 'rules.cjs'))
const arch = require(path.join(LIB, 'arch.cjs'))
/** --checks / --arch: inline JSON or a file; else the worktree's own .skel/ (policy.json checks, architecture.json). */
const jsonOpt = (flag, file, pick = (x) => x) => {
  const v = opt(flag)
  try {
    if (v !== undefined) return pick(JSON.parse(v.trim().startsWith('{') ? v : fs.readFileSync(path.resolve(v), 'utf8')))
    const f = path.join(path.resolve(opt('--dir') ?? '.'), '.skel', file)
    return fs.existsSync(f) ? pick(JSON.parse(fs.readFileSync(f, 'utf8'))) : null
  } catch (e) { console.error(`skel-check: ${flag}: ${e.message}`); process.exit(2) }
}
const archConf = jsonOpt('--arch', 'architecture.json')
const severity = { ...rules.DEFAULTS, ...arch.defaults(archConf), ...(archConf?.severity ?? {}), ...(jsonOpt('--checks', 'policy.json', (p) => p.checks ?? p) ?? {}) }
/** A finding filed by its rule's severity: error fails the check, warn is reported, off is dropped. */
const file = (component, rule, detail) => {
  const s = severity[rule] ?? 'error'
  if (s === 'error') fail(component, rule, detail)
  else if (s === 'warn') warnings.push({ component, rule, detail })
}
if (stage === 'arch') {
  if (!archConf) { console.error('skel-check arch: no architecture map (--arch, or .skel/architecture.json in --dir)'); process.exit(2) }
  process.stdout.write(JSON.stringify(arch.report(dir, archConf), null, 2) + '\n')
  process.exit(0)
}

const run = (cmd, args, o = {}) => spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60_000, ...o })
const have = (c) => spawnSync('sh', ['-c', `command -v ${c}`], { stdio: 'ignore' }).status === 0
function git(...a) {
  const r = run('git', a)
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${(r.stderr || '').trim()}`)
  return r.stdout
}
const refExists = (ref) => run('git', ['rev-parse', '--verify', '-q', `${ref}^{commit}`]).status === 0
const show = (ref, file) => { const r = run('git', ['show', `${ref}:${file}`]); return r.status === 0 ? r.stdout : null }
const readHead = (file) => { try { return fs.readFileSync(path.join(dir, file), 'utf8') } catch { return null } }
const norm = (s) => String(s).replace(/\s+/g, ' ').trim()
const tail = (s, n = 15) => String(s ?? '').trim().split('\n').slice(-n).join('\n')

// ---- languages -------------------------------------------------------------------------------
const LANG = (f) => (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(f) ? 'ts' : f.endsWith('.py') ? 'py' : f.endsWith('.go') ? 'go' : f.endsWith('.rs') ? 'rs' : null)
const SKELETON_BODY = { ts: /throw\s+new\s+Error\(\s*(['"`])skeleton\1\s*\)/, py: /raise\s+NotImplementedError\b/, go: /panic\(\s*"skeleton"\s*\)/, rs: /(todo|unimplemented)!\(\s*"skeleton"\s*\)/ }
const OPENS_BODY = { ts: /\{\s*$/, py: /:\s*$/, go: /\{\s*$/, rs: /\{\s*$/ }
const COMMENT = { ts: /^\s*(\/\/|\/\*|\*)/, py: /^\s*#/, go: /^\s*\/\//, rs: /^\s*\/\// }
// Logic the skeleton may not write outside a region (types, error classes and constants are fine).
const LOGIC = {
  ts: (l) => /\bfunction\b/.test(l) || /=>\s*\{/.test(l) || /^\s*(export\s+)?(const|let|var)\s+\w+\s*(:[^=]+)?=\s*(async\s*)?(\([^)]*\)|\w+)\s*=>/.test(l) ||
    (/^\s*(async\s+)?(?!constructor\b)\w+\s*\([^)]*\)\s*(:\s*[^{]+)?\{/.test(l)),
  py: (l) => (/^\s*(async\s+)?def\s/.test(l) && !/def\s+__(init|str|repr)__\b/.test(l)) || /\blambda\b/.test(l),
  go: (l) => /^\s*func\s/.test(l) && !/^\s*func\s*\([^)]*\)\s*Error\(\)\s*string/.test(l),
  rs: (l) => /^\s*(pub(\([\w:]+\))?\s+)?(const\s+)?(async\s+)?(unsafe\s+)?fn\s/.test(l),
}
// One import statement each, by its grammar: only names, braces, commas and the module string, then the
// end of the line. Nothing else may share the line or hide between the parts (a lazy [\s\S]*? once let
// `import {} from 'x'; export function backdoor() {…}` or `import os; os.system(…)` pass as imports).
const IMPORT = {
  ts: /^import\s+(?:type\s+)?(?:[\w$]+\s*,?\s*)?(?:\*\s*as\s+[\w$]+|\{[\w$\s,]*\})?\s*from\s*(['"])[^'"\n]+\1[ \t]*;?[ \t]*$|^import\s*(['"])[^'"\n]+\2[ \t]*;?[ \t]*$|^export\s+(?:\*(?:\s+as\s+[\w$]+)?|(?:type\s+)?\{[\w$\s,]*\})\s*from\s*(['"])[^'"\n]+\3[ \t]*;?[ \t]*$/gm,
  py: /^(?:from\s+[\w.]+\s+import\s+(?:\([\w\s,.]*\)|\*|[\w.]+(?:[ \t]+as[ \t]+\w+)?(?:[ \t]*,[ \t]*[\w.]+(?:[ \t]+as[ \t]+\w+)?)*)|import[ \t]+[\w.]+(?:[ \t]+as[ \t]+\w+)?(?:[ \t]*,[ \t]*[\w.]+(?:[ \t]+as[ \t]+\w+)?)*)[ \t]*(?:#[^\n]*)?$/gm,
  go: /^import[ \t]*\((?:[ \t]*\n|[ \t]*(?:[\w.]+[ \t]+)?"[^"\n]+"[ \t]*(?:\/\/[^\n]*)?\n)*[ \t]*\)[ \t]*$|^import[ \t]+(?:[\w.]+[ \t]+)?"[^"\n]+"[ \t]*$/gm,
  rs: /^[ \t]*(?:pub(?:\([\w:]+\))?[ \t]+)?use[ \t]+[\w:{}\s,*]+;[ \t]*$/gm,
}
// Test files by name. A directory alone is not enough below the root: src/test/x.ts may be product code.
const TEST_FILE = /(^|\/)__tests__\/|^tests?\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]*\.py$/
const MARKER = /^\s*(?:\/\/|#)\s*@skel:(begin|end)\s+(\S+)\s*$/

/** The @skel:begin/end regions of a file: { regions: [{ name, start, end, body }], errors }. */
function regions(text) {
  const lines = text.split('\n'), out = [], errors = []
  let cur = null
  lines.forEach((l, i) => {
    const m = l.match(MARKER)
    if (!m) return
    if (m[1] === 'begin') { if (cur) errors.push(`@skel:begin ${m[2]} inside ${cur.name}`); cur = { name: m[2], start: i } }
    else if (!cur || cur.name !== m[2]) errors.push(`@skel:end ${m[2]} without its @skel:begin`)
    else { out.push({ ...cur, end: i, body: lines.slice(cur.start + 1, i) }); cur = null }
  })
  if (cur) errors.push(`@skel:begin ${cur.name} has no @skel:end`)
  const names = out.map((r) => r.name)
  for (const n of new Set(names)) if (names.filter((x) => x === n).length > 1) errors.push(`region ${n} appears twice`)
  return { lines, regions: out, errors }
}
const hasMarkers = (text) => text.split('\n').some((l) => MARKER.test(l))
const codeLines = (body, lang) => {
  let t = body.join('\n')
  if (lang === 'py') t = t.replace(/("""|''')[\s\S]*?\1/g, '')
  if (lang === 'ts' || lang === 'rs') t = t.replace(/\/\*[\s\S]*?\*\//g, '')
  return t.split('\n').filter((l) => l.trim() && !COMMENT[lang].test(l))
}
/** The region holds a signature and the skeleton statement, nothing else. */
function skeletonOnly(r, lang) {
  const code = codeLines(r.body, lang)
  const i = code.findIndex((l) => SKELETON_BODY[lang].test(l))
  if (i < 0) return false
  if (!code.slice(i + 1).every((l) => /^[\s})\];,]*$/.test(l))) return false
  const before = code[i].split(SKELETON_BODY[lang])[0]
  return OPENS_BODY[lang].test(before) || (i > 0 && OPENS_BODY[lang].test(code[i - 1]))
}
const unfilled = (r, lang) => codeLines(r.body, lang).some((l) => SKELETON_BODY[lang].test(l))
/** A file with its region bodies taken out and its imports dropped: what the coder may not change. */
function outside(text, lang) {
  const { lines, regions: rs } = regions(text)
  const inside = new Set(rs.flatMap((r) => Array.from({ length: r.end - r.start - 1 }, (_, k) => r.start + 1 + k)))
  return lines.filter((_, i) => !inside.has(i)).join('\n').replace(IMPORT[lang], '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
}

// ---- spec parsing ------------------------------------------------------------------------------
/** Top-level comma split of a parameter list. */
function splitParams(params) {
  const out = []
  let depth = 0, cur = ''
  for (const ch of params) {
    if ('([{<'.includes(ch)) depth++
    else if (')]}>'.includes(ch) && !(ch === '>' && cur.endsWith('='))) depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  return [...out, cur].map((p) => p.trim()).filter(Boolean)
}
const arity = (params) => splitParams(params).length
const typeOf = (s) => (s == null || !String(s).trim() ? null : String(s).replace(/\s+/g, '').replace(/^['"]|['"]$/g, ''))
/** `name: T` / `name?: T` / `name T` (Go) / `name: T = d` -> T, or null when untyped. */
function paramTypes(params, go = false) {
  const list = splitParams(params)
  if (go) { // `a, b string` gives both a and b the type string
    const types = list.map((p) => p.split(/\s+/).slice(1).join(' ') || null)
    for (let i = types.length - 2; i >= 0; i--) types[i] ??= types[i + 1]
    return types.map(typeOf)
  }
  return list.map((p) => typeOf(p.match(/^[\w$.*]+\??\s*:\s*(.+?)(\s*=.*)?$/)?.[1]))
}
function tsDoc(doc) {
  const lines = doc.split('\n').map((l) => l.replace(/^\s*\*\s?/, '').trim()).filter(Boolean)
  const ensures = [], throws = []
  let prose = 0, inEnsures = false
  for (const l of lines) {
    if (/^Ensures:?$/i.test(l)) { inEnsures = true; continue }
    if (l.startsWith('@')) { inEnsures = false; const t = l.match(/^@throws\s+\{?(\w+)/); if (t) throws.push(t[1]); continue }
    if (inEnsures) ensures.push(l)
    else prose++
  }
  return { ensures, throws, prose }
}
/** Exported functions of a .d.ts stub, with their doc contract; and the error classes it declares. */
function tsStubs(text) {
  // `declare` is optional in a .d.ts: everything there is ambient.
  const fns = new Map(), classes = new Set([...text.matchAll(/export\s+(?:declare\s+)?(?:abstract\s+)?class\s+(\w+)/g)].map((m) => m[1]))
  const re = /(?:\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*)?export\s+(?:declare\s+)?(?:async\s+)?function\s+(\w+)\s*/g
  for (const m of text.matchAll(re)) {
    let i = m.index + m[0].length, depth = 1
    // Type parameters, nested ones included (`<T extends Map<K, V>>`); `=>` inside them is no closer.
    if (text[i] === '<') {
      let d = 0
      for (; i < text.length; i++) { if (text[i] === '<') d++; else if (text[i] === '>' && text[i - 1] !== '=' && --d === 0) { i++; break } }
      while (/\s/.test(text[i] ?? '')) i++
    }
    if (text[i] !== '(') continue
    i++
    const start = i
    for (; i < text.length && depth; i++) { if (text[i] === '(') depth++; else if (text[i] === ')') depth-- }
    const doc = tsDoc(m[1] ?? '')
    const prev = fns.get(m[2])
    const params = text.slice(start, i - 1)
    fns.set(m[2], prev ? { ...prev, ensures: [...prev.ensures, ...doc.ensures], throws: [...prev.throws, ...doc.throws] }
      : { name: m[2], arity: arity(params), types: paramTypes(params), returns: typeOf(text.slice(i).match(/^\s*:\s*([^;\n]+)/)?.[1]), ...doc })
  }
  return { fns: [...fns.values()], classes }
}
/** Exported functions of a Go stub file, with the doc contract and the line that proves the signature. */
function goStubs(text) {
  const lines = text.split('\n'), fns = []
  const errs = new Set([...text.matchAll(/^\s*(?:var\s+)?(Err\w+)\s*=/gm)].map((m) => m[1]))
  lines.forEach((l, i) => {
    // Balanced parameters: a func-typed parameter (`cb func(a, b int) error`) holds parentheses of its own.
    const head = l.match(/^func\s+([A-Z]\w*)\s*(?=\()/)
    if (!head) return
    const [params, after] = balanced(l, head[0].length)
    const brace = l.lastIndexOf('{')
    if (brace < after) return
    const m = [null, head[1], params, l.slice(after, brace).trim()]
    let j = i - 1
    while (j >= 0 && lines[j].startsWith('//')) j--
    const doc = lines.slice(j + 1, i).map((d) => d.replace(/^\/\/ ?/, ''))
    const ensures = [], throws = []
    let prose = 0, inEnsures = false
    for (const d of doc) {
      if (/^Ensures:?\s*$/.test(d.trim())) { inEnsures = true; continue }
      if (!d.trim()) continue
      const e = d.match(/^\s*errors\s*[—-]+\s*(.*)$/)
      if (e) throws.push(...(e[1].match(/\bErr\w+/g) ?? []))
      if (inEnsures && /^\t|^\s{2,}/.test(d)) ensures.push(d.trim())
      else if (!/^\t|^\s{2,}/.test(d)) { inEnsures = false; prose++ }
    }
    fns.push({ name: m[1], arity: arity(m[2]), types: paramTypes(m[2], true), returns: typeOf(m[3]), ensures, throws, prose, signature: `var _ func(${m[2]}) ${m[3]} = ${m[1]}` })
  })
  return { fns, classes: errs }
}
/** Balanced (…) or {…} starting at text[i] (the opening char); returns [inner, index after the close]. */
function balanced(text, i) {
  const open = text[i], close = open === '(' ? ')' : '}'
  let depth = 0, j = i
  for (; j < text.length; j++) { if (text[j] === open) depth++; else if (text[j] === close && --depth === 0) break }
  return [text.slice(i + 1, j), j + 1]
}
/** pub fns of a Rust stub (`///` doc: one prose line, `# Errors` with `Enum::Variant`, `# Ensures` with `- WHEN … THEN …`). */
function rsStubs(text) {
  const fns = [], classes = new Set()
  for (const m of text.matchAll(/enum\s+\w+\s*\{([\s\S]*?)\n\}/g)) for (const v of m[1].matchAll(/^\s*(?:#\[[^\n]*\]\s*)*([A-Z]\w*)/gm)) classes.add(v[1])
  for (const m of text.matchAll(/((?:^[ \t]*\/\/\/.*\n)*)^[ \t]*pub\s+fn\s+(\w+)\s*(?:<[^>]*>)?\s*(?=\()/gm)) {
    const [params, after] = balanced(text, m.index + m[0].length)
    const brace = text.indexOf('{', after)
    const ret = text.slice(after, brace).match(/->\s*([\s\S]+?)\s*(where\b|$)/)?.[1]?.trim() ?? null
    const [body] = balanced(text, brace)
    const doc = m[1].split('\n').map((l) => l.replace(/^\s*\/\/\/ ?/, '')).filter((l) => l.trim())
    const ensures = [], throws = []
    let prose = 0, section = null
    for (const d of doc) {
      const h = d.match(/^#\s*(\w+)/)
      if (h) { section = h[1].toLowerCase(); continue }
      if (section === 'errors') throws.push(...[...d.matchAll(/`(?:\w+::)*(\w+)`/g)].map((x) => x[1]))
      else if (section === 'ensures') ensures.push(d.replace(/^\s*-\s*/, '').trim())
      else if (!section) prose++
    }
    fns.push({ name: m[2], arity: arity(params), types: paramTypes(params), returns: typeOf(ret), paramsText: params.trim(), retText: ret,
      ensures, throws, prose, stubBody: SKELETON_BODY.rs.test(body) && !body.replace(SKELETON_BODY.rs, '').replace(/\/\/.*$/gm, '').trim() })
  }
  return { fns, classes }
}
/** A Rust contract file: examples_<fn>, strategy_<fn>, requires_/ensures_<fn>__<what> (label = its /// line), raises_<fn>__<Variant>. */
function rsContract(text) {
  const meta = {}
  for (const m of text.matchAll(/((?:^[ \t]*\/\/\/.*\n)*)^[ \t]*pub\s+fn\s+(examples|strategy|requires|ensures|raises)_(\w+?)(?:__(\w+))?\s*\(/gm)) {
    const f = (meta[m[3]] ??= { examples: 0, arbitraries: false, requires: [], ensures: [], throws: [], ids: { requires: [], ensures: [] } })
    const label = m[1].split('\n').map((l) => l.replace(/^\s*\/\/\/ ?/, '').trim()).find(Boolean) ?? m[4]
    if (m[2] === 'examples') f.examples = 1
    else if (m[2] === 'strategy') f.arbitraries = true
    else if (m[2] === 'raises') f.throws.push(m[4])
    else { f[m[2]].push(label); f.ids[m[2]].push(m[4]) }
  }
  return meta
}
/** A generated integration test: the module under check (stub or implementation) and its contract, every entry run. */
function rustTest(stubFns, meta, imp, contractAbs, code, proptest) {
  const blocks = stubFns.filter((f) => meta[f.name]).map((f) => {
    const m = meta[f.name], n = f.arity
    const vars = Array.from({ length: n }, (_, i) => `a${i}`)
    // A `&T` parameter gets a reference to the example (deref coercion covers &&str, &Vec<T> -> &[T]); others a clone.
    const pat = n ? `(${vars.join(', ')},)` : '()', args = vars.map((v, i) => (f.types[i] ?? '').startsWith('&') ? `&${v}` : `${v}.clone()`).join(', ')
    const call = (fn) => `contract::${fn}(${args})`
    return `  {
    ${code ? `let _sig: fn(${f.paramsText})${f.retText ? ` -> ${f.retText}` : ''} = imp::${f.name};` : ''}
    let mut seen = std::collections::HashSet::<String>::new();
    let mut inputs = contract::examples_${f.name}();
    ${proptest && m.arbitraries ? `{ use proptest::strategy::{Strategy, ValueTree}; let mut rn = proptest::test_runner::TestRunner::default(); for _ in 0..100 { inputs.push(contract::strategy_${f.name}().new_tree(&mut rn).unwrap().current()); } }` : ''}
    for ${pat} in inputs {
      let ce = format!("{:?}", ${n ? `(${args},)` : '()'});
      if ${m.ids.requires.length ? m.ids.requires.map((id) => `!${call(`requires_${f.name}__${id}`)}`).join(' || ') : 'false'} { continue }
      let due: Vec<&str> = vec![${m.throws.map((v) => `(${call(`raises_${f.name}__${v}`)}, "${v}")`).join(', ')}].into_iter().filter(|d: &(bool, &str)| d.0).map(|d| d.1).collect();
      let mut fail = |rule: &str, detail: String| { if seen.insert(rule.to_string()) { out.push(format!("{{\\"component\\":\\"{}\\",\\"rule\\":\\"{}\\",\\"detail\\":\\"{}\\",\\"counterexample\\":\\"{}\\"}}", "${f.name}", esc(rule), esc(&detail), esc(&ce))); } };
      let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| imp::${f.name}(${args})));
      let o = match r { Ok(o) => o, Err(p) => { let msg = p.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| p.downcast_ref::<String>().cloned()).unwrap_or_default(); fail("panic", msg); continue } };
      let err: Option<String> = ${/^Result\b/.test(f.retText ?? '') ? 'o.as_ref().err().map(|e| format!("{:?}", e))' : 'None'};
      if let Some(e) = err { if due.is_empty() { fail("unexpected error", e) } else if !due.iter().any(|v| errs_like(&e, v)) { fail(&format!("# Errors {}", due[0]), format!("expected {}, got {}", due.join(" | "), e)) } continue }
      if !due.is_empty() { fail(&format!("# Errors {}", due[0]), format!("returned {:?} instead of {}", o, due.join(" | "))); continue }
      ${m.ids.ensures.map((id, k) => `if !contract::ensures_${f.name}__${id}(${args}${n ? ', ' : ''}&o) { fail(${JSON.stringify(m.ensures[k])}, format!("result {:?}", o)); }`).join('\n      ')}
    }
  }`
  })
  return `#![allow(dead_code, unused_imports, unused_variables, unused_mut, non_snake_case)]
${imp}
mod contract { use super::imp::*; include!(${JSON.stringify(contractAbs)}); }
use imp::*;
fn esc(s: &str) -> String { s.replace('\\\\', "\\\\\\\\").replace('"', "\\\\\\"").replace('\\n', "\\\\n") }
fn errs_like(dbg: &str, v: &str) -> bool { dbg == v || dbg.starts_with(&format!("{}(", v)) || dbg.starts_with(&format!("{} ", v)) }
#[test]
fn skel_contracts() {
  let mut nonce = String::new();
  let _ = std::io::stdin().read_line(&mut nonce);
  std::panic::set_hook(Box::new(|_| {}));
  let mut out: Vec<String> = Vec::new();
${blocks.join('\n')}
  println!("\\n@@SKEL@@{}[{}]", nonce.trim(), out.join(","));
}
`
}

// ---- executing contracts ---------------------------------------------------------------------
// Each runner reads runNonce from its stdin before the checked code loads, and tags its one result line
// with it: output the implementation prints (a fake `@@SKEL@@[]`) is not a result. Exactly one line counts.
const TAG = `@@SKEL@@${runNonce}`
const marked = (out) => {
  const hits = String(out).split('\n').filter((l) => l.startsWith(TAG))
  return hits.length === 1 ? JSON.parse(hits[0].slice(TAG.length)) : null
}
const runnerInput = { input: `${runNonce}\n` }

/** Run TS contracts (and, with impl paths, check them) in Node: the repo's tsx, else Node's type stripping, else npx tsx. */
function runTs(jobs) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skel-check-'))
  const entry = path.join(tmp, 'entry.mjs')
  fs.writeFileSync(entry, `import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
const nonce = readFileSync(0, 'utf8').trim()
const url = (p) => pathToFileURL(p).href
const { check, describe } = await import(url(process.env.SKEL_LIB_TS))
let fc = null
if (process.env.SKEL_FC) try { const m = await import(url(process.env.SKEL_FC)); fc = m.default?.sample ? m.default : m } catch {}
const out = []
for (const j of JSON.parse(process.env.SKEL_JOBS)) {
  try {
    const c = await import(url(j.contract))
    out.push({ ...j, meta: describe(c), failures: j.impl ? await check(await import(url(j.impl)), c, { component: j.component, fc }) : [] })
  } catch (e) { out.push({ ...j, error: String(e?.stack ?? e).split('\\n').slice(0, 4).join(' | ') }) }
}
console.log('\\n@@SKEL@@' + nonce + JSON.stringify(out))
`)
  let fcPath = ''
  try { fcPath = require.resolve('fast-check', { paths: [dir] }) } catch {}
  if (!fcPath && jobs.some((j) => j.impl)) skipped.push('fast-check not in the repo: contracts ran on their examples only')
  const env = { ...process.env, SKEL_LIB_TS: path.join(LIB, '_skel.ts'), SKEL_JOBS: JSON.stringify(jobs), SKEL_FC: fcPath }
  const local = path.join(dir, 'node_modules', '.bin', 'tsx')
  const tries = [
    ...(fs.existsSync(local) ? [[local, [entry]]] : []),
    [process.execPath, ['--experimental-strip-types', '--no-warnings', entry]],
    ...(!offline && have('npx') ? [['npx', ['--yes', 'tsx@4', entry]]] : []),
  ]
  let last = ''
  try {
    for (const [cmd, args] of tries) {
      const r = run(cmd, args, { env, ...runnerInput })
      const res = r.stdout && marked(r.stdout)
      // A module the runtime cannot load (extensionless imports, path aliases): try the next runtime.
      if (res && !res.some((x) => /ERR_MODULE_NOT_FOUND|ERR_UNKNOWN_FILE_EXTENSION|ERR_UNSUPPORTED/.test(x.error ?? ''))) return res
      last = res ? res.map((x) => x.error).filter(Boolean).join('; ') : tail(r.stderr || r.stdout)
    }
    throw new Error(`cannot run the TypeScript contracts: ${last}`)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

function runPy(jobs) {
  const code = `
import importlib, importlib.util, json, os, sys
nonce = sys.stdin.readline().strip()
root = os.getcwd(); sys.path[:0] = [root, os.path.join(root, "src")]
s = importlib.util.spec_from_file_location("skel_lib", os.environ["SKEL_LIB_PY"]); lib = importlib.util.module_from_spec(s); s.loader.exec_module(lib)
try:
    import hypothesis.strategies as st
except Exception:
    st = None
out = []
for j in json.loads(os.environ["SKEL_JOBS"]):
    r = dict(j)
    try:
        c = importlib.import_module(j["contractMod"])
        r["meta"] = lib.describe(c)
        r["errors"] = [n for n, v in vars(c).items() if isinstance(v, type) and issubclass(v, BaseException)]
        r["failures"] = lib.check(importlib.import_module(j["implMod"]), c, j["component"], st) if j.get("implMod") else []
        r["hypothesis"] = st is not None
    except Exception as e:
        r["error"] = f"{type(e).__name__}: {e}"
    out.append(r)
print("\\n@@SKEL@@" + nonce + json.dumps(out))
`
  const r = run('python3', ['-c', code], { ...runnerInput, env: { ...process.env, SKEL_LIB_PY: path.join(LIB, '_skel.py'), SKEL_JOBS: JSON.stringify(jobs), PYTHONDONTWRITEBYTECODE: '1' } })
  const res = r.stdout && marked(r.stdout)
  if (!res) throw new Error(`cannot run the Python contracts: ${tail(r.stderr || r.stdout)}`)
  if (jobs.some((j) => j.implMod) && !res.some((x) => x.hypothesis)) skipped.push('hypothesis not installed: contracts ran on their examples only')
  return res
}

/** Run a Go package's SkelContracts: in spec/<pkg> for the metadata, in <pkg> (with the stub signatures) to check. */
function runGo(specDir, implDir, signatures) {
  const contracts = fs.readFileSync(path.join(dir, specDir, 'contracts.go'), 'utf8')
  const pkg = contracts.match(/^package\s+(\w+)/m)?.[1]
  const where = implDir ?? specDir
  const runner = fs.readFileSync(path.join(LIB, 'skel_run_test.go.txt'), 'utf8').replace('__PKG__', pkg).replace('__SIGNATURES__', implDir ? signatures.join('\n') : '')
  const written = [path.join(dir, where, 'zz_skel_run_test.go'), ...(implDir ? [path.join(dir, implDir, 'zz_skel_contracts_test.go')] : [])]
  try {
    fs.writeFileSync(written[0], runner)
    if (implDir) fs.writeFileSync(written[1], contracts)
    // Built, then run directly: `go test` does not hand its stdin to the test binary, and the nonce travels there.
    const bin = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skel-go-')), 'skel.test')
    written.push(path.dirname(bin))
    const env = { ...process.env, ...(implDir ? {} : { SKEL_META: '1' }) }
    const b = run('go', ['test', '-c', '-o', bin, `./${where}/`], { env })
    if (b.status !== 0) throw new Error(tail(b.stdout + b.stderr))
    const r = run(bin, ['-test.v', '-test.count=1', '-test.run', '^TestSkelContracts$'], { ...runnerInput, env, cwd: path.join(dir, where) })
    const res = marked(r.stdout)
    if (!res) throw new Error(tail(r.stdout + r.stderr))
    return res
  } finally { for (const f of written) fs.rmSync(f, { recursive: true, force: true }) }
}

function tsc(files) {
  const bin = [path.join(dir, 'node_modules', '.bin', 'tsc')].find((p) => fs.existsSync(p))
  const cmd = bin ? [bin, []] : have('tsc') ? ['tsc', []] : !offline && have('npx') ? ['npx', ['--yes', '-p', 'typescript@5', 'tsc']] : null
  if (!cmd) return skipped.push('tsc: no TypeScript compiler (repo, PATH or npx)')
  const conf = path.join(dir, '.skel-check.tsconfig.json')
  fs.writeFileSync(conf, JSON.stringify({
    ...(fs.existsSync(path.join(dir, 'tsconfig.json')) ? { extends: './tsconfig.json' } : {}),
    compilerOptions: { noEmit: true, allowImportingTsExtensions: true, allowJs: true, checkJs: false, strict: true, skipLibCheck: true, target: 'es2022', module: 'esnext', moduleResolution: 'bundler', composite: false, incremental: false },
    files, include: [],
  }))
  try {
    const r = run(cmd[0], [...cmd[1], '-p', conf])
    if (r.status === 0) return
    const errs = (r.stdout + r.stderr).split('\n').filter((l) => /error TS\d+/.test(l))
    for (const e of errs.slice(0, 10)) fail(e.split('(')[0].trim(), 'tsc', e.trim())
    if (!errs.length) fail('spec/', 'tsc', tail(r.stdout + r.stderr))
  } finally { fs.rmSync(conf, { force: true }) }
}

// ---- the checks ------------------------------------------------------------------------------
function changed(from, to) {
  return git('diff', '--name-status', '--no-renames', `${from}...${to}`).split('\n').filter(Boolean).map((l) => { const [s, f] = l.split('\t'); return { status: s, file: f } })
}

/** An existing file the skeleton only registered the new module in: added lines are imports or `mod x;`, none removed. */
function declOnly(file) {
  const lang = LANG(file)
  if (!lang) return false
  const diff = git('diff', '-U0', `${base}...HEAD`, '--', file).split('\n').filter((l) => /^[+-](?![+-])/.test(l))
  return diff.length > 0 && diff.every((l) => l[0] === '+' && (!l.slice(1).trim() || /^\s*(pub\s+)?mod\s+\w+;\s*$/.test(l.slice(1)) ||
    l.slice(1).replace(IMPORT[lang], '').trim() === '' || /^\s*export\s+(\*|\{[^}]*\})\s+from\s/.test(l.slice(1))))
}

function main() {
  if (!fs.existsSync(path.join(dir, '.git'))) return fail(dir, 'worktree', 'not a git worktree')
  const dirty = git('status', '--porcelain', '--untracked-files=no').trim()
  if (dirty) return fail('worktree', 'uncommitted', `commit first:\n${tail(dirty, 10)}`)
  for (const ref of [base, skelRef]) if (!refExists(ref)) return fail(ref, 'ref', `unknown ref ${ref}`)
  const sha = (ref) => git('rev-parse', `${ref}^{commit}`).trim()
  result.head = sha('HEAD')
  // The frozen commits: the approved skeleton (and tests) by sha; a branch that moved after approval fails.
  const frozen = opt('--frozen')
  if (stage === 'skeleton' && frozen && (!refExists(frozen) || sha(frozen) !== result.head))
    fail('skeleton', 'skeleton-moved', `the skeleton was approved at ${frozen.slice(0, 12)} and is now at ${result.head.slice(0, 12)}: no skeleton commits after the user's yes (a change goes through the user, then approval and skeletonUpdated)`)
  for (const [flag, of] of [['--skeleton-ref', skelRef], ['--tests-ref', opt('--tests')]]) {
    const ref = opt(flag)
    if (stage === 'code' && ref && of && refExists(ref) && refExists(of) && sha(ref) !== sha(of))
      fail(ref, flag === '--skeleton-ref' ? 'skeleton-moved' : 'tests-moved', `${ref} is at ${sha(ref).slice(0, 12)}, the approved commit is ${sha(of).slice(0, 12)}: it moved after approval; checked against the approved commit`)
  }
  // A temporary worktree of the committed HEAD, beside the agent's: temp files, builds and the project's
  // tests write there. Untracked ignored things the checks need (node_modules, generated code) are linked.
  // realpath: macOS's tmpdir is a symlink, and tools that print paths relative to the cwd would climb out of it.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'skel-check-wt-')))
  scratch = { root, wt: path.join(root, 'wt') }
  git('-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '-q', '--detach', scratch.wt, 'HEAD')
  for (const entry of git('ls-files', '--others', '--ignored', '--exclude-standard', '--directory').split('\n').filter(Boolean)) {
    const rel = entry.replace(/\/$/, ''), to = path.join(scratch.wt, rel)
    if (rel.split('/').includes('..') || fs.existsSync(to) || !fs.existsSync(path.dirname(to))) continue
    try { fs.symlinkSync(path.join(origDir, rel), to) } catch {}
  }
  dir = scratch.wt

  // What the skeleton changed: spec/ files and marker files, read from the skeleton's commit.
  const skel = changed(base, skelRef).filter((c) => c.status !== 'D')
  const specFiles = skel.map((c) => c.file).filter((f) => f.startsWith('spec/'))
  const implFiles = skel.map((c) => c.file).filter((f) => !f.startsWith('spec/') && LANG(f) && hasMarkers(show(skelRef, f) ?? ''))
  if (!specFiles.length) return fail('spec/', 'no-spec', `the skeleton (${base}...${skelRef}) adds nothing under spec/`)

  if (stage === 'skeleton') {
    for (const c of changed(base, 'HEAD')) {
      if (c.file.startsWith('spec/')) continue
      if (!implFiles.includes(c.file) && declOnly(c.file)) continue
      if (!implFiles.includes(c.file)) { fail(c.file, 'outside-spec', `the skeleton may change only spec/ and implementation files with @skel regions (${c.status})`); continue }
      const lang = LANG(c.file), text = readHead(c.file) ?? ''
      const { regions: rs, errors, lines } = regions(text)
      for (const e of errors) fail(c.file, 'markers', e)
      for (const r of rs) if (!skeletonOnly(r, lang)) fail(`${c.file}:${r.name}`, 'region-not-empty', `the body must be only ${SKELETON_BODY[lang].source.replace(/\\/g, '')}`)
      const inside = new Set(rs.flatMap((r) => Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k)))
      const added = []
      for (const h of git('diff', '-U0', `${base}...HEAD`, '--', c.file).matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm))
        for (let k = 0; k < Number(h[2] ?? 1); k++) added.push(Number(h[1]) - 1 + k)
      for (const i of added) if (!inside.has(i) && lines[i] !== undefined && !COMMENT[lang].test(lines[i]) && LOGIC[lang](lines[i]))
        fail(`${c.file}:${i + 1}`, 'outside-region-logic', `logic outside a @skel region: ${lines[i].trim()}`)
    }
  } else {
    const testsRef = opt('--tests')
    const testFiles = new Set(testsRef && refExists(testsRef) ? changed(skelRef, testsRef).map((c) => c.file) : [])
    // The tester's files are the independent check: the coder merges them and never edits them.
    if (testFiles.size) {
      const edited = git('diff', '--name-only', testsRef, 'HEAD', '--', ...testFiles).split('\n').filter(Boolean)
      for (const f of edited) fail(f, 'tests-changed', `differs from ${testsRef} (or is not merged): the tester's files stay as written`)
    }
    for (const c of changed(skelRef, 'HEAD')) {
      if (c.file.startsWith('spec/')) {
        if (!(c.status === 'A' && c.file.endsWith('.check.ts'))) fail(c.file, 'spec-changed', `spec/ is frozen; only new *.check.ts may be added (${c.status})`)
        continue
      }
      if (implFiles.includes(c.file)) continue // compared region by region below
      if (testFiles.has(c.file)) continue // compared with the tester's commit above
      // New test files are the coder's own; the tests that were there before are the check, never edited or removed.
      if (TEST_FILE.test(c.file)) {
        if (c.status !== 'A') fail(c.file, 'tests-existing-changed', `an existing test may not be changed or deleted (${c.status}); add new test files, and ask (question.md) if an existing test is wrong`)
        continue
      }
      fail(c.file, 'outside-skeleton', `the coder writes only inside @skel regions (+ imports) and new test files (${c.status})`)
    }
    for (const f of implFiles) {
      const lang = LANG(f), before = show(skelRef, f) ?? '', now = readHead(f)
      if (now === null) { fail(f, 'markers', 'the file is gone'); continue }
      const b = regions(before), a = regions(now)
      for (const e of a.errors) fail(f, 'markers', e)
      const want = b.regions.map((r) => r.name).sort().join(','), got = a.regions.map((r) => r.name).sort().join(',')
      if (want !== got) fail(f, 'markers', `regions [${got}], the skeleton has [${want}]`)
      for (const r of a.regions) if (unfilled(r, lang)) fail(`${f}:${r.name}`, 'region-unfilled', 'still the skeleton body')
      if (outside(before, lang) !== outside(now, lang)) fail(f, 'outside-region-changed', 'code outside the @skel regions changed (only imports may)')
    }
  }

  // Inventory of the spec: per language, its functions and their contracts.
  const fns = [] // { component, lang, name, arity, ensures, throws, prose, meta, region }
  const regionNames = new Map(implFiles.map((f) => [f, new Set(regions(readHead(f) ?? '').regions.map((r) => r.name))]))
  const inRegions = (implFile, name) => implFile && regionNames.get(implFile)?.has(name)
  const helper = (file, lib) => {
    const t = readHead(file)
    if (t === null) fail(file, 'helper', `missing: write it with \`skel-check helper ${lib.endsWith('.py') ? 'py' : 'ts'} > ${file}\``)
    else if (t !== fs.readFileSync(path.join(LIB, lib), 'utf8')) fail(file, 'helper', 'differs from the shipped helper; rewrite it with skel-check helper')
  }

  // TypeScript: spec/<p>.d.ts + spec/<p>.contract.ts, implementation <p>.{ts,js,…}
  const stubs = specFiles.filter((f) => f.endsWith('.d.ts'))
  if (stubs.length) {
    helper('spec/_skel.ts', '_skel.ts')
    const tsFiles = [...new Set([...stubs, ...specFiles.filter((f) => f.endsWith('.contract.ts')), 'spec/_skel.ts',
      ...(stage === 'code' ? git('ls-files', '--', 'spec/*.check.ts').split('\n').filter(Boolean) : [])])].filter((f) => fs.existsSync(path.join(dir, f)))
    // Skeleton: the agent wrote both the stub and the empty source file, so they must already agree on
    // types (error classes, constants, signatures). A temporary .check.ts proves it, as the coder's will.
    const temp = []
    if (stage === 'skeleton') for (const stub of stubs) {
      const p = stub.slice('spec/'.length, -'.d.ts'.length)
      const impl = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs'].map((e) => p + e).find((f) => implFiles.includes(f))
      if (!impl) continue
      const file = `spec/${p}.skel-check.ts`
      let rel = path.relative(path.dirname(path.join(dir, file)), path.join(dir, impl))
      if (!rel.startsWith('.')) rel = `./${rel}`
      fs.writeFileSync(path.join(dir, file), `import type * as Spec from './${path.basename(p)}'\nimport * as Impl from '${rel}'\nexport const matches: typeof Spec = Impl\n`)
      temp.push(file)
    }
    try { tsc([...tsFiles, ...temp]) } finally { for (const f of temp) fs.rmSync(path.join(dir, f), { force: true }) }
    const jobs = []
    for (const stub of stubs) {
      const p = stub.slice('spec/'.length, -'.d.ts'.length)
      const contract = `spec/${p}.contract.ts`
      const impl = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs'].map((e) => p + e).find((f) => fs.existsSync(path.join(dir, f)))
      const { fns: sf, classes } = tsStubs(readHead(stub) ?? '')
      if (!sf.length) continue
      if (!fs.existsSync(path.join(dir, contract))) { fail(stub, 'no-contract', `no ${contract}`); continue }
      if (stage === 'code' && !fs.existsSync(path.join(dir, `spec/${p}.check.ts`))) fail(stub, 'no-check', `no spec/${p}.check.ts proving the signatures`)
      if (stage === 'code' && !impl) fail(p, 'no-implementation', `no ${p}.ts or .js`)
      jobs.push({ contract: path.join(dir, contract), impl: stage === 'code' && impl ? path.join(dir, impl) : null, component: impl ?? p })
      for (const f of sf) fns.push({ ...f, lang: 'ts', component: `${stub}:${f.name}`, contractFile: contract, implFile: impl, declared: classes })
    }
    const all = new Set(stubs.flatMap((s) => [...tsStubs(readHead(s) ?? '').classes]))
    for (const f of fns) if (f.lang === 'ts') f.declared = all
    if (jobs.length) for (const r of runTs(jobs)) {
      if (r.error) { fail(path.relative(dir, r.contract), 'contract-load', r.error); continue }
      failures.push(...r.failures)
      const mine = fns.filter((f) => f.lang === 'ts' && path.join(dir, f.contractFile) === r.contract)
      for (const f of mine) f.meta = r.meta[f.name]
      for (const n of Object.keys(r.meta)) if (!mine.some((f) => f.name === n)) fail(`${path.relative(dir, r.contract)}:${n}`, 'contract-without-stub', `${n} has a contract but no stub`)
    }
  }

  // Python: spec/<p>_contract.py holds the stubs and their decorators; implementation <p>.py
  const pyContracts = specFiles.filter((f) => f.endsWith('_contract.py'))
  if (pyContracts.length) {
    helper('spec/_skel.py', '_skel.py')
    const jobs = pyContracts.map((c) => {
      const p = c.slice('spec/'.length, -'_contract.py'.length)
      const impl = fs.existsSync(path.join(dir, `${p}.py`)) ? `${p}.py` : null
      if (stage === 'code' && !impl) fail(p, 'no-implementation', `no ${p}.py`)
      return { contract: c, contractMod: c.slice(0, -3).replaceAll('/', '.'), implMod: stage === 'code' && impl ? p.replaceAll('/', '.') : null, implFile: impl, component: impl ?? p }
    })
    for (const r of runPy(jobs)) {
      if (r.error) { fail(r.contract, 'contract-load', r.error); continue }
      failures.push(...r.failures)
      for (const [name, m] of Object.entries(r.meta))
        fns.push({ lang: 'py', name, component: `${r.contract}:${name}`, arity: m.params.length, types: m.types.map(typeOf), returns: typeOf(m.returns),
          ensures: m.ensures, throws: m.throws, prose: m.docLines, meta: m, implFile: r.implFile, declared: new Set(r.errors) })
    }
  }

  // Go: spec/<pkg>/*.go stubs + spec/<pkg>/contracts.go; implementation <pkg>/
  for (const cf of specFiles.filter((f) => f.endsWith('/contracts.go'))) {
    const specDir = path.dirname(cf), implDir = specDir.slice('spec/'.length)
    const stubFns = fs.readdirSync(path.join(dir, specDir)).filter((f) => f.endsWith('.go') && f !== 'contracts.go' && !f.endsWith('_test.go'))
      .map((f) => goStubs(fs.readFileSync(path.join(dir, specDir, f), 'utf8')))
    const declared = new Set(stubFns.flatMap((s) => [...s.classes]))
    const implFile = implFiles.find((f) => path.dirname(f) === implDir)
    try {
      const meta = runGo(specDir, null, []).meta
      if (stage === 'code') failures.push(...runGo(specDir, implDir, stubFns.flatMap((s) => s.fns.map((f) => f.signature))).failures.map((x) => ({ ...x, component: `${implDir}:${x.component}` })))
      for (const f of stubFns.flatMap((s) => s.fns)) fns.push({ ...f, lang: 'go', component: `${specDir}:${f.name}`, meta: meta[f.name], implFile, declared })
      for (const n of Object.keys(meta)) if (!stubFns.some((s) => s.fns.some((f) => f.name === n))) fail(`${cf}:${n}`, 'contract-without-stub', `${n} has a contract but no stub`)
    } catch (e) { fail(cf, 'contract-load', String(e.message ?? e)) }
  }

  // Rust: spec/<p>.rs stubs (todo!("skeleton") bodies) + spec/<p>_contract.rs predicate fns; implementation <p>.rs
  const rsStubFiles = specFiles.filter((f) => f.endsWith('.rs') && !f.endsWith('_contract.rs'))
  if (rsStubFiles.length) {
    const cargoToml = readHead('Cargo.toml') ?? ''
    if (!have('cargo')) skipped.push('cargo not installed: Rust contracts were only parsed, not compiled or run')
    else if (stage === 'skeleton') { const r = run('cargo', ['check', '-q']); if (r.status !== 0) fail('Cargo.toml', 'cargo-check', tail(r.stderr || r.stdout)) }
    const crate = cargoToml.match(/^\s*name\s*=\s*"([^"]+)"/m)?.[1]?.replaceAll('-', '_')
    for (const stub of rsStubFiles) {
      const p = stub.slice('spec/'.length, -'.rs'.length), contract = `spec/${p}_contract.rs`, impl = `${p}.rs`
      const { fns: sf, classes } = rsStubs(readHead(stub) ?? '')
      for (const f of sf) if (stage === 'skeleton' && !f.stubBody) fail(`${stub}:${f.name}`, 'stub-body', 'the stub body must be only todo!("skeleton")')
      const ctext = readHead(contract)
      if (ctext === null) { if (sf.length) fail(stub, 'no-contract', `no ${contract}`); continue }
      const meta = rsContract(ctext)
      for (const f of sf) fns.push({ ...f, lang: 'rs', component: `${stub}:${f.name}`, meta: meta[f.name], implFile: fs.existsSync(path.join(dir, impl)) ? impl : null, declared: classes })
      for (const n of Object.keys(meta)) if (!sf.some((f) => f.name === n)) fail(`${contract}:${n}`, 'contract-without-stub', `${n} has a contract but no stub`)
      if (!have('cargo')) continue
      const mod = path.basename(p)
      const lib = readHead('src/lib.rs') ?? ''
      const imp = stage === 'skeleton' ? `#[path = ${JSON.stringify(path.join(dir, stub))}] mod imp;`
        : crate && impl === `src/${mod}.rs` && new RegExp(`pub\\s+mod\\s+${mod}\\b`).test(lib) ? `use ${crate}::${mod} as imp;` : `#[path = ${JSON.stringify(path.join(dir, impl))}] mod imp;`
      const testsDir = path.join(dir, 'tests'), made = !fs.existsSync(testsDir), name = `zz_skel_${mod}`
      fs.mkdirSync(testsDir, { recursive: true })
      fs.writeFileSync(path.join(testsDir, `${name}.rs`), rustTest(sf, meta, imp, path.join(dir, contract), stage === 'code', /\bproptest\b/.test(cargoToml)))
      try {
        const r = run('cargo', ['test', '-q', '--test', name, ...(stage === 'skeleton' ? ['--no-run'] : ['--', '--nocapture'])], runnerInput)
        if (stage === 'skeleton') { if (r.status !== 0) fail(contract, 'contract-load', tail(r.stderr || r.stdout, 20)) }
        else {
          const res = marked(r.stdout)
          if (!res) fail(contract, 'contract-load', tail(r.stderr || r.stdout, 20))
          else failures.push(...res.map((x) => ({ ...x, component: `${impl}:${x.component}` })))
          if (!/^\s*proptest\b/m.test(cargoToml) && Object.values(meta).some((m) => m.arbitraries)) skipped.push('proptest not in Cargo.toml: Rust contracts ran on their examples only')
        }
      } finally { made ? fs.rmSync(testsDir, { recursive: true, force: true }) : fs.rmSync(path.join(testsDir, `${name}.rs`), { force: true }) }
    }
  }

  // A spec with no function found is a parser miss or a stub format skel-check does not know: never a pass.
  if (!fns.length) fail('spec/', 'no-functions', `no exported function found in ${specFiles.join(', ')}: use the stub forms in references/contracts.md`)

  // Per function: a contract, labels and errors in step with the stub, a region, a terse doc.
  for (const f of fns) {
    checked.push(f.component)
    if (implFiles.length && !inRegions(f.implFile, f.name)) fail(f.component, 'no-region', `no @skel:begin ${f.name} region in ${f.implFile ?? 'the implementation file'}`)
    if (!f.meta) { fail(f.component, 'no-contract', `${f.name} has no contract entry`); continue }
    if (!f.meta.examples && !f.meta.arbitraries) fail(f.component, 'no-inputs', 'the contract lists no examples to run')
    if (f.lang !== 'py') {
      const doc = new Set(f.ensures.map(norm)), pred = new Set(f.meta.ensures.map(norm))
      for (const e of doc) if (!pred.has(e)) fail(f.component, 'ensures-without-predicate', `Ensures "${e}" has no predicate (labels must match word for word)`)
      for (const e of pred) if (!doc.has(e)) fail(f.component, 'predicate-without-ensures', `predicate "${e}" is not an Ensures line of the stub`)
      for (const t of f.throws) if (!f.meta.throws.includes(t)) fail(f.component, 'throws-without-predicate', `@throws ${t} has no throws entry`)
      for (const t of f.meta.throws) if (!f.throws.includes(t)) fail(f.component, 'predicate-without-throws', `throws entry ${t} is not a @throws of the stub`)
    }
    for (const t of new Set([...f.throws, ...f.meta.throws])) if (!f.declared.has(t)) fail(f.component, 'undeclared-error', `${t} is not declared in spec/`)
    for (const e of [...f.meta.ensures, ...f.meta.requires]) {
      if (e.length > 100) fail(f.component, 'terse', `contract line over 100 characters: "${e.slice(0, 60)}…"`)
    }
    for (const e of f.meta.ensures) if (!/(^|\s)(WHEN|КОГДА)\s.+\s(THEN|ТО)(\s|$)/.test(e)) fail(f.component, 'ensures-format', `"${e}" is not WHEN … THEN …`)
    if (f.prose > 1) fail(f.component, 'terse', `${f.prose} lines of prose in the doc; one line`)
  }

  if (stage === 'skeleton') {
    // The signature rules (references/functions.md, patterns.md [check] tables) over every stub.
    const stubLang = (f) => f.endsWith('.d.ts') ? 'ts' : f.endsWith('_contract.py') ? 'py'
      : f.endsWith('.go') && !f.endsWith('/contracts.go') && !f.endsWith('_test.go') ? 'go' : f.endsWith('.rs') && !f.endsWith('_contract.rs') ? 'rs' : null
    // spec/src/x.d.ts stands for src/x.ts (contracts and Python/Rust stubs likewise).
    const mirror = (f) => f.slice('spec/'.length).replace(/\.d\.ts$|\.contract\.ts$/, '.ts').replace(/_contract\.(py|rs)$/, '.$1')
    const stubs = specFiles.filter(stubLang).map((f) => ({ file: f, lang: stubLang(f), text: readHead(f) ?? '' }))
    const meta = new Map(fns.filter((f) => f.meta).map((f) => [f.component, f.meta]))
    const componentOf = (lang, f, n) => `${lang === 'go' ? path.dirname(f) : f}:${n}`
    for (const x of rules.findings(stubs, meta, componentOf)) file(x.component, x.rule, x.detail)
    // F-dup: the code before the skeleton (a scan of the base), plus codegraph's index of the worktree when it has one.
    // The file a stub mirrors is the one it changes, so its own functions are no duplicates.
    const before = git('ls-tree', '-r', '--name-only', base).split('\n')
      .filter((f) => LANG(f) && !f.startsWith('spec/') && !TEST_FILE.test(f) && !/(^|\/)(node_modules|vendor|target|dist|build)\//.test(f)).slice(0, 5000)
    const own = new Set([...stubs.map((s) => mirror(s.file)), ...implFiles])
    const codegraph = have('codegraph') && fs.existsSync(path.join(dir, '.codegraph'))
    const indexed = (n) => { try { return JSON.parse(run('codegraph', ['query', n, '-j', '-l', '10', '-k', 'function', '-p', dir]).stdout).map((x) => x.node) } catch { return [] } }
    for (const x of rules.duplicates(stubs, before.filter((f) => !own.has(f)).map((f) => ({ file: f, lang: LANG(f), text: show(base, f) ?? '' })), componentOf,
      (n) => codegraph ? indexed(n).filter((x) => x.isExported && !x.filePath.startsWith('spec/') && !own.has(x.filePath)).map((x) => ({ name: x.name, file: x.filePath })) : []))
      file(x.component, x.rule, x.detail)
    // The architecture map: each stub names its module; stubs and contracts import as the source file they
    // mirror would, the region files as themselves.
    if (archConf) {
      if (changed(base, 'HEAD').some((c) => c.file === 'spec/ARCHITECTURE.md')) fail('spec/ARCHITECTURE.md', 'architecture-doc', 'the architecture map changes only through the user (skel arch render), never in a task')
      const sources = specFiles.filter((f) => arch.LANG(f) && !/(^|\/)_skel\.(ts|py)$/.test(f)).map((f) => ({ file: mirror(f), text: readHead(f) ?? '', component: f }))
      for (const x of arch.declared(stubs.map((s) => ({ ...s, file: mirror(s.file), component: s.file })), archConf)) file(x.component, x.rule, x.detail)
      for (const x of arch.check(dir, archConf, [...sources, ...implFiles.map((f) => ({ file: f, text: readHead(f) ?? '' }))])) file(x.component, x.rule, x.detail)
    }
    const inv = readHead('spec/INVARIANTS.md')
    if (inv !== null) for (const s of inv.split(/^## /m).slice(1)) {
      const [head, ...body] = s.split('\n').map((l) => l.trim()).filter(Boolean)
      if (!/^I\d+\s+[—–-]+\s+\S/.test(head)) fail('spec/INVARIANTS.md', 'invariants-format', `"## ${head}" is not "## I<n> — <title>"`)
      if (!body.some((l) => /^Must agree:\s*\S/.test(l)) || body.filter((l) => !/^Must agree:/.test(l)).length < 1) fail('spec/INVARIANTS.md', 'invariants-format', `"## ${head}": needs the rule and a "Must agree:" line`)
    }
    const sumFile = opt('--summary')
    const summary = sumFile ? (() => { try { return fs.readFileSync(path.resolve(sumFile), 'utf8') } catch { return null } })() : null
    if (sumFile && summary === null) fail('summary.md', 'planned-tests', 'no summary.md yet')
    else if (summary !== null) {
      const s = norm(summary)
      for (const f of fns) if (f.meta) {
        for (const e of f.meta.ensures) if (!s.includes(norm(e))) fail(f.component, 'planned-tests', `no planned test for "${e}" in summary.md (quote the line)`)
        for (const t of f.meta.throws) if (!s.includes(t)) fail(f.component, 'planned-tests', `no planned test for ${t} in summary.md`)
      }
    }
    const pseudoOpt = opt('--pseudo')
    if (pseudoOpt) comparePseudo(pseudoOpt === '-' ? stdinRest : fs.readFileSync(path.resolve(pseudoOpt), 'utf8'), fns)
  } else {
    // The architecture map over the change's source files (not spec/, not tests), plus a linter the repo configured.
    if (archConf) {
      const src = changed(base, 'HEAD').filter((c) => c.status !== 'D' && arch.LANG(c.file) && !c.file.startsWith('spec/') && !arch.TEST.test(c.file)).map((c) => c.file)
      for (const x of arch.check(dir, archConf, src.map((f) => ({ file: f, text: readHead(f) ?? '' })))) file(x.component, x.rule, x.detail)
      const l = arch.linters(dir, src)
      skipped.push(...l.skipped)
      for (const x of l.out) (x.severity === 'error' ? fail : (c, r, d) => warnings.push({ component: c, rule: r, detail: d }))(x.component, x.rule, x.detail)
    }
    // The project's own commands, outside any test runner that started this script.
    const { NODE_TEST_CONTEXT, ...env } = process.env
    const test = opt('--test') ?? autoTest()
    if (test) {
      const r = run('sh', ['-c', test], { env })
      if (r.status !== 0) fail('tests', 'tests', `\`${test}\` exited ${r.status}:\n${tail(r.stdout + r.stderr)}`)
    } else skipped.push('tests: no test command found (set projects.json check.<workspace>.test)')
    const mutation = opt('--mutation')
    if (mutation) {
      const r = run('sh', ['-c', mutation], { env })
      result.mutation = tail(r.stdout + r.stderr, 3)
      if (r.status !== 0) fail('mutation', 'mutation', `\`${mutation}\` exited ${r.status}:\n${tail(r.stdout + r.stderr)}`)
    }
  }
}

function autoTest() {
  const pkg = readHead('package.json')
  if (pkg && JSON.parse(pkg).scripts?.test) return 'npm test --silent'
  if (readHead('go.mod') !== null) return 'go test ./...'
  if ((readHead('pyproject.toml') !== null || readHead('pytest.ini') !== null) && run('python3', ['-c', 'import pytest']).status === 0) return 'python3 -m pytest -q'
  return null
}

/**
 * Human mode: the person's description is the source, in any of three forms per function: pseudocode
 * `name(a, b) -> result` with @requires/@ensures/@raises lines, a typed signature in the project's
 * language (`def f(x: str) -> T:`, `function f(x: T): R`, `func F(x T) R`) with a docstring, or free
 * prose (no signature: the formalizer proposes one, and only the accepted signature is checked).
 * Matched 1:1: function names (case aside, for Go), arity, the types where the description gives them,
 * the number of @requires and @ensures, and the @raises error names. The prose language is free.
 */
function parsePseudo(text) {
  const fences = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1])
  const out = []
  let cur = null, pending = { requires: 0, ensures: 0, raises: [] }
  const add = (to, d) => { d[1] === 'raises' ? to.raises.push(d[2].split(/\s+/)[0]) : to[d[1]]++ }
  for (const line of (fences.length ? fences.join('\n') : text).split('\n')) {
    // A doc comment line (`///`, `/**`, ` * `) belongs to the function after it; an indented line to the one before.
    const doc = line.match(/^\s*(?:\/\/\/|\/\*\*|\*)\s*@(requires|ensures|raises)\b\s*(.*)$/)
    if (doc) { add(pending, doc); continue }
    const d = line.match(/^\s+@(requires|ensures|raises)\b\s*(.*)$/)
    if (d) { if (cur) add(cur, d); continue }
    // `# ? assumed: …`: a guess the orchestrator marked in its draft; never a function or a contract line.
    if (/^\s*(\/\/\/|\/\*\*|\*|#\s*\?)/.test(line)) continue
    const f = line.match(/^(?:#+\s*)?(?:export\s+|pub(?:\([\w:]+\))?\s+)?(?:async\s+)?(def\s+|function\s+|func\s+|fn\s+)?([A-Za-z_]\w*)\s*\(/)
    if (f) {
      let i = f[0].length, depth = 1
      const start = i
      for (; i < line.length && depth; i++) { if (line[i] === '(') depth++; else if (line[i] === ')') depth-- }
      const params = line.slice(start, i - 1), rest = line.slice(i)
      const kw = (f[1] ?? '').trim()
      const go = kw === 'func'
      // A return type only from a real signature; `-> items, skipped` in pseudocode names the results.
      const returns = kw === 'def' ? rest.match(/^\s*->\s*(.+?)\s*:?\s*$/)?.[1]
        : kw === 'function' ? rest.match(/^\s*:\s*(.+?)\s*(\{.*|\/\*.*)?$/)?.[1]
          : go ? rest.match(/^\s*(.+?)\s*(\{.*)?$/)?.[1]
            : kw === 'fn' ? rest.match(/^\s*->\s*(.+?)\s*(\{.*|where\b.*|;)?$/)?.[1] : null
      out.push(cur = { name: f[2], arity: arity(params), types: paramTypes(params, go), returns: typeOf(returns), ...pending })
      pending = { requires: 0, ensures: 0, raises: [] }
    } else if (line.trim() && !/^\s/.test(line)) cur = null
  }
  return out
}
const sameType = (a, b) => a === b || a.replace(/\b\w+\./g, '') === b.replace(/\b\w+\./g, '')
function comparePseudo(text, fns) {
  const pseudo = parsePseudo(text)
  if (!pseudo.length) return fail('skeleton.pseudo.md', 'pseudo', 'no functions found (`name(a, b) -> result`, or a typed signature)')
  const key = (n) => n.toLowerCase()
  for (const p of pseudo) {
    const f = fns.find((x) => key(x.name) === key(p.name))
    const at = `pseudo:${p.name}`
    if (!f) { fail(at, 'pseudo-missing', `${p.name} from the person's description is not in spec/`); continue }
    if (f.arity !== p.arity) fail(at, 'pseudo-arity', `${p.arity} parameters in the description, ${f.arity} in spec/`)
    p.types.forEach((t, i) => { if (t && f.types?.[i] !== undefined && !(f.types[i] && sameType(t, f.types[i]))) fail(at, 'pseudo-types', `parameter ${i + 1} is ${t} in the description, ${f.types[i] ?? 'untyped'} in spec/`) })
    if (p.returns && !(f.returns && sameType(p.returns, f.returns))) fail(at, 'pseudo-types', `returns ${p.returns} in the description, ${f.returns ?? 'untyped'} in spec/`)
    if (!f.meta) continue
    if (f.meta.requires.length !== p.requires) fail(at, 'pseudo-requires', `${p.requires} @requires in the description, ${f.meta.requires.length} in the contract`)
    if (f.meta.ensures.length !== p.ensures) fail(at, 'pseudo-ensures', `${p.ensures} @ensures in the description, ${f.meta.ensures.length} in the contract`)
    const want = p.raises.map((r) => r.split('::').pop()).sort().join(', '), got = [...f.meta.throws].sort().join(', ')
    if (want !== got) fail(at, 'pseudo-raises', `@raises [${want}] in the description, [${got}] in the contract`)
  }
  for (const f of fns) if (!pseudo.some((p) => key(p.name) === key(f.name))) fail(f.component, 'pseudo-extra', `${f.name} is not in the person's description: nothing may be added`)
}

const result = { stage }
let scratch = null
try { main() } catch (e) { fail('skel-check', 'internal', String(e.message ?? e)) } finally {
  if (scratch) {
    spawnSync('git', ['-C', origDir, 'worktree', 'remove', '--force', scratch.wt], { stdio: 'ignore' })
    fs.rmSync(scratch.root, { recursive: true, force: true })
    spawnSync('git', ['-C', origDir, 'worktree', 'prune'], { stdio: 'ignore' })
  }
}
const verdict = { ...result, passed: failures.length === 0, failures, warnings, skipped, checked }
process.stdout.write(nonce ? `@@SKEL-RESULT ${nonce} ${JSON.stringify(verdict)}\n` : JSON.stringify(verdict, null, 2) + '\n')
