// skel-check's signature rules: the [check] tables of references/functions.md (F-*) and patterns.md (P-*),
// applied to the stubs a skeleton writes. A parse of the stub text per language, then one uniform model:
//   fn   { lang, file, name, component, params: [{ name, type, def }], returns, doc, labels, method, owner }
//   type { lang, file, name, component, kind, doc, members: [{ name, type, method, readonly, hidden }], bases, iface }
// Exceptions from the tables: `set<X>(v)`, Go `(T, error)`, `atomic:`, `port: <system>`, and `why: <rule id> …`
// on the contract line, which waives that rule for that function or type.
'use strict'
const path = require('node:path')

/** Rule id -> default severity. Warnings are reported, not failing; policy.json `checks` overrides. */
const DEFAULTS = {
  'F-params': 'error', 'F-flag': 'error', 'F-mutate': 'error', 'F-split': 'warn', 'F-cqs': 'error', 'F-name': 'warn',
  'F-sentinel': 'error', 'F-iface1': 'warn', 'F-magic': 'error', 'F-primitive': 'warn', 'F-tuple': 'error',
  'F-collection': 'error', 'F-field': 'error', 'F-dup': 'warn', 'P-named': 'error', 'P-known': 'error', 'P-variants': 'warn',
}
// The headings of references/patterns.md (a test keeps the two in step).
const PATTERNS = ['builder', 'factory-method', 'abstract-factory', 'strategy', 'state', 'template-method', 'observer',
  'chain-of-responsibility', 'mediator', 'adapter', 'facade', 'proxy', 'decorator', 'bridge', 'command', 'memento',
  'composite', 'iterator', 'visitor', 'flyweight']
