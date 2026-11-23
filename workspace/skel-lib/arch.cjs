// skel-check's architecture rules: a zero-dependency import scanner (TS/JS, Python, Go, Rust) and the
// module map from .skel/architecture.json (references/architecture.md). Structure cannot be tested from
// outputs, only stated (Skeleton Coding, Prop 2.3): the map states it, these rules hold the code to it.
//   A1 modules import each other only via the public surface   A5 modules never import app
//   A2 no cycles between modules                               A6 slice -> sibling slice (warn)
//   A3 shared imports no module                                A7 every module is declared (and every stub says which)
//   A4 domain/ imports no IO                                   A8 a dependency the map does not allow (fsd: layer order)
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const P = path.posix

const RULES = {
  A1: 'modules import each other only via the public surface', A2: 'no cycles between modules',
  A3: 'shared imports no module', A4: 'domain/ imports no IO (db, http, fs, framework)', A5: 'modules never import app',
  A6: 'a slice does not import a sibling slice (warning)', A7: 'every module is declared in the map',
  A8: 'only the dependencies the map allows',
}
const FSD_LAYERS = ['app', 'pages', 'widgets', 'features', 'entities', 'shared']
// IO per language: an import that matches (exactly, or as a prefix with / or ::) is IO. architecture.json
// ioImports.<lang> adds to these.
const IO = {
  ts: ['fs', 'node:*', 'http', 'https', 'net', 'child_process', 'dgram', 'dns', 'tls', 'fs/promises', 'axios', 'node-fetch', 'undici',
    'pg', 'mysql', 'mysql2', 'mongodb', 'mongoose', 'redis', 'ioredis', '@prisma/client', 'prisma', 'drizzle-orm', 'typeorm', 'sequelize',
    'knex', 'express', 'fastify', 'koa', 'hono', 'next', 'react', 'react-dom', '@nestjs', '@aws-sdk'],
  py: ['os', 'io', 'pathlib', 'shutil', 'subprocess', 'socket', 'http', 'urllib', 'requests', 'httpx', 'aiohttp', 'sqlite3', 'psycopg',
    'psycopg2', 'sqlalchemy', 'django', 'flask', 'fastapi', 'boto3', 'redis'],
  go: ['os', 'io/ioutil', 'net', 'database/sql', 'os/exec', 'syscall', 'github.com/jackc/pgx', 'gorm.io', 'github.com/gin-gonic/gin', 'github.com/labstack/echo'],
  rs: ['std::fs', 'std::net', 'std::process', 'tokio', 'reqwest', 'sqlx', 'diesel', 'hyper', 'axum', 'actix_web', 'rocket'],
}
const LANG = (f) => (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(f) ? 'ts' : f.endsWith('.py') ? 'py' : f.endsWith('.go') ? 'go' : f.endsWith('.rs') ? 'rs' : null)
const TEST = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]*\.py$|\.d\.ts$/

/** Severity defaults: none without a map; fsd has no public-surface rule (its slices often have no barrel). */
function defaults(conf) {
  if (!conf) return {}
  const d = { A1: 'error', A2: 'error', A3: 'error', A4: 'error', A5: 'error', A6: 'warn', A7: 'error', A8: 'error' }
  if (conf.preset === 'fsd') d.A1 = 'off'
  return d
}

