// The project's memory, <SKEL_HOME>/skel.db: units of experience with a known outcome, found by exact keys
// first (file, module, component, rule, label, symbol), then by full text (FTS5, BM25). node:sqlite only: no
// vectors, no models, no dependencies. skel and its hooks write and search it; a model never queries it.
// Where node:sqlite is missing (Node < 22.13) every call is a no-op: memory is an aid, never a blocker.
//
// Units: decision (an agent's, with what became of it) | verdict (a gate round or a failed check) |
//        fix (an error and the call that worked, from the trace) | answer (a question and its answer).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { spans } from './trace.mjs'

const KINDS = ['decision', 'verdict', 'fix', 'answer']
const KEY_KINDS = ['file', 'module', 'component', 'rule', 'label', 'symbol', 'role']
const SCHEMA = `
create table if not exists units (id integer primary key, uid text unique not null, at text not null, kind text not null, task text not null,
  role text, model text, text text not null, outcome text, transcript text);
create table if not exists keys (unit integer not null, kind text not null, value text not null, primary key (unit, kind, value));
create index if not exists keys_value on keys (kind, value);
create virtual table if not exists units_fts using fts5(text, tokenize = 'unicode61');
create table if not exists extracts (session text not null, task text not null, phase text not null, at text, body text, refs text,
  asked integer not null default 0, primary key (session, task, phase));`

let sqlite
/** The database of a SKEL_HOME, created on first use and kept out of git; null without node:sqlite. */
export async function open(home) {
  sqlite ??= await import('node:sqlite').catch(() => null)
  if (!sqlite) return null
  mkdirSync(home, { recursive: true })
  const ignore = join(home, '.gitignore')
  const have = existsSync(ignore) ? readFileSync(ignore, 'utf8') : ''
  if (!/^\*$|^skel\.db\*$/m.test(have)) appendFileSync(ignore, `${have && !have.endsWith('\n') ? '\n' : ''}skel.db*\n`)
  const db = new sqlite.DatabaseSync(join(home, 'skel.db'))
  db.exec('pragma busy_timeout = 3000; pragma journal_mode = wal;' + SCHEMA)
  return db
}
/** Runs fn on the database and closes it. A broken or locked database gives `none`, never an error to the caller's work. */
async function withDb(home, none, fn) {
  let db = null
  try {
    db = await open(home)
    return db ? fn(db) : none
  } catch (e) {
    if (process.env.SKEL_MEMORY_DEBUG) throw e
    return none
  } finally { try { db?.close() } catch {} }
}