const PATTERN_SUFFIX = /(Factory|Builder|Strategy|State|Observer|Visitor|Adapter|Facade|Proxy|Decorator|Command|Handler|Mediator)$/
const VAGUE = new Set(['handle', 'process', 'manage', 'do', 'data', 'info', 'util', 'utils', 'helper', 'helpers', 'manager', 'stuff'])
const BOOL = { ts: /^boolean$/, py: /^bool$/, go: /^bool$/, rs: /^bool$/ }
const PRIM = { ts: /^(string|number)$/, py: /^(str|int|float)$/, go: /^(string|u?int(8|16|32|64)?|float(32|64))$/, rs: /^(String|&(['\w]+\s+)?str|[ui](8|16|32|64|size)|f(32|64))$/ }
const CONCEPTS = ['id', 'email', 'url', 'amount', 'price', 'currency', 'date', 'phone']
const WRITE = /\b(saves?|writes?|sets|deletes?|sends?|increments?|stores?|inserts?|persists?|removes?|emits?|publishes?)\b/i
const MUTATE = '(sets|fills|appends(?: to)?|updates|mutates|modifies|pushes (?:to|into)|adds to|writes (?:to|into)|sorts|clears)'

// ---- parsing -----------------------------------------------------------------------------------
function split(s, sep = ',') {
  const out = []
  let depth = 0, cur = ''
  for (const ch of s) {
    if ('([{<'.includes(ch)) depth++
    else if (')]}>'.includes(ch) && !(ch === '>' && cur.endsWith('='))) depth--
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  return [...out, cur].map((p) => p.trim()).filter(Boolean)
}
function balanced(text, i) {
  const open = text[i], close = { '(': ')', '{': '}', '[': ']' }[open]
  let depth = 0, j = i
  for (; j < text.length; j++) { if (text[j] === open) depth++; else if (text[j] === close && --depth === 0) break }
  return [text.slice(i + 1, j), j + 1]
}
const clean = (t) => (t == null ? null : String(t).replace(/\s+/g, ' ').trim() || null)
const docOf = (lines) => lines.map((l) => l.replace(/^\s*(\/\*\*|\*\/|\*|\/\/\/?|#)\s?/, '').trim()).filter(Boolean).join('\n')
/** `name?: T = d` (TS, Python, Rust) or `name T` (Go) */
function param(p, lang) {
  if (lang === 'go') { const [n, ...t] = p.split(/\s+/); return { name: n, type: clean(t.join(' ')) } }
  const m = p.match(/^(?:\.\.\.|\*{1,2})?(?:mut\s+)?([\w$]+|\{[^}]*\}|\[[^\]]*\])\??\s*(?::\s*([\s\S]+?))?(?:\s*=\s*([\s\S]+))?$/)
  return m ? { name: m[1], type: clean(m[2]), def: clean(m[3]) } : { name: p, type: null }
}
function params(text, lang) {
  let list = split(text).map((p) => param(p, lang))
  if (lang === 'go') for (let i = list.length - 2; i >= 0; i--) list[i].type ??= list[i + 1].type // `a, b string`
  if (lang === 'py') list = list.filter((p) => !['self', 'cls', '/', '*'].includes(p.name))
  if (lang === 'rs') list = list.filter((p) => !/^&?(mut\s+)?self$/.test(p.name) && !/^&?('\w+\s+)?(mut\s+)?self$/.test(p.name))
  return list
}

function tsScan(text, file) {
  const fns = [], types = [], consts = new Map()
  for (const m of text.matchAll(/(?:\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*)?export\s+(?:declare\s+)?(?:async\s+)?function\s+(\w+)\s*(?:<[^>]*>)?\s*(?=\()/g)) {
    const [ps, after] = balanced(text, m.index + m[0].length)
    fns.push({ name: m[2], params: params(ps, 'ts'), returns: clean(text.slice(after).match(/^\s*:\s*([^;\n{]+)/)?.[1]), doc: docOf((m[1] ?? '').split('\n')) })
  }
  for (const m of text.matchAll(/(?:\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*)?export\s+(?:declare\s+)?(abstract\s+)?(class|interface)\s+(\w+)\s*(?:<[^{]*?>)?\s*([^{]*)\{/g)) {
    const [body] = balanced(text, m.index + m[0].length - 1)
    const bases = [...(m[5].match(/\b(?:extends|implements)\s+([\w\s,.<>]+)/g) ?? [])].flatMap((b) => b.replace(/^(extends|implements)\s+/, '').split(',').map((x) => x.trim().replace(/<.*$/, '')))
    const members = split(body.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').replace(/\n/g, ';'), ';').map((l) => {
      const mm = l.match(/^((?:(?:readonly|private|protected|public|static|abstract|declare)\s+)*)(get\s+)?([\w$]+)\??\s*(\(([^)]*)\))?\s*(?::\s*([\s\S]+))?$/)
      if (!mm) return null
      const type = clean(mm[6])
      return { name: mm[3], type, readonly: /readonly/.test(mm[1]), hidden: /private|protected/.test(mm[1]) || mm[3].startsWith('#'),
        method: !!mm[4] || !!mm[2] || /^\(.*\)\s*=>/.test(type ?? ''), getter: !!mm[2] }
    }).filter((x) => x && x.name !== 'constructor')
    types.push({ name: m[4], kind: m[2] ? 'abstract' : m[3], doc: docOf((m[1] ?? '').split('\n')), members, bases,
      iface: (m[3] === 'interface' || !!m[2]) && members.some((x) => x.method), error: bases.some((b) => /Error$|Exception$/.test(b)) })
  }
  // `export const f = (a: T): R =>` in source files (F-dup reads the existing code with this same scan).
  for (const m of text.matchAll(/export\s+const\s+(\w+)\s*=\s*(?:async\s*)?(?=\()/g)) {
    const [ps, after] = balanced(text, m.index + m[0].length)
    const rest = text.slice(after).match(/^\s*(?::\s*([^=]+?))?\s*=>/)
    if (rest) fns.push({ name: m[1], params: params(ps, 'ts'), returns: clean(rest[1]), doc: '' })
  }
  for (const m of text.matchAll(/(?:\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*)?export\s+(?:declare\s+)?type\s+(\w+)/g)) types.push({ name: m[2], kind: 'type', doc: docOf((m[1] ?? '').split('\n')), members: [], bases: [] })
  for (const m of text.matchAll(/export\s+(?:declare\s+)?const\s+(\w+)\s*(?::\s*(-?[\d.]+)\s*)?(?:=\s*(-?[\d.]+))?/g)) consts.set(m[1], m[2] ?? m[3] ?? null)
  return { fns, types, consts }
}

function pyScan(text) {
  const fns = [], types = [], consts = new Map()
  const lines = text.split('\n')
  const docAfter = (i) => { const t = lines.slice(i + 1, i + 6).join('\n').match(/^\s*("""|''')([\s\S]*?)\1/); return t ? docOf(t[2].split('\n')) : '' }
  let cls = null
  lines.forEach((l, i) => {
    const c = l.match(/^class\s+(\w+)\s*(?:\(([^)]*)\))?\s*:/)
    if (c) {
      const bases = (c[2] ?? '').split(',').map((b) => b.trim().replace(/\[.*$/, '')).filter(Boolean)
      types.push(cls = { name: c[1], kind: 'class', doc: docAfter(i), members: [], bases, error: bases.some((b) => /Error$|Exception$/.test(b)) })
      return
    }
    if (/^\S/.test(l) && !/^[@)#]/.test(l)) cls = null
    const d = l.match(/^(\s*)(?:async\s+)?def\s+(\w+)\s*\(/)
    if (!d) { const k = l.match(/^([A-Z][A-Z0-9_]*)\s*(?::[^=]+)?=\s*(-?[\d.]+)\s*$/); if (k) consts.set(k[1], k[2]); return }
    const rest = lines.slice(i).join('\n'), start = rest.indexOf('(')
    const [ps, after] = balanced(rest, start)
    const f = { name: d[2], params: params(ps, 'py'), returns: clean(rest.slice(after).match(/^\s*->\s*([^:]+):/)?.[1]), doc: docAfter(i + ps.split('\n').length - 1) }
    if (d[1] && cls) { cls.members.push({ ...f, type: f.returns, method: true }); f.method = true; f.owner = cls.name }
    else fns.push(f)
  })
  for (const t of types) t.iface = t.bases.some((b) => /^(Protocol|ABC|abc\.ABC)$/.test(b)) && t.members.length > 0
  return { fns, types, consts }
}

function goScan(text) {
  const fns = [], types = [], consts = new Map(), methods = []
  const lines = text.split('\n')
  const docAbove = (i) => { let j = i - 1; while (j >= 0 && lines[j].startsWith('//')) j--; return docOf(lines.slice(j + 1, i)) }
  lines.forEach((l, i) => {
    const f = l.match(/^func\s+(?:\((\w+\s+)?\*?(\w+)\)\s*)?([A-Z]\w*)\s*\((.*?)\)\s*(.*?)\s*\{/)
    if (f) {
      const fn = { name: f[3], params: params(f[4], 'go'), returns: clean(f[5]), doc: docAbove(i) }
      if (f[2]) methods.push({ ...fn, owner: f[2], method: true }); else fns.push(fn)
      return
    }
    const t = l.match(/^type\s+([A-Z]\w*)\s+(interface|struct)\s*\{/)
    if (t) {
      const [body] = balanced(lines.slice(i).join('\n'), lines.slice(i).join('\n').indexOf('{'))
      const members = body.split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('//')).map((x) => {
        const mm = x.match(/^([A-Z]\w*)\s*\(([^)]*)\)\s*(.*)$/)
        return mm ? { name: mm[1], type: clean(mm[3]), method: true } : { name: x.split(/\s+/)[0], type: clean(x.split(/\s+/).slice(1).join(' ')), method: false }
      })
      types.push({ name: t[1], kind: t[2], doc: docAbove(i), members, bases: [], iface: t[2] === 'interface' && members.some((x) => x.method) })
    }
    const k = l.match(/^\s*(?:const\s+)?([A-Z]\w*)\s*(?:\w+\s*)?=\s*(-?[\d.]+)\s*$/)
    if (k) consts.set(k[1], k[2])
  })
  return { fns, types, consts, methods }
}

function rsScan(text) {
  const fns = [], types = [], consts = new Map(), methods = []
  const impls = [...text.matchAll(/^impl(?:<[^>]*>)?\s+(?:(\w+)(?:<[^>]*>)?\s+for\s+)?(\w+)[^{]*\{/gm)].map((m) => {
    const [, end] = balanced(text, m.index + m[0].length - 1)
    return { trait: m[1], owner: m[2], start: m.index, end }
  })
  for (const m of text.matchAll(/((?:^[ \t]*\/\/\/.*\n)*)^[ \t]*pub\s+(?:const\s+)?(?:async\s+)?fn\s+(\w+)\s*(?:<[^>]*>)?\s*(?=\()/gm)) {
    const [ps, after] = balanced(text, m.index + m[0].length)
    const ret = clean(text.slice(after, text.indexOf('{', after)).match(/->\s*([\s\S]+?)\s*(where\b|$)/)?.[1])
    const fn = { name: m[2], params: params(ps, 'rs'), returns: ret, doc: docOf(m[1].split('\n')), self: /\bself\b/.test(ps) }
    const imp = impls.find((x) => m.index > x.start && m.index < x.end)
    if (imp) methods.push({ ...fn, owner: imp.owner, method: true }); else fns.push(fn)
  }
  for (const m of text.matchAll(/((?:^[ \t]*\/\/\/.*\n)*)(?:^[ \t]*#\[.*\]\n)*^[ \t]*pub\s+(trait|struct|enum)\s+(\w+)/gm))
    types.push({ name: m[3], kind: m[2], doc: docOf(m[1].split('\n')), members: [], bases: [], iface: m[2] === 'trait' })
  for (const i of impls) if (i.trait) types.find((t) => t.name === i.owner)?.bases.push(i.trait)
  for (const m of text.matchAll(/^\s*pub\s+const\s+(\w+)\s*:[^=]+=\s*(-?[\d._]+)\s*;/gm)) consts.set(m[1], m[2].replaceAll('_', ''))
  return { fns, types, consts, methods }
}

// ---- the rules ---------------------------------------------------------------------------------
const tokens = (n) => n.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_]+/).map((t) => t.toLowerCase()).filter(Boolean)
const tagsOf = (doc) => ({
  pattern: doc.match(/\bpattern:\s*([\w-]+)/)?.[1] ?? null,
  atomic: /\batomic:/.test(doc), port: /\bport:/.test(doc),
  why: new Set([...doc.matchAll(/\bwhy:\s*([FPA]-?[\w-]+)/g)].map((m) => m[1])),
})
const nullable = { ts: /\|\s*(null|undefined)\b|\b(null|undefined)\s*\|/, py: /^Optional\[|\|\s*None\b|\bNone\s*\|/, go: /^$/, rs: /^Option</ }
const voidish = /^(void|Promise<void>|None|\(\)|error|Result<\(\),.*>|undefined|never)$/
/** Tuple element lists found in a type string. */
function tuples(type, lang) {
  if (!type) return []
  const out = []
  const scan = (open) => { for (let i = type.indexOf(open); i >= 0; i = type.indexOf(open, i + 1)) { const [inner] = balanced(type, i); const els = split(inner); if (els.length > 1) out.push(els) } }
  if (lang === 'ts') scan('[')
  if (lang === 'rs') scan('(')
  if (lang === 'py') for (const m of type.matchAll(/\b[Tt]uple\[/g)) { const [inner] = balanced(type, m.index + m[0].length - 1); const els = split(inner); if (els.length > 1 && !els.includes('...')) out.push(els) }
  if (lang === 'go' && type.startsWith('(')) { const els = split(balanced(type, 0)[0]).map((e) => e.split(/\s+/).pop()); if (els.at(-1) === 'error') els.pop(); if (els.at(-1) === 'bool') els.pop(); if (els.length > 1) out.push(els) }
  return out.map((els) => els.map((e) => e.replace(/^[\w$]+\??\s*:\s*/, '').trim()))
}
const numbers = (s) => [...String(s).replace(/(["'`])(?:(?!\1).)*\1/g, '').matchAll(/(?<![\w.\-<>/])-?\d+(?:\.\d+)?(?![\w.<>\-])/g)].map((m) => m[0])

/**
 * The F-/P- findings over every stub of the skeleton. stubs: [{ file, lang, text }]; meta: component ->
 * { ensures, requires } (the contract's labels); componentOf(lang, file, name) as skel-check names them.
 * Returns [{ component, rule, detail }], each to be filed by severity.
 */
function findings(stubs, meta, componentOf) {
  const out = [], fns = [], types = [], consts = new Map()
  for (const s of stubs) {
    const r = { ts: tsScan, py: pyScan, go: goScan, rs: rsScan }[s.lang](s.text, s.file)
    for (const f of [...r.fns, ...(r.methods ?? [])]) {
      const component = f.method ? `${s.file}:${f.owner}.${f.name}` : componentOf(s.lang, s.file, f.name)
      const m = meta.get(component) ?? {}
      fns.push({ ...f, lang: s.lang, file: s.file, component, labels: [...(m.ensures ?? []), ...(m.requires ?? [])] })
    }
    for (const t of r.types) types.push({ ...t, lang: s.lang, file: s.file, component: `${s.file}:${t.name}`,
      methods: t.lang === 'go' || s.lang === 'go' || s.lang === 'rs' ? (r.methods ?? []).filter((x) => x.owner === t.name) : t.members.filter((x) => x.method) })
    for (const [k, v] of r.consts) consts.set(k, v)
  }
  const values = new Set([...consts.values()].filter(Boolean).map(Number))
  const report = (x, rule, detail) => { if (!tagsOf(x.doc ?? '').why.has(rule)) out.push({ component: x.component, rule, detail }) }
  const implementers = (t) => types.filter((u) => u !== t && (u.bases.includes(t.name) ||
    (t.lang === 'go' && u.kind === 'struct' && t.members.filter((x) => x.method).every((x) => u.methods.some((m) => m.name === x.name)))))

  for (const f of fns) {
    const tags = tagsOf(f.doc), text = [f.doc, ...f.labels].join('\n')
    const ens = [...new Set([...f.labels, ...f.doc.split('\n').filter((l) => /^(WHEN|КОГДА)\b/.test(l))])]
    if (f.params.length > 4) report(f, 'F-params', `${f.params.length} parameters (max 4): group the ones that travel together into one record type`)
    const setter = /^set([A-Z_]|$)/.test(f.name) && f.params.length === 1
    for (const p of f.params) if (!setter && BOOL[f.lang].test(p.type ?? '')) report(f, 'F-flag', `boolean parameter ${p.name}: one function per path`)
    const mutated = f.params.filter((p) => /^[\w$]+$/.test(p.name) && (new RegExp(`\\b${MUTATE}\\s+(the\\s+)?\`?${p.name}\\b`, 'i').test(text) ||
      new RegExp(`@param\\s+${p.name}\\b[^\\n]*\\b(in place|mutated|filled|modified)\\b`, 'i').test(f.doc)))
    if (f.lang === 'go' && !f.returns) mutated.push(...f.params.filter((p) => (p.type ?? '').startsWith('*')))
    if (f.lang === 'rs' && (!f.returns || f.returns === '()')) mutated.push(...f.params.filter((p) => /^&mut\b/.test(p.type ?? '')))
    for (const p of new Set(mutated)) report(f, 'F-mutate', `result delivered through parameter ${p.name}: return it instead`)
    if (/[a-z0-9](And|Or)[A-Z]|_(and|or)_/.test(f.name)) report(f, 'F-split', `"${f.name}" names two jobs: one function each`)
    else {
      const names = f.params.map((p) => p.name).filter((n) => /^[\w$]+$/.test(n))
      const groups = []
      for (const e of ens) {
        const used = new Set(names.filter((n) => new RegExp(`\\b${n}\\b`).test(e)))
        if (!used.size) continue
        const hit = groups.filter((g) => [...used].some((n) => g.has(n)))
        const merged = new Set([...used, ...hit.flatMap((g) => [...g])])
        for (const g of hit) groups.splice(groups.indexOf(g), 1)
        groups.push(merged)
      }
      if (groups.length > 1) report(f, 'F-split', `Ensures fall into ${groups.length} unrelated groups (${groups.map((g) => [...g].join('+')).join(' | ')}): one function per group`)
    }
    const valued = (f.returns && !voidish.test(f.returns)) || /^(get|is|has|find|list|count)([A-Z_]|$)/.test(f.name)
    const writes = ens.find((e) => WRITE.test(e.split(/\b(?:THEN|ТО)\b/).slice(1).join(' ') || e))
    if (valued && writes && !tags.atomic) report(f, 'F-cqs', `returns a value and changes state ("${writes}"): split into a query and a command, or mark \`atomic:\``)
    const vague = tokens(f.name).find((t) => VAGUE.has(t))
    if (vague) report(f, 'F-name', `"${f.name}": "${vague}" says nothing; name the result or the effect`)
    const ret = f.doc.split('\n').find((l) => /^(@returns?|returns?\b)/i.test(l)) ?? ''
    const sentinel = ret.match(/(-1|\bnull\b|\bnil\b|\bundefined\b|\bNone\b|\bfalse\b|""|''|\bempty\b)[^.\n]*?\b(if|when|on)\b/i)?.[1] ??
      ens.map((e) => e.match(/\b(?:THEN|ТО)\s+(?:returns?\s+|result\s+(?:is\s+)?)?(-1)\s*$/)?.[1]).find(Boolean)
    if (sentinel) report(f, 'F-sentinel', `failure signalled by ${sentinel}: a named error in @throws, or an explicit result type`)
    else if (f.returns && nullable[f.lang].test(f.returns) && !ens.some((e) => /\b(null|undefined|none|nil|absent|missing|nothing|not found|no such)\b/i.test(e)))
      report(f, 'F-sentinel', `returns ${f.returns} with no Ensures saying WHEN it is absent`)
    const magic = new Set()
    for (const e of [...f.doc.split('\n'), ...f.labels]) {
      const [when, ...then] = e.split(/\b(?:THEN|ТО)\b/)
      for (const n of numbers(e)) if (!['0', '1', '-1'].includes(n) && !values.has(Number(n)) && !(then.length && !numbers(when).includes(n) && when.includes(n.replace('-', '')))) magic.add(n)
    }
    for (const p of f.params) for (const n of numbers(p.def ?? '')) if (!['0', '1', '-1'].includes(n) && !values.has(Number(n))) magic.add(n)
    if (magic.size) report(f, 'F-magic', `unnamed number ${[...magic].join(', ')}: declare a named constant and use its name`)
    for (const t of [...f.params.map((p) => p.type), f.returns].flatMap((t) => tuples(t, f.lang)))
      if (new Set(t).size > 1) report(f, 'F-tuple', `positional tuple [${t.join(', ')}]: a record with named fields`)
    if (f.method) {
      const coll = { ts: /^(?!readonly\b)(\w+\[\]|Array<|Map<|Set<|Record<)/, py: /^([Ll]ist|[Dd]ict|[Ss]et)\[/, go: /^(\[\]|map\[)/, rs: /^(&mut\s+)?(Vec<|HashMap<|HashSet<|BTreeMap<|&mut\s+\[)/ }[f.lang]
      if (coll.test(f.returns ?? '')) report(f, 'F-collection', `${f.name} exposes a mutable ${f.returns}: return a read-only view, declare add/remove`)
    }
    if (PATTERN_SUFFIX.test(f.name) && !tags.pattern) report(f, 'P-named', `"${f.name}" reads as a pattern: name it on the contract line (\`pattern: <name>\`) or rename`)
    if (tags.pattern && !PATTERNS.includes(tags.pattern)) report(f, 'P-known', `unknown pattern "${tags.pattern}" (patterns.md: ${PATTERNS.join(', ')})`)
  }

  const seen = new Map()
  for (const t of types) {
    const tags = tagsOf(t.doc)
    const vague = tokens(t.name).find((x) => VAGUE.has(x))
    if (vague) report(t, 'F-name', `"${t.name}": "${vague}" says nothing; name what it is`)
    if (t.iface && !tags.port && implementers(t).length < 2) report(t, 'F-iface1', `${t.name} has ${implementers(t).length} implementation(s) in spec/: use the concrete type, or mark \`port: <system>\``)
    if (t.lang === 'ts' && t.kind === 'class') for (const m of t.members) if (!m.method && !m.readonly && !m.hidden) report(t, 'F-field', `public mutable field ${t.name}.${m.name}: readonly, or a method with a contract`)
    // Python methods live only in their class's members (pyScan), so they are checked here, with TS's.
    const exposes = { ts: /^(?!readonly\b)(\w+\[\]|Array<|Map<|Set<)/, py: /^([Ll]ist|[Dd]ict|[Ss]et)\[/ }[t.lang]
    if (exposes) for (const m of t.members) if (m.method && !m.name.startsWith('_') && exposes.test(m.type ?? '')) report(t, 'F-collection', `${t.name}.${m.name} exposes a mutable ${m.type}: return a read-only view, declare add/remove`)
    if (PATTERN_SUFFIX.test(t.name) && !tags.pattern && !t.error) report(t, 'P-named', `"${t.name}" reads as a pattern: name it on the contract line (\`pattern: <name>\`) or rename`)
    if (tags.pattern && !PATTERNS.includes(tags.pattern)) report(t, 'P-known', `unknown pattern "${tags.pattern}" (patterns.md: ${PATTERNS.join(', ')})`)
    if (['strategy', 'state'].includes(tags.pattern) && implementers(t).length < 3) report(t, 'P-variants', `pattern: ${tags.pattern} with ${implementers(t).length} variant(s) in spec/ (needs 3): a function or a switch over a closed type`)
    for (const m of t.lang === 'ts' || t.lang === 'go' ? t.members.filter((x) => !x.method) : []) {
      const c = tokens(m.name).at(-1)
      if (CONCEPTS.includes(c) && PRIM[t.lang].test(m.type ?? '')) (seen.get(c) ?? seen.set(c, []).get(c)).push(t)
    }
  }
  for (const f of fns) for (const p of f.params) {
    const c = /^[\w$]+$/.test(p.name) && tokens(p.name).at(-1)
    if (CONCEPTS.includes(c) && PRIM[f.lang].test(p.type ?? '')) { const l = seen.get(c) ?? seen.set(c, []).get(c); if (!l.includes(f)) l.push(f) }
  }
  for (const [c, where] of seen) if (where.length >= 3 && !tagsOf(where[0].doc ?? '').why.has('F-primitive'))
    out.push({ component: where[0].component, rule: 'F-primitive', detail: `"${c}" as a raw primitive in ${where.length} signatures (${where.map((w) => w.name).join(', ')}): a small value type with its own factory` })
  return out
}

/**
 * F-dup: a new stub whose name (case and `_` aside) or typed signature matches an exported function that
 * already exists. sources: [{ file, lang, text }] of the code before the skeleton (a scan); extra(name): more
 * hits [{ name, file }] from codegraph's index when there is one. A stub that says `reuses:` or `new:` is done.
 */
function duplicates(stubs, sources, componentOf, extra = () => []) {
  const norm = (n) => n.toLowerCase().replaceAll('_', '')
  const sig = (f) => f.params.length && f.params.every((p) => p.type) && (f.params.length > 1 || f.params.some((p) => !PRIM[f.lang].test(p.type) && !BOOL[f.lang].test(p.type)))
    ? `${f.lang}:${f.params.map((p) => p.type).join(',')}->${f.returns ?? ''}`.replace(/\s+/g, '') : null
  const scanOf = { ts: tsScan, py: pyScan, go: goScan, rs: rsScan }
  const have = sources.flatMap((s) => scanOf[s.lang](s.text, s.file).fns.filter((f) => !f.name.startsWith('_')).map((f) => ({ ...f, lang: s.lang, file: s.file })))
  const out = []
  for (const s of stubs) for (const f of scanOf[s.lang](s.text, s.file).fns) {
    if (/\b(reuses|new):/.test(f.doc) || tagsOf(f.doc).why.has('F-dup')) continue
    const g = { ...f, lang: s.lang }, mine = sig(g)
    const hits = [...have.filter((h) => norm(h.name) === norm(f.name) || (mine && sig(h) === mine)), ...extra(f.name).filter((h) => norm(h.name) === norm(f.name))]
    const where = [...new Set(hits.map((h) => `${h.file}#${h.name}`))]
    if (where.length) out.push({ component: componentOf(s.lang, s.file, f.name), rule: 'F-dup',
      detail: `${where.slice(0, 3).join(', ')} already exist${where.length > 1 ? '' : 's'}: reuse it (\`reuses: <path#symbol>\` on the contract line) or say why not (\`new: <why>\`)` })
  }
  return out
}

module.exports = { DEFAULTS, PATTERNS, findings, duplicates, scan: { ts: tsScan, py: pyScan, go: goScan, rs: rsScan }, split, balanced }
