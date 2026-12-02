// Lessons and metrics over the task records, <SKEL_HOME>/tasks/<id>/gates.jsonl: pure functions, api.ts
// reads the files and passes the records in. Internal only: lessons go into agent task and rework texts,
// metrics to the user on /skel:metrics; neither ever goes into a PR, a tracker, summary.md, public.md
// or a delivery report.

/**
 * One line of gates.jsonl. kind: 'gate' (recordGate; lines from before kind existed are gates), 'check'
 * (skel.check), 'escape' (a problem found after that stage's gate said PASS). task comes from the folder.
 * role: whose work was judged (skeleton | coder | orchestrator for the prompt); model/effort: that agent's.
 */
export type Rec = {
  at: string; kind: 'gate' | 'check' | 'escape'; task: string; stage: string; project?: string | null
  role?: string; model?: string; effort?: string
  // check
  agent?: string; passed?: boolean; sha?: string | null; failures?: { component: string; rule: string }[]
  attempts?: Record<string, number>; exhausted?: string[]; ms?: number
  // gate
  round?: number; critic?: string; gate?: string; scores?: Record<string, number>; notes?: string; rules?: string[]
  checkPassed?: boolean | null; judges?: { critic?: string; gate?: string }
  // escape
  by?: string
}

/** The rule ids a note names: F-*, P-* and A1–A8. */
export function ruleIds(text: string | undefined): string[] {
  return [...new Set(text?.match(/\b(?:[FP]-[a-z][a-z0-9]*(?:-[a-z0-9]+)*|A[1-8])\b/g) ?? [])]
}

const ARCH: Record<string, string> = {
  A1: 'deep import past a module surface', A2: 'module cycle', A3: 'shared imports a module', A4: 'I/O in domain/',
  A5: 'module imports app', A6: 'slice imports a sibling slice', A7: 'undeclared module', A8: 'dependency the map does not allow',
}
const label = (rule: string) => ARCH[rule] ? `${rule} (${ARCH[rule]})` : rule
const times = (n: number) => `${n} time${n === 1 ? '' : 's'}`

type Fail = { rule: string; component: string | null; where: string; at: string } & Pick<Rec, 'task' | 'role' | 'model' | 'project'>
/** Every failure in the records: one per rule and component in a failed check, one per rule a failed gate's notes name. */
function failures(records: Rec[]): Fail[] {
  const out: Fail[] = []
  for (const r of records) {
    const from = { task: r.task, role: r.role, model: r.model, project: r.project, at: r.at }
    if (r.kind === 'check' && r.passed === false) {
      const seen = new Set<string>()
      for (const f of r.failures ?? []) {
        if (seen.has(`${f.rule}|${f.component}`)) continue
        seen.add(`${f.rule}|${f.component}`)
        out.push({ ...from, rule: f.rule, component: f.component, where: `${r.stage} check` })
      }
    } else if (r.kind === 'gate' && r.passed === false) {
      for (const rule of r.rules ?? []) out.push({ ...from, rule, component: null, where: `${r.stage} gate` })
    }
  }
  return out
}

/** Groups by key, most frequent first, the latest breaking ties. */
function rank<T extends { at: string }>(items: T[], key: (x: T) => string) {
  const groups = new Map<string, T[]>()
  for (const x of items) groups.set(key(x), [...(groups.get(key(x)) ?? []), x])
  return [...groups.values()].sort((a, b) => b.length - a.length || (b.at(-1)!.at > a.at(-1)!.at ? 1 : -1))
}

/**
 * Terse lessons, most frequent first, at most limit lines. scope 'task': per rule and component ("F-params
 * failed 2 times on src/order.ts:parseOrder (skeleton check)"); 'session' and 'project': per rule, across
 * tasks. The caller picks the records for the scope; role keeps only failures in that role's work.
 */
export function lessonLines(records: Rec[], { scope, role, limit = 5 }: { scope: 'task' | 'session' | 'project'; role?: string; limit?: number }): string[] {
  const fails = failures(records).filter((f) => !role || f.role === role)
  if (scope === 'task') {
    return rank(fails, (f) => `${f.rule}|${f.component ?? ''}`).slice(0, limit).map((g) =>
      `${label(g[0].rule)} failed ${times(g.length)}${g[0].component ? ` on ${g[0].component}` : ''} (${[...new Set(g.map((f) => f.where))].join(', ')})`)
  }
  return rank(fails, (f) => f.rule).slice(0, limit).map((g, i) => {
    const tasks = new Set(g.map((f) => f.task)).size
    const roles = [...new Set(g.map((f) => f.role).filter(Boolean))].join('/')
    const top = rank(g.filter((f) => f.component), (f) => f.component!)[0]
    return `${label(g[0].rule)}${i === 0 && g.length > 1 ? ' is the most common failure:' : ':'} ${times(g.length)} in ${tasks} task${tasks === 1 ? '' : 's'}${roles ? `, ${roles}` : ''}${top ? `; most on ${top[0].component}` : ''}`
  })
}

const rate = (n: number, of: number) => (of ? Math.round((n / of) * 100) / 100 : null)
const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null)
/** The Monday (UTC) of the week a timestamp falls in, as YYYY-MM-DD. */
export function weekOf(at: string): string {
  const d = new Date(at)
  d.setUTCHours(0, 0, 0, 0)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}