/** The map with the preset's defaults filled in. */
function normalize(conf) {
  const c = { preset: conf.preset ?? 'modular', modules: conf.modules ?? [], allowedDeps: conf.allowedDeps ?? {}, ioImports: conf.ioImports ?? {} }
  if (c.preset === 'modular') Object.assign(c, { modulesDir: conf.modulesDir ?? 'src/modules', shared: conf.shared ?? ['src/shared'], app: conf.app ?? ['src/app'], domainGlobs: conf.domainGlobs ?? ['src/modules/*/domain/**'] })
  else if (c.preset === 'fsd') Object.assign(c, { shared: [], app: [], domainGlobs: conf.domainGlobs ?? [],
    layers: conf.layers ?? FSD_LAYERS.map((name) => ({ name, path: `${conf.root ?? 'src'}/${name}` })) })
  else Object.assign(c, { modulesDir: conf.modulesDir ?? null, shared: conf.shared ?? [], app: conf.app ?? [], domainGlobs: conf.domainGlobs ?? [] })
  c.domainRe = c.domainGlobs.map((g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`))
  return c
}
const under = (f, dir) => f === dir || f.startsWith(dir.replace(/\/$/, '') + '/')
/** Which area a repo path belongs to: { id, kind: module|shared|app|layer|undeclared, root }, or null. */
function areaOf(f, c) {
  if (c.preset === 'fsd') {
    const l = c.layers.find((x) => under(f, x.path))
    if (!l) return null
    const slice = ['app', 'shared'].includes(l.name) ? null : f.slice(l.path.length + 1).split('/')[0]
    return { id: slice && f.slice(l.path.length + 1).includes('/') ? `${l.name}/${slice}` : l.name, kind: 'layer', layer: FSD_LAYERS.indexOf(l.name) >= 0 ? FSD_LAYERS.indexOf(l.name) : c.layers.indexOf(l), root: slice ? `${l.path}/${slice}` : l.path }
  }
  const m = c.modules.filter((x) => under(f, x.path)).sort((a, b) => b.path.length - a.path.length)[0]
  if (m) return { id: m.name, kind: 'module', root: m.path.replace(/\/$/, ''), surface: m.surface }
  if (c.shared.some((s) => under(f, s))) return { id: 'shared', kind: 'shared' }
  if (c.app.some((s) => under(f, s))) return { id: 'app', kind: 'app' }
  if (c.modulesDir && f.startsWith(c.modulesDir + '/') && f.slice(c.modulesDir.length + 1).includes('/')) {
    const name = f.slice(c.modulesDir.length + 1).split('/')[0]
    return { id: name, kind: 'undeclared', root: `${c.modulesDir}/${name}` }
  }
  return null
}

// ---- the import scanner -------------------------------------------------------------------------
/** Import specifiers of a source file, as written. */
function imports(text, lang) {
  const t = lang === 'py' ? text.replace(/("""|''')[\s\S]*?\1/g, '').replace(/#.*$/gm, '') : text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  if (lang === 'ts') return [...t.matchAll(/\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]|\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3])
  if (lang === 'py') return [...t.matchAll(/^\s*from\s+(\.*[\w.]*)\s+import\s+([^\n]+)|^\s*import\s+([\w., ]+)/gm)].flatMap((m) => m[3] ? m[3].split(',').map((x) => x.trim().split(/\s+/)[0]) :
    m[1].replace(/\./g, '') === '' ? m[2].replace(/[()]/g, '').split(',').map((x) => m[1] + x.trim().split(/\s+/)[0]).filter((x) => x !== m[1]) : [m[1]])
  if (lang === 'go') return [...t.matchAll(/^import\s*\(([\s\S]*?)\)|^import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)].flatMap((m) => m[2] ? [m[2]] : [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]))
  if (lang === 'rs') return [...t.matchAll(/^\s*(?:pub(?:\([\w:]+\))?\s+)?use\s+([\w:]+)|^\s*(?:pub(?:\([\w:]+\))?\s+)?mod\s+(\w+)\s*;/gm)].map((m) => m[1] ?? `self::${m[2]}`)
  return []
}

/** Resolution context of a repo: tsconfig paths, go module, rust crate root. */
function context(dir) {
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8') } catch { return null } }
  let paths = {}, baseUrl = null
  try {
    const ts = JSON.parse((read('tsconfig.json') ?? '{}').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'))
    paths = ts.compilerOptions?.paths ?? {}; baseUrl = ts.compilerOptions?.baseUrl ?? null
  } catch {}
  return { dir, paths, baseUrl: baseUrl && P.normalize(baseUrl), goMod: read('go.mod')?.match(/^module\s+(\S+)/m)?.[1] ?? null,
    exists: (f) => fs.existsSync(path.join(dir, f)) }
}
const strip = (f) => f.replace(/\.(d\.ts|ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs)$/, '').replace(/\/(index|__init__|mod)$/, '')
/** A specifier -> { to: repo path without extension } (internal) or { ext: name } (a package). */
function resolve(spec, from, lang, ctx) {
  const dirOf = P.dirname(from)
  if (lang === 'ts') {
    if (spec.startsWith('.')) return { to: strip(P.normalize(P.join(dirOf, spec))) }
    for (const [pat, targets] of Object.entries(ctx.paths)) {
      const re = new RegExp(`^${pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace('*', '(.*)')}$`), m = spec.match(re)
      if (m && targets[0]) return { to: strip(P.normalize(P.join(ctx.baseUrl ?? '.', targets[0].replace('*', m[1] ?? '')))) }
    }
    if (ctx.baseUrl && ctx.exists(P.join(ctx.baseUrl, spec.split('/')[0]))) return { to: strip(P.join(ctx.baseUrl, spec)) }
    return { ext: spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.startsWith('node:') ? spec : spec.split('/')[0], full: spec }
  }
  if (lang === 'py') {
    const dots = spec.match(/^\.*/)[0].length
    if (dots) { let d = dirOf; for (let i = 1; i < dots; i++) d = P.dirname(d); return { to: strip(P.join(d, spec.slice(dots).replaceAll('.', '/'))) } }
    const rel = spec.replaceAll('.', '/')
    for (const root of ['', 'src/']) if (ctx.exists(root + rel.split('/')[0]) || ctx.exists(root + rel.split('/')[0] + '.py')) return { to: strip(root + rel) }
    return { ext: spec.split('.')[0], full: spec }
  }
  if (lang === 'go') return ctx.goMod && spec.startsWith(ctx.goMod + '/') ? { to: spec.slice(ctx.goMod.length + 1) } : { ext: spec, full: spec }
  if (lang === 'rs') {
    const segs = spec.split('::')
    let base
    if (segs[0] === 'crate') base = 'src'
    else if (segs[0] === 'self' || segs[0] === 'super') {
      const own = /\/(mod|lib|main)\.rs$/.test(from) ? dirOf : strip(from)
      base = segs[0] === 'self' ? own : P.dirname(own)
    } else return { ext: segs.join('::'), full: spec }
    let to = base
    for (const s of segs.slice(1)) { const next = `${to}/${s}`; if (ctx.exists(next) || ctx.exists(next + '.rs')) to = next; else break }
    return { to }
  }
  return {}
}
const isIO = (ext, full, lang, c) => [...IO[lang], ...(c.ioImports[lang] ?? [])].some((p) => p.endsWith('*') ? full.startsWith(p.slice(0, -1)) :
  [ext, full].some((x) => x === p || x.startsWith(p + '/') || x.startsWith(p + '::')))

/** The public surface of a module, for A1: the module root itself (index / __init__ / mod / Go package), or its `surface`. */
function onSurface(to, a) {
  if (a.surface) return strip(a.surface) === to || to === a.root && !a.surface.includes('.')
  return to === a.root
}

/** Findings for the imports of one file, and its module edges. f: repo path the file stands for. */
function fileFindings(f, text, c, ctx) {
  const lang = LANG(f), out = [], edges = []
  const from = areaOf(f, c)
  if (!lang) return { out, edges }
  if (from?.kind === 'undeclared') out.push({ rule: 'A7', detail: `module "${from.id}" (${from.root}) is not declared in .skel/architecture.json` })
  const domain = c.domainRe.some((re) => re.test(f))
  for (const spec of imports(text, lang)) {
    const r = resolve(spec, f, lang, ctx)
    if (r.ext) { if (domain && isIO(r.ext, r.full, lang, c)) out.push({ rule: 'A4', detail: `domain imports IO: ${spec}` }); continue }
    if (!r.to) continue
    const to = areaOf(r.to, c)
    if (!from || !to) continue
    if (to.kind === 'undeclared') out.push({ rule: 'A7', detail: `imports ${spec}: module "${to.id}" is not declared` })
    if (from.id !== to.id && !['shared', 'app'].includes(to.kind) && !['shared', 'app'].includes(from.kind) && to.kind !== 'undeclared' && from.kind !== 'undeclared') edges.push({ from: from.id, to: to.id, spec })
    if (c.preset === 'fsd') {
      if (to.layer < from.layer) out.push({ rule: 'A8', detail: `${from.id} imports ${to.id} (${spec}): a layer imports only the layers below it` })
      else if (to.layer === from.layer && from.id !== to.id && from.id.includes('/')) out.push({ rule: 'A8', detail: `${from.id} imports ${to.id} (${spec}): no import across slices of one layer` })
      continue
    }
    if (from.kind === 'shared' && to.kind !== 'shared') out.push({ rule: 'A3', detail: `shared imports ${to.id} (${spec})` })
    if (from.kind === 'module' && to.kind === 'app') out.push({ rule: 'A5', detail: `imports app (${spec})` })
    if (from.kind === 'module' && to.kind === 'module') {
      if (from.id !== to.id) {
        if (!onSurface(r.to, to)) out.push({ rule: 'A1', detail: `deep import into ${to.id}: ${spec} (use ${to.surface ?? to.root})` })
        const allowed = c.allowedDeps[from.id]
        if (allowed && !allowed.includes(to.id)) out.push({ rule: 'A8', detail: `${from.id} may import ${allowed.join(', ') || 'no module'}, not ${to.id} (${spec})` })
      } else {
        const s1 = f.slice(from.root.length + 1).split('/'), s2 = r.to.slice(to.root.length + 1).split('/')
        if (s1.length > 1 && s2.length > 1 && s1[0] !== s2[0] && s2[0] !== 'domain') out.push({ rule: 'A6', detail: `slice ${s1[0]} imports sibling slice ${s2[0]} (${spec}): through domain/ or the module surface` })
      }
    }
  }
  return { out, edges }
}

/** Strongly connected module groups of more than one module (Tarjan). */
function cycles(edges) {
  const g = new Map()
  for (const e of edges) { if (!g.has(e.from)) g.set(e.from, new Set()); g.get(e.from).add(e.to); if (!g.has(e.to)) g.set(e.to, new Set()) }
  let i = 0
  const idx = new Map(), low = new Map(), stack = [], on = new Set(), out = []
  const visit = (v) => {
    idx.set(v, i); low.set(v, i++); stack.push(v); on.add(v)
    for (const w of g.get(v)) { if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))) } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w))) }
    if (low.get(v) === idx.get(v)) { const scc = []; let w; do { w = stack.pop(); on.delete(w); scc.push(w) } while (w !== v); if (scc.length > 1) out.push(scc.sort()) }
  }
  for (const v of g.keys()) if (!idx.has(v)) visit(v)
  return out
}

const sourceFiles = (dir) => {
  const r = spawnSync('git', ['-C', dir, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return r.stdout.split('\n').filter((f) => f && LANG(f) && !TEST.test(f) && !f.startsWith('spec/') && !/(^|\/)(node_modules|vendor|target|dist|build)\//.test(f) && fs.existsSync(path.join(dir, f)))
}
const readText = (dir, f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8') } catch { return '' } }
/** Every source file's findings and module edges. */
function graph(dir, c, ctx) {
  const all = new Map()
  for (const f of sourceFiles(dir)) all.set(f, fileFindings(f, readText(dir, f), c, ctx))
  return all
}

/**
 * The stage check: findings for the given files only (the diff, or the skeleton's stubs at the source path
 * they mirror), plus the cycles that one of their edges closes. files: [{ file, text, component }].
 */
function check(dir, conf, files) {
  const c = normalize(conf), ctx = context(dir)
  const out = []
  const all = graph(dir, c, ctx)
  const mine = []
  for (const x of files) {
    const r = fileFindings(x.file, x.text, c, ctx)
    all.set(x.file, r)
    mine.push(...r.edges)
    for (const o of r.out) out.push({ component: x.component ?? x.file, ...o })
  }
  for (const scc of cycles([...all.values()].flatMap((r) => r.edges)))
    for (const e of mine) if (scc.includes(e.from) && scc.includes(e.to)) { out.push({ component: e.from, rule: 'A2', detail: `cycle between modules ${scc.join(' <-> ')} (closed by ${e.from} -> ${e.to}: ${e.spec})` }); break }
  // One finding per component, rule and detail.
  return out.filter((o, i) => out.findIndex((p) => p.component === o.component && p.rule === o.rule && p.detail === o.detail) === i)
}

/** Every module a stub declares (`// @skel:module <name>`, `# …` in Python): present, known, and the one its path is in. */
function declared(stubs, conf) {
  const c = normalize(conf), out = []
  const known = new Set(c.preset === 'fsd' ? [] : [...c.modules.map((m) => m.name), 'shared', 'app'])
  for (const s of stubs) {
    const name = s.text.match(/^\s*(?:\/\/|#)\s*@skel:module\s+(\S+)/m)?.[1]
    const at = areaOf(s.file, c)
    if (!name) out.push({ component: s.component, rule: 'A7', detail: `no "@skel:module <name>" header line: say which module this stub belongs to${at ? ` (${at.id})` : ''}` })
    else if (c.preset !== 'fsd' && !known.has(name)) out.push({ component: s.component, rule: 'A7', detail: `module "${name}" is not declared in .skel/architecture.json (known: ${[...known].join(', ')})` })
    else if (at && at.kind !== 'undeclared' && at.id !== name) out.push({ component: s.component, rule: 'A7', detail: `declares module "${name}" but its path ${s.file} is in ${at.id}` })
  }
  return out
}

// ---- the report (/skel:arch) --------------------------------------------------------------------
/** Approximate cyclomatic complexity per function: 1 + decision points (the same erosion metric, no tools needed). */
function complexity(text, lang) {
  const cc = []
  if (lang === 'py') {
    const lines = text.split('\n')
    lines.forEach((l, i) => {
      const m = l.match(/^(\s*)(async\s+)?def\s/)
      if (!m) return
      let j = i + 1
      while (j < lines.length && (!lines[j].trim() || lines[j].match(/^\s*/)[0].length > m[1].length)) j++
      cc.push(1 + (lines.slice(i + 1, j).join('\n').match(/\b(if|elif|for|while|except|and|or|case)\b/g) ?? []).length)
    })
    return cc
  }
  const head = { ts: /\bfunction\b[^(]*\([^)]*\)[^{;]*\{|=>\s*\{|^\s*(?:async\s+)?(?!if|for|while|switch|catch)\w+\s*\([^)]*\)\s*(?::[^{;]+)?\{/gm, go: /^func\b[^{]*\{/gm, rs: /\bfn\s+\w+[^{;]*\{/g }[lang]
  for (const m of text.matchAll(head)) {
    let depth = 0, j = m.index + m[0].length - 1
    for (; j < text.length; j++) { if (text[j] === '{') depth++; else if (text[j] === '}' && --depth === 0) break }
    cc.push(1 + (text.slice(m.index + m[0].length, j).match(/\b(if|for|while|case|catch)\b|&&|\|\||\?\?/g) ?? []).length)
  }
  return cc
}

function report(dir, conf) {
  const c = normalize(conf), ctx = context(dir)
  const files = sourceFiles(dir)
  const mods = new Map(), violations = {}, edgeCount = new Map()
  for (const f of files) {
    const text = readText(dir, f)
    const a = areaOf(f, c)
    const id = a?.id ?? '(outside the map)'
    const m = mods.get(id) ?? mods.set(id, { name: id, kind: a?.kind ?? 'none', files: 0, lines: 0, cc: [] }).get(id)
    m.files++; m.lines += text.split('\n').length; m.cc.push(...complexity(text, LANG(f)))
    const r = fileFindings(f, text, c, ctx)
    for (const o of r.out) (violations[o.rule] ??= []).push({ file: f, detail: o.detail })
    for (const e of r.edges) edgeCount.set(`${e.from} -> ${e.to}`, (edgeCount.get(`${e.from} -> ${e.to}`) ?? 0) + 1)
  }
  // codegraph's index, when the repo has one, adds the file-to-file imports it resolved that the scan missed.
  let edgeSource = 'scan'
  const db = path.join(dir, '.codegraph', 'codegraph.db')
  if (fs.existsSync(db)) try {
    const { DatabaseSync } = require('node:sqlite')
    const rows = new DatabaseSync(db, { readOnly: true }).prepare("select distinct s.file_path f, t.file_path t from edges e join nodes s on s.id = e.source join nodes t on t.id = e.target where e.kind = 'imports' and s.file_path <> t.file_path").all()
    for (const r of rows) {
      const a = areaOf(r.f, c), b = areaOf(r.t, c)
      if (!a || !b || a.id === b.id || TEST.test(r.f) || [a.kind, b.kind].some((k) => ['shared', 'app', 'undeclared'].includes(k))) continue
      if (!edgeCount.has(`${a.id} -> ${b.id}`)) edgeCount.set(`${a.id} -> ${b.id}`, 1)
    }
    edgeSource = 'scan+codegraph'
  } catch { edgeSource = 'scan (codegraph index unreadable here)' }
  const edges = [...edgeCount].map(([k, n]) => { const [from, to] = k.split(' -> '); return { from, to, imports: n } })
  const cyc = cycles(edges)
  if (cyc.length) violations.A2 = cyc.map((s) => ({ file: null, detail: `cycle: ${s.join(' <-> ')}` }))
  const modules = [...mods.values()].map(({ cc, ...m }) => {
    const total = cc.reduce((s, x) => s + x, 0), high = cc.filter((x) => x > 10).reduce((s, x) => s + x, 0)
    return { ...m, functions: cc.length, erosion: total ? Math.round((high / total) * 1000) / 10 : 0 }
  }).sort((a, b) => a.name.localeCompare(b.name))
  const head = spawnSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim() || null
  return { at: new Date().toISOString(), commit: head, preset: c.preset, modules, edges, edgeSource, cycles: cyc,
    violations, counts: Object.fromEntries(Object.entries(violations).map(([k, v]) => [k, v.length])) }
}

/** What changed since the last report: files, lines, erosion per module; edges, cycles, violations per rule. */
function trend(now, last) {
  if (!last) return null
  const mod = (r) => new Map(r.modules.map((m) => [m.name, m]))
  const a = mod(last), b = mod(now)
  const modules = [...new Set([...a.keys(), ...b.keys()])].map((n) => ({ name: n, files: (b.get(n)?.files ?? 0) - (a.get(n)?.files ?? 0),
    lines: (b.get(n)?.lines ?? 0) - (a.get(n)?.lines ?? 0), erosion: Math.round(((b.get(n)?.erosion ?? 0) - (a.get(n)?.erosion ?? 0)) * 10) / 10 }))
    .filter((m) => m.files || m.lines || m.erosion)
  const rulesDelta = Object.fromEntries([...new Set([...Object.keys(now.counts), ...Object.keys(last.counts)])].map((r) => [r, (now.counts[r] ?? 0) - (last.counts[r] ?? 0)]).filter(([, d]) => d))
  return { since: last.at, sinceCommit: last.commit, modules, edges: now.edges.length - last.edges.length, cycles: now.cycles.length - last.cycles.length, violations: rulesDelta }
}

// ---- spec/ARCHITECTURE.md ------------------------------------------------------------------------
/** The human-owned map in the repo, rendered from architecture.json in one fixed format. */
function render(conf) {
  const c = normalize(conf)
  const lines = ['# Architecture', '',
    '<!-- Rendered by skel from .skel/architecture.json (`skel arch render`). The user owns it: it changes only',
    '     when they change the map. Agents read it; skel-check holds the code to it (references/architecture.md). -->', '']
  if (c.preset === 'fsd') {
    lines.push('Preset: **fsd** (feature-sliced). Layers from top to bottom; a layer imports only the layers below it,',
      'and no slice imports another slice of its own layer.', '', '| Layer | Path |', '|---|---|', ...c.layers.map((l) => `| ${l.name} | ${l.path} |`))
  } else {
    if (c.preset === 'modular') lines.push(`Preset: **modular**. One folder per business domain under ${c.modulesDir}/; inside each:`, '',
      '- the public surface (`index.ts`, `__init__.py`, `mod.rs`, or the Go package root): the only thing other modules import;',
      '- `domain/`: the pure business rules, no IO (no database, HTTP, file system or framework);',
      '- `<feature>/`: one vertical slice per feature; it uses its own domain/, not a sibling slice.', '',
      `Shared code (no business logic, imports no module): ${c.shared.join(', ') || 'none'}.`,
      `The composition root (wires the modules; no module imports it): ${c.app.join(', ') || 'none'}.`)
    else lines.push('Preset: **custom**: the modules and their allowed dependencies below.', '',
      `Shared: ${c.shared.join(', ') || 'none'}. App (composition root): ${c.app.join(', ') || 'none'}.`)
    lines.push('', '## Modules', '', '| Module | Path | Public surface | May import |', '|---|---|---|---|',
      ...c.modules.map((m) => `| ${m.name} | ${m.path} | ${m.surface ?? 'the module root'} | ${c.allowedDeps[m.name] ? (c.allowedDeps[m.name].join(', ') || 'no module') : 'any module, via its surface'} |`))
  }
  if (c.domainGlobs.length) lines.push('', `Domain code (no IO): ${c.domainGlobs.map((g) => `\`${g}\``).join(', ')}.`)
  const extraIO = Object.entries(c.ioImports).filter(([, v]) => v.length)
  if (extraIO.length) lines.push(`Also IO here: ${extraIO.map(([l, v]) => `${l}: ${v.join(', ')}`).join('; ')}.`)
  const sev = { ...defaults(conf), ...(conf.severity ?? {}) }
  lines.push('', '## Rules', '', ...Object.entries(RULES).filter(([id]) => sev[id] !== 'off').map(([id, t]) => `- ${id} — ${t}${sev[id] === 'warn' && id !== 'A6' ? ' (warning)' : ''}`),
    '', 'Every skeleton stub names its module in a header line: `// @skel:module <name>` (`# @skel:module <name>` in Python).',
    'A new module, or a change to this map, is the user\'s decision: ask, never add it in a task.', '')
  return lines.join('\n')
}

/** Best effort: an import linter the project already configured, run on the given files; its findings merged. */
function linters(dir, files) {
  const out = [], skipped = []
  const bin = (n) => [path.join(dir, 'node_modules', '.bin', n)].find((p) => fs.existsSync(p)) ?? (spawnSync('sh', ['-c', `command -v ${n}`], { stdio: 'ignore' }).status === 0 ? n : null)
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 5 * 60_000 })
  const has = (f) => fs.existsSync(path.join(dir, f))
  const pkg = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { return {} } })()
  const ts = files.filter((f) => LANG(f) === 'ts')
  if (ts.length && ['.dependency-cruiser.js', '.dependency-cruiser.cjs', '.dependency-cruiser.json'].some(has)) {
    const b = bin('depcruise')
    if (!b) skipped.push('dependency-cruiser configured but not installed')
    else try {
      for (const v of JSON.parse(run(b, ['--output-type', 'json', ...ts]).stdout).summary?.violations ?? [])
        out.push({ component: v.from, rule: `depcruise:${v.rule?.name}`, detail: `${v.from} -> ${v.to}`, severity: v.rule?.severity === 'error' ? 'error' : 'warn' })
    } catch (e) { skipped.push(`dependency-cruiser: ${e.message}`) }
  }
  if (ts.length && { ...pkg.dependencies, ...pkg.devDependencies }['eslint-plugin-boundaries']) {
    const b = bin('eslint')
    if (!b) skipped.push('eslint-plugin-boundaries configured but eslint is not installed')
    else try {
      for (const r of JSON.parse(run(b, ['-f', 'json', ...ts]).stdout))
        for (const m of r.messages.filter((x) => /^boundaries\//.test(x.ruleId ?? '')))
          out.push({ component: `${path.relative(dir, r.filePath)}:${m.line}`, rule: m.ruleId, detail: m.message, severity: m.severity === 2 ? 'error' : 'warn' })
    } catch (e) { skipped.push(`eslint boundaries: ${e.message}`) }
  }
  const tool = (name, conf, cmd, args) => {
    if (!conf) return
    const b = bin(cmd)
    if (!b) return skipped.push(`${name} configured but ${cmd} is not installed`)
    const r = run(b, args)
    if (r.status !== 0) out.push({ component: name, rule: name, detail: String(r.stdout + r.stderr).trim().split('\n').slice(-15).join('\n'), severity: 'error' })
  }
  const pyconf = ['.importlinter', 'setup.cfg', 'pyproject.toml'].some((f) => has(f) && /\[(tool\.)?importlinter\]/.test(fs.readFileSync(path.join(dir, f), 'utf8')))
  if (files.some((f) => LANG(f) === 'py')) tool('import-linter', pyconf, 'lint-imports', [])
  if (files.some((f) => LANG(f) === 'go')) tool('go-arch-lint', has('.go-arch-lint.yml'), 'go-arch-lint', ['check'])
  return { out, skipped }
}

module.exports = { RULES, IO, FSD_LAYERS, defaults, normalize, areaOf, imports, resolve, context, check, declared, report, trend, render, linters, cycles, complexity, LANG, TEST }
