// spec/src/<path>/<module>.contract.ts — the executable contracts of the stub <module>.d.ts beside it.
// One entry per exported function. The predicate is the truth; each label is an Ensures line of the stub,
// word for word. skel-check runs every predicate on the examples (plus fast-check samples when the repo
// has fast-check) against src/<path>/<module>.ts and reports the first counterexample per rule.
// Helper: `skel-check helper ts > spec/_skel.ts` (never edited).
import type * as Spec from './<module>'
import { contract } from '<relative path to spec/>_skel.ts'

const badLine = (text: string) => text.split('\n').findIndex((l) => l.trim() !== '' && !/^[^=]+=-?\d+$/.test(l))

export const parse = contract<typeof Spec.parse>({
  examples: [[''], ['a=1\n\nb=2'], ['a=1\noops']],
  // arbitraries: (fc) => [fc.string()],
  ensures: [
    ['WHEN text is empty THEN items [] and skipped 0', (r, text) => text !== '' || (r.items.length === 0 && r.skipped === 0)],
    ['WHEN a line is blank THEN skipped + 1', (r, text) => r.skipped === text.split('\n').filter((l) => !l.trim()).length || text === ''],
  ],
  throws: [['ParseError', (text) => badLine(text) >= 0]],
})

export const totals = contract<typeof Spec.totals>({
  examples: [[{ items: [], skipped: 0 }], [{ items: [{ key: 'a', value: 1 }, { key: 'a', value: 2 }], skipped: 0 }]],
})