const byAt = (a: Rec, b: Rec) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
function count<T>(xs: T[], key: (x: T) => string | undefined) {
  const out: Record<string, number> = {}
  for (const x of xs) { const k = key(x) ?? 'unknown'; out[k] = (out[k] ?? 0) + 1 }
  return out
}

/**
 * The numbers behind /skel:metrics. since: ISO timestamp (records before it are left out); project: only
 * records of that project (state.project, else the workspace). No token or cost figures: the agent runs
 * record none.
 */
export function metricsOf(all: Rec[], { since, project }: { since?: string; project?: string } = {}) {
  const records = all.filter((r) => (!since || r.at >= since) && (!project || r.project === project)).sort(byAt)
  const fails = failures(records)
  const rules = rank(fails, (f) => f.rule).slice(0, 20).map((g) => ({
    rule: g[0].rule, failures: g.length, tasks: new Set(g.map((f) => f.task)).size,
    byProject: count(g, (f) => f.project ?? undefined),
    byModel: count(g, (f) => f.model),
    byStage: count(g, (f) => f.where),
  }))
  const of = (kind: Rec['kind'], stage?: string) => records.filter((r) => r.kind === kind && (!stage || r.stage === stage))
  const perTask = (rs: Rec[]) => { const m = new Map<string, Rec[]>(); for (const r of rs) m.set(r.task, [...(m.get(r.task) ?? []), r]); return [...m.values()] }

  const stages = Object.fromEntries(['prompt', 'skeleton', 'code'].map((stage) => {
    const gates = perTask(of('gate', stage)), checks = perTask(of('check', stage))
    return [stage, {
      tasks: new Set([...gates, ...checks].map((rs) => rs[0].task)).size,
      // The first gate round passed / the first check passed, over the tasks that had one.
      gateFirstPass: rate(gates.filter((rs) => rs[0].passed).length, gates.length),
      meanRounds: mean(gates.map((rs) => Math.max(...rs.map((r) => r.round ?? 1)))),
      // To the user: the third gate round failed, or a component failed policy.checkAttempts checks.
      gateToUser: gates.filter((rs) => rs.some((r) => (r.round ?? 0) >= 3 && !r.passed)).length,
      ...(stage === 'prompt' ? {} : {
        checkFirstPass: rate(checks.filter((rs) => rs[0].passed).length, checks.length),
        meanChecks: mean(checks.map((rs) => rs.length)),
        checkToUser: checks.filter((rs) => rs.some((r) => r.exhausted?.length)).length,
      }),
    }]
  }))

  const roleKey = (r: Rec) => `${r.role ?? 'unknown'}|${r.model ?? 'unknown'}|${r.effort ?? ''}`
  const roles = rank(records.filter((r) => r.kind !== 'escape'), roleKey).map((g) => {
    const checks = g.filter((r) => r.kind === 'check'), gates = g.filter((r) => r.kind === 'gate')
    return {
      role: g[0].role ?? 'unknown', model: g[0].model ?? 'unknown', effort: g[0].effort ?? null,
      checks: checks.length, checkPassRate: rate(checks.filter((r) => r.passed).length, checks.length),
      meanCheckMs: mean(checks.map((r) => r.ms).filter((n): n is number => typeof n === 'number')),
      gates: gates.length, gatePassRate: rate(gates.filter((r) => r.passed).length, gates.length),
    }
  })

  // The script and the LLM gate on the same stage: the check's last verdict when the round was recorded.
  const compared = of('gate').filter((r) => typeof r.checkPassed === 'boolean')
  const disagreement = {
    compared: compared.length,
    scriptPassGateRework: compared.filter((r) => r.checkPassed && r.gate === 'REWORK').length,
    scriptFailGatePass: compared.filter((r) => !r.checkPassed && r.gate === 'PASS').length,
  }

  // ε of each gate: escapes over passes (references/gates.md, Tracking ε).
  const epsilon = Object.fromEntries(['prompt', 'skeleton', 'code'].map((stage) => {
    const passes = of('gate', stage).filter((r) => r.passed).length, escapes = of('escape', stage).length
    return [stage, { passes, escapes, epsilon: rate(escapes, passes) }]
  }))

  const weekly = rank(records, (r) => weekOf(r.at)).map((g) => {
    const checks = g.filter((r) => r.kind === 'check'), gates = g.filter((r) => r.kind === 'gate')
    return {
      week: weekOf(g[0].at), tasks: new Set(g.map((r) => r.task)).size,
      checks: checks.length, checkPassRate: rate(checks.filter((r) => r.passed).length, checks.length),
      gates: gates.length, gatePassRate: rate(gates.filter((r) => r.passed).length, gates.length),
      failures: failures(g).length, escapes: g.filter((r) => r.kind === 'escape').length,
    }
  }).sort((a, b) => (a.week < b.week ? -1 : 1))

  return { since: since ?? null, project: project ?? null, records: records.length, tasks: new Set(records.map((r) => r.task)).size, rules, stages, roles, disagreement, epsilon, weekly }
}
