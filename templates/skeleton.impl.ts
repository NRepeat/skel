// src/<path>/<module>.ts as the skeleton leaves it: the types, constants and error classes of the stub,
// and one region per function with the signature and the skeleton body only. The coder writes only inside
// the regions (and imports at the top); skel-check rejects anything else. Python: `# @skel:begin parse` …
// `raise NotImplementedError`; Go: `panic("skeleton")`; Rust: `todo!("skeleton")`.
export class ParseError extends Error {
  readonly line: number
  constructor(line: number) {
    super(`line ${line} is not key=value`)
    this.line = line
  }
}

export type Item = { readonly key: string; readonly value: number }
export type Parsed = { readonly items: readonly Item[]; readonly skipped: number }

export const MAX_ITEMS = 1000

// @skel:begin parse
export function parse(text: string): Parsed {
  throw new Error('skeleton')
}
// @skel:end parse

// @skel:begin totals
export function totals(parsed: Parsed): ReadonlyMap<string, number> {
  throw new Error('skeleton')
}
// @skel:end totals
