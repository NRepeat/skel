// spec/src/<path>/<module>.d.ts — the stub of src/<path>/<module>.ts. Types, signatures, constants;
// no bodies. Contracts terse: one fact per line, Ensures as WHEN/THEN. Complex functions first.
// Beside it: <module>.contract.ts (the predicates, templates/skeleton.contract.ts); the source file with
// one @skel region per function (templates/skeleton.impl.ts).

/** Raised when <situation>. */
export declare class ParseError extends Error {
  readonly line: number
}

/** A parsed <thing>: what the next stage consumes. */
export type Parsed = {
  readonly items: readonly Item[]
  readonly skipped: number
}

export type Item = { readonly key: string; readonly value: number }

/** Upper bound on <x>; shared with <module>. */
export declare const MAX_ITEMS: number

/**
 * Parse <input> into items; exposes the skipped count for the next stage.
 * @param text — raw <input>
 * @returns items in input order, plus how many lines were skipped
 * @throws ParseError — a line is neither blank nor `key=value`
 * Ensures:
 *   WHEN text is empty THEN items [] and skipped 0
 *   WHEN a line is blank THEN skipped + 1
 *   WHEN more than MAX_ITEMS lines THEN ParseError at line MAX_ITEMS + 1
 */
export declare function parse(text: string): Parsed

/**
 * Sum of values per key.
 * @param parsed — output of parse
 * @returns key -> total
 */
export declare function totals(parsed: Parsed): ReadonlyMap<string, number>
