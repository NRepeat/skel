// spec/_skel.ts — skel's contract helper, zero dependencies. Written by `skel-check helper ts`; never edit it
// (skel-check compares it with its own copy). Erasable TypeScript only, so Node runs it without a build.
//
//   export const parse = contract<typeof Spec.parse>({
//     examples: [[''], ['a=1']],                                   // inputs every predicate runs on
//     ensures: [['WHEN text empty THEN items []', (r, text) => text !== '' || r.items.length === 0]],
//     throws: [['ParseError', (text) => /^[^=\n]+$/.test(text)]],  // throws it exactly WHEN this holds
//   })
//
// The predicate is the truth; its label is the one-line Ensures from the stub, word for word.

type Fn = (...args: any[]) => any
type Args<F extends Fn> = Parameters<F>
type Ret<F extends Fn> = Awaited<ReturnType<F>>

export type Contract<F extends Fn> = {
  /** Inputs to run; at least one. Each is the argument list. */
  examples: Args<F>[]
  /** Property-based inputs, used when the repo has fast-check: one arbitrary per parameter. */
  arbitraries?: (fc: any) => unknown[]
  /** Preconditions: an input that fails one is skipped. */
  requires?: [label: string, pred: (...args: Args<F>) => boolean][]
  /** Postconditions on a normal return: (result, ...args). */
  ensures?: [label: string, pred: (result: Ret<F>, ...args: Args<F>) => boolean][]
  /** Named errors: the function throws `error` exactly when `when` holds, and nothing otherwise. */
  throws?: [error: string, when: (...args: Args<F>) => boolean][]
}

const MARK = Symbol.for('skel.contract')

export function contract<F extends Fn>(c: Contract<F>): Contract<F> {
  return Object.assign({ [MARK]: true }, c)
}

const isContract = (v: any): v is Contract<Fn> => !!v && typeof v === 'object' && v[MARK] === true

export type Failure = { component: string; rule: string; detail: string; counterexample?: string }
export type Meta = { examples: number; arbitraries: boolean; requires: string[]; ensures: string[]; throws: string[] }

/** What each contract in a module declares: labels and error names, for the static checks. */
export function describe(mod: Record<string, unknown>): Record<string, Meta> {
  const out: Record<string, Meta> = {}
  for (const [name, c] of Object.entries(mod)) if (isContract(c)) out[name] = {
    examples: c.examples?.length ?? 0, arbitraries: typeof c.arbitraries === 'function',
    requires: (c.requires ?? []).map((r) => r[0]), ensures: (c.ensures ?? []).map((e) => e[0]), throws: (c.throws ?? []).map((t) => t[0]),
  }
  return out
}

const show = (v: unknown): string => {
  try { return JSON.stringify(v, (_k, x) => (x === undefined ? null : typeof x === 'bigint' ? `${x}n` : x)) ?? String(v) } catch { return String(v) }
}
const holds = (p: (...a: any[]) => boolean, args: unknown[]) => { try { return !!p(...args) } catch { return false } }
const copy = <T>(v: T): T => { try { return structuredClone(v) } catch { return v } }
/** The error's class name, or any ancestor's, so a subclass of a declared error still counts. */
function names(e: any): string[] {
  const out: string[] = []
  for (let p = e && typeof e === 'object' ? Object.getPrototypeOf(e) : null; p && p !== Object.prototype; p = Object.getPrototypeOf(p))
    if (p.constructor?.name) out.push(p.constructor.name)
  if (e?.name && !out.includes(e.name)) out.unshift(e.name)
  return out.length ? out : [typeof e]
}

/**
 * Run every contract in `contracts` against the function of the same name in `impl`: examples, plus 100
 * fast-check samples per contract when `fc` is given. The first counterexample per rule is reported.
 */
export async function check(impl: Record<string, unknown>, contracts: Record<string, unknown>,
  opts: { component?: string; fc?: any; samples?: number } = {}): Promise<Failure[]> {
  const out: Failure[] = []
  for (const [name, c] of Object.entries(contracts)) {
    if (!isContract(c)) continue
    const component = opts.component ? `${opts.component}:${name}` : name
    const fn = impl[name]
    if (typeof fn !== 'function') { out.push({ component, rule: 'missing', detail: `${name} is not exported by the implementation` }); continue }
    const seen = new Set<string>()
    const fail = (rule: string, detail: string, args: unknown[]) => {
      if (!seen.has(rule)) { seen.add(rule); out.push({ component, rule, detail, counterexample: show(args) }) }
    }
    let inputs: unknown[][] = [...(c.examples ?? [])]
    if (opts.fc && c.arbitraries) {
      try { inputs = inputs.concat(opts.fc.sample(opts.fc.tuple(...c.arbitraries(opts.fc)), opts.samples ?? 100)) }
      catch (e) { out.push({ component, rule: 'arbitraries', detail: `cannot sample: ${(e as Error).message}` }) }
    }
    for (const args of inputs) {
      if ((c.requires ?? []).some(([, p]) => !holds(p, args))) continue
      const due = (c.throws ?? []).filter(([, when]) => holds(when, args)).map(([e]) => e)
      let result: unknown, error: unknown, threw = false
      try { result = await fn(...copy(args)) } catch (e) { error = e; threw = true }
      if (threw) {
        const got = names(error)
        const msg = `threw ${got[0]}: ${(error as Error)?.message ?? show(error)}`
        if (!due.length) fail(`unexpected ${got[0]}`, msg, args)
        else if (!due.some((e) => got.includes(e))) fail(`@throws ${due[0]}`, `expected ${due.join(' | ')}, ${msg}`, args)
        continue
      }
      if (due.length) { fail(`@throws ${due[0]}`, `returned ${show(result)} instead of throwing ${due.join(' | ')}`, args); continue }
      for (const [label, p] of c.ensures ?? []) if (!holds(p, [result, ...args])) fail(label, `result ${show(result)}`, args)
    }
  }
  return out
}