/** A line that looks like it carries a secret never becomes a unit: units travel into other agents' prompts. */
const SECRET = /\b(?:[a-z0-9_]*(?:token|secret|passw(?:or)?d|api[_-]?key|credential)s?["']?\s*[=:]\s*\S|bearer\s+\S|authorization:)|\b(?:(?:sk|pk|rk|ghp|gho|ghs|xox[abp]|shpat|glpat)[-_]|AKIA)[-_A-Za-z0-9]{12,}|-----BEGIN |:\/\/[^\s/:]+:[^\s/@]+@/i
export const looksSecret = (text) => SECRET.test(String(text))

const clean = (v) => String(v).trim().slice(0, 300)
/** Stores units; the same kind, task, role and text again only updates the outcome. Returns how many were stored. */
export function put(home, units) {
  return withDb(home, 0, (db) => {
    let n = 0
    const ins = db.prepare(`insert into units (uid, at, kind, task, role, model, text, outcome, transcript) values (?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict (uid) do update set outcome = coalesce(excluded.outcome, outcome), transcript = coalesce(excluded.transcript, transcript) returning id`)
    const key = db.prepare('insert or ignore into keys (unit, kind, value) values (?, ?, ?)')
    const unfts = db.prepare('delete from units_fts where rowid = ?')
    const fts = db.prepare('insert into units_fts (rowid, text) values (?, ?)')
    db.exec('begin immediate')
    try {
      for (const u of units) {
        const text = String(u.text ?? '').trim().slice(0, 1500)
        if (!KINDS.includes(u.kind) || !u.task || !text || looksSecret(text) || looksSecret(u.outcome ?? '')) continue
        const uid = createHash('sha256').update([u.kind, u.task, u.role ?? '', u.key ?? text].join('\0')).digest('hex')
        const { id } = ins.get(uid, u.at ?? new Date().toISOString(), u.kind, u.task, u.role ?? null, u.model ?? null, text, u.outcome?.slice(0, 500) ?? null, u.transcript ?? null)
        for (const [kind, values] of Object.entries(u.keys ?? {})) if (KEY_KINDS.includes(kind)) for (const v of [values].flat()) if (v) key.run(id, kind, clean(v))
        if (u.role) key.run(id, 'role', clean(u.role))
        unfts.run(id); fts.run(id, `${text}\n${u.outcome ?? ''}`)
        n++
      }
      db.exec('commit')
    } catch (e) { db.exec('rollback'); throw e }
    return n
  })
}

/** Free text -> an FTS5 query of quoted words (nothing in it can be FTS syntax); null when it has none. */
export function ftsQuery(text) {
  const words = [...new Set(String(text ?? '').toLowerCase().match(/[\p{L}\p{N}_]{4,}/gu) ?? [])].slice(0, 40)
  return words.length ? words.map((w) => `"${w}"`).join(' OR ') : null
}

/**
 * The units closest to what is asked: the ones sharing most exact keys first (a role alone matches nothing, it
 * only breaks ties), then the full-text matches. kinds and role narrow it; notTask leaves one task's out.
 */
export function find(home, { keys = {}, text, kinds = KINDS, notTask, limit = 5 } = {}) {
  return withDb(home, [], (db) => {
    const out = new Map()
    const kindList = kinds.filter((k) => KINDS.includes(k)), inKinds = kindList.map(() => '?').join(',')
    const not = notTask ? ' and u.task <> ?' : ''
    const exact = Object.entries(keys).flatMap(([k, vs]) => k === 'role' ? [] : [vs].flat().filter(Boolean).map((v) => [k, clean(v)])).slice(0, 200)
    if (exact.length) {
      const rows = db.prepare(`select u.*, count(*) as hits, exists (select 1 from keys r where r.unit = u.id and r.kind = 'role' and r.value = ?) as same_role
        from keys k join units u on u.id = k.unit where (k.kind, k.value) in (values ${exact.map(() => '(?, ?)').join(', ')})
        and u.kind in (${inKinds})${not} group by u.id order by hits desc, same_role desc, u.at desc limit ?`)
        .all([keys.role].flat()[0] ?? '', ...exact.flat(), ...kindList, ...(notTask ? [notTask] : []), limit)
      for (const r of rows) out.set(r.id, { ...r, by: 'key' })
    }
    const q = out.size < limit ? ftsQuery(text) : null
    if (q) {
      const rows = db.prepare(`select u.* from units_fts f join units u on u.id = f.rowid where units_fts match ? and u.kind in (${inKinds})${not} order by bm25(units_fts) limit ?`)
        .all(q, ...kindList, ...(notTask ? [notTask] : []), limit)
      for (const r of rows) if (out.size < limit && !out.has(r.id)) out.set(r.id, { ...r, by: 'text' })
    }
    return [...out.values()]
  })
}

/** Units as lines for a prompt: quoted data, one per unit, within max characters. '' when there are none. */
export function lines(units, max = 4000) {
  const out = []
  let n = 0
  for (const u of units) {
    const flat = (s) => String(s).replace(/\s+/g, ' ').replace(/<\/?(agent-question|skel-memory)/gi, '‹$1').trim().slice(0, 500)
    const line = `> [${u.kind} ${u.task}${u.role ? `, ${u.role}` : ''}] ${flat(u.text)}${u.outcome ? ` — ${flat(u.outcome)}` : ''}`
    if (n + line.length > max) break
    out.push(line); n += line.length + 1
  }
  return out
}

// ---- what becomes a unit: pure functions over what the agents already write ---------------------

const RULE = /\b(?:[FP]-[a-z][a-z0-9]*|A[1-8])\b/g
const COMPONENT = /(?<![\w/])([\w.@()[\]-]+(?:\/[\w.@()[\]-]+)*\.[a-z]{1,5})(?::([A-Za-z_]\w*))?/g
const uniq = (xs) => [...new Set(xs.filter(Boolean))]
/** The exact keys a text names: files, components, rule ids, contract labels; the module of each file. */
export function keysOf(text, { modules = [], role } = {}) {
  const t = String(text ?? '')
  const hits = [...t.matchAll(COMPONENT)].filter((m) => m[1].includes('/') || m[2])
  const files = uniq(hits.map((m) => m[1].replace(/^\.\//, '')))
  return {
    file: files, module: uniq(files.map((f) => moduleOf(f, modules))), component: uniq(hits.map((m) => m[2] && `${m[1]}:${m[2]}`)),
    rule: uniq(t.match(RULE) ?? []), label: uniq(t.match(/\b(?:WHEN|КОГДА) .+? (?:THEN|ТО) [^\n.;"`]+/g) ?? []).map((l) => l.replace(/\s+/g, ' ').trim()),
    ...(role ? { role } : {}),
  }
}
/** A file's module: the architecture map's, else its folder (spec/ mirrors the source tree). */
export function moduleOf(file, modules = []) {
  const f = file.replace(/^spec\//, '')
  const m = modules.filter((x) => f === x.path || f.startsWith(`${x.path.replace(/\/$/, '')}/`)).sort((a, b) => b.path.length - a.path.length)[0]
  return m?.name ?? (dirname(f) === '.' ? null : dirname(f))
}

/** The items of "## Decisions to check" in a summary.md. */
export function decisionsIn(summary) {
  const body = String(summary ?? '').split(/^## /m).find((s) => /^Decisions to check/i.test(s)) ?? ''
  return body.split('\n').slice(1).reduce((out, l) => {
    const m = l.match(/^\s*[-*]\s+(.+)/)
    if (m) out.push(m[1].trim())
    else if (out.length && /^\s+\S/.test(l)) out[out.length - 1] += ` ${l.trim()}`
    return out
  }, []).filter((d) => !/^(<.*>|none|nothing|n\/a|нет)\.?$/i.test(d))
}

/** The design choices a contract file states: `why:`, `reuses:`, `new:`, `pattern:` on its lines, with the function below. */
export function tagsIn(file, text) {
  const all = String(text ?? '').split('\n'), out = []
  all.forEach((l, i) => {
    for (const m of l.matchAll(/(?:^|[\s*#/"'])(why|reuses|new|pattern):\s+(.+?)(?=\s+(?:why|reuses|new|pattern):\s|\s*\*\/|["'`]*,?\s*$)/g)) {
      const below = all.slice(i, i + 20).map((x) => x.match(/\b(?:function|def|func|fn|const|class|interface|type|struct)\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/)?.[1]).find(Boolean)
      out.push({ tag: m[1], value: m[2].trim(), component: below ? `${file}:${below}` : null, file })
    }
  })
  return out
}

/**
 * Errors an agent got out of: a failed tool call and the next call of the same tool that worked on the same thing
 * (the same command word, the same file), within 10 calls; what it edited in between is part of the fix.
 */
export function fixesIn(traceLines) {
  const byAgent = Map.groupBy ? Map.groupBy(spans(traceLines).filter((s) => s.kind === 'tool'), (s) => s.agent ?? '') : new Map([['', spans(traceLines).filter((s) => s.kind === 'tool')]])
  const head = (s) => s.tool === 'Bash' ? (s.in ?? '').replace(/^(?:cd \S+\s*(?:&&|;)\s*)+/, '').trim().split(/\s+/).slice(0, 2).join(' ') : s.in
  const out = []
  for (const calls of byAgent.values()) {
    for (let i = 0; i < calls.length && out.length < 20; i++) {
      const bad = calls[i]
      if (bad.status !== 'error' || !bad.in || !head(bad)) continue
      const j = calls.findIndex((s, k) => k > i && k <= i + 10 && s.tool === bad.tool && s.status === 'ok' && head(s) === head(bad))
      if (j < 0) continue
      // A run of the same failure is one unit: the last attempt before it worked.
      if (calls.slice(i + 1, j).some((s) => s.status === 'error' && s.tool === bad.tool && head(s) === head(bad))) continue
      const edits = uniq(calls.slice(i + 1, j).filter((s) => /Edit|Write/.test(s.tool) && s.status === 'ok').map((s) => s.in))
      if (calls[j].in === bad.in && !edits.length) continue // the same call again and nothing changed: a flake, not a fix
      out.push({
        text: `${bad.tool} failed: ${bad.in} — ${String(bad.error ?? '').replace(/\s+/g, ' ').slice(0, 200)}`,
        outcome: `${edits.length ? `after editing ${edits.slice(0, 4).join(', ')}, ` : ''}worked: ${calls[j].in}`,
        files: uniq([...edits, ...(/Edit|Write|Read/.test(bad.tool) ? [bad.in] : [])]), at: bad.start, session: bad.session,
      })
    }
  }
  return out
}

/** gates.jsonl records -> verdict units: every gate round with notes or rules, every failed check per component. */
export function verdictsIn(task, records, { modules = [], transcript } = {}) {
  const out = []
  for (const r of records) {
    const base = { kind: 'verdict', task, role: r.role, model: r.model, at: r.at, transcript: r.transcript ?? transcript }
    if (r.kind === 'gate' && (r.notes || r.passed === false)) {
      const k = keysOf(r.notes, { modules })
      out.push({ ...base, text: `${r.stage} gate round ${r.round}: ${r.notes || 'no notes'}`, outcome: `${r.passed ? 'PASS' : 'REWORK'} (critic ${r.critic}, gate ${r.gate})`, keys: { ...k, rule: uniq([...k.rule, ...(r.rules ?? [])]) } })
    } else if (r.kind === 'check' && r.passed === false) {
      for (const f of r.failures ?? []) out.push({ ...base, text: `${r.stage} check failed: ${f.component} — ${f.rule}`, outcome: r.exhausted?.includes(f.component) ? 'never fixed by the agent: went to the user' : 'sent back', keys: { ...keysOf(`${f.component} ${f.rule}`, { modules }), rule: [f.rule] } })
    } else if (r.kind === 'escape') {
      const k = keysOf(r.notes, { modules })
      out.push({ ...base, text: `${r.stage}: passed the gate, then the ${r.by} found: ${r.notes || 'a problem'}`, outcome: 'escaped the gate', keys: k })
    }
  }
  return out
}

/** What became of a stage's work: the gate rounds as one line. */
export function outcomeOf(stage, records, state = {}) {
  if (state.phase === 'dropped' || state.approvals?.drop) return 'dropped'
  const rounds = records.filter((r) => r.kind === 'gate' && r.stage === stage)
  if (!rounds.length) return null
  const back = rounds.filter((r) => !r.passed).length
  const escaped = records.some((r) => r.kind === 'escape' && r.stage === stage) ? ', a problem was found later' : ''
  return rounds.at(-1).passed ? `${back ? `sent back ${back} time${back > 1 ? 's' : ''}, then passed` : 'passed'} the ${stage} gate${escaped}` : `sent back by the ${stage} gate`
}

// ---- the session extract -------------------------------------------------------------------------

export const putExtract = (home, { session, task, phase, body, refs }) => withDb(home, false, (db) => {
  db.prepare(`insert into extracts (session, task, phase, at, body, refs) values (?, ?, ?, ?, ?, ?)
    on conflict (session, task, phase) do update set at = excluded.at, body = excluded.body, refs = excluded.refs`)
    .run(session, task, phase, new Date().toISOString(), JSON.stringify(body), JSON.stringify(refs ?? {}))
  return true
})
export const getExtract = (home, { session, task, phase }) => withDb(home, null, (db) =>
  db.prepare('select * from extracts where session = ? and task = ? and phase = ? and body is not null').get(session, task, phase) ?? null)
/** A task's newest extract, whichever session wrote it. */
export const lastExtract = (home, task) => withDb(home, null, (db) =>
  db.prepare('select * from extracts where task = ? and body is not null order by at desc limit 1').get(task) ?? null)
/** Counts one request for an extract and returns how many there were; null without a database. */
export const askExtract = (home, { session, task, phase }) => withDb(home, null, (db) =>
  db.prepare(`insert into extracts (session, task, phase, asked) values (?, ?, ?, 1) on conflict (session, task, phase) do update set asked = asked + 1 returning asked`)
    .get(session, task, phase).asked)
