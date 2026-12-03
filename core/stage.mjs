// Which skel.* methods a task's stage allows: a fixed table over state.json, checked at the `skel code` door
// (api.ts stageGuard), so the model cannot skip a step whatever it writes in a snippet. Methods that only read
// or wait are not listed and are always allowed.
const LIVE = ['skeleton', 'coding', 'question', 'review']
const TABLE = {
  skeleton: ['skeleton'],
  pseudo: ['start', 'prompt', 'skeleton', 'question'], // saving the description; reading it is always allowed
  run: ['coding'], approve: ['coding'], part: ['coding'], tests: ['coding'], testsReady: ['coding'],
  skeletonUpdated: ['skeleton', 'coding'],
  rework: ['skeleton', 'coding', 'review'], feedback: ['review'], review: ['review'],
  answer: LIVE, ship: ['review'], mergePr: ['review', 'done'],
  clean: ['review', 'done', 'dropped'], // before that only with approval('drop')
}
const GATE = { prompt: ['prompt'], skeleton: ['skeleton'], code: ['coding', 'review'] }
const APPROVAL = { prompt: ['prompt'], skeleton: ['skeleton', 'coding'], ship: ['coding', 'review'], scope: ['coding', 'question'], drop: null }

/** Why this call is not allowed for a task in this state, or null. */
export function denied(method, input = {}, state = {}) {
  const phase = state.phase
  const at = (allowed) => allowed === null || allowed.includes(phase) ? null
    : `skel.${method} is not allowed at this stage (phase ${phase ?? 'none: the task has no state yet, start at workflows/task.md step 1'}); allowed at: ${allowed.join(', ')}`
  if (method === 'state') {
    const to = input.set?.phase, a = state.approvals ?? {}
    if (to === 'skeleton' && !a.prompt) return 'phase skeleton needs the approved prompt: approval({ stage: "prompt" })'
    if (to === 'coding' && state.kind === 'small-fix' && !a.prompt) return 'phase coding needs the approved prompt: approval({ stage: "prompt" })'
    if (to === 'coding' && state.kind !== 'small-fix' && !a.skeleton) return 'phase coding needs the approved skeleton: approval({ stage: "skeleton" }), or kind "small-fix"'
    if (to === 'review' && !a.ship) return 'phase review needs approval({ stage: "ship" })'
    if (input.set && 'kind' in input.set && state.kind && input.set.kind !== state.kind && ['coding', 'review'].includes(phase)) return `kind cannot change at phase ${phase}`
    return null
  }
  if (method === 'recordGate') return at(GATE[input.stage] ?? null)
  if (method === 'approval') return at(Object.hasOwn(APPROVAL, input.stage) ? APPROVAL[input.stage] : null)
  if (method === 'pseudo' && input.text === undefined) return null
  if (method === 'clean' && state.approvals?.drop) return null
  return Object.hasOwn(TABLE, method) ? at(TABLE[method]) : null
}
