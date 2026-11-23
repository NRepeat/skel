// Tracker adapters, run by the supervisor (never in the sandbox): the API key stays here.
// Three operations only — read an issue, set its pipeline state, find issues. There is deliberately
// no way to post a comment: many trackers mirror comments to clients (tracker.json `comments: false`).
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export type Issue = { id: string; title: string; description: string; project: string | null; labels: string[]; state: string; url: string }
export type Tracker = {
  get(id: string): Promise<Issue>
  setState(id: string, state: string): Promise<string>
  /** repos: GitHub only, the project's repos; the search is limited to them. */
  find(query: string, limit: number, repos?: string[]): Promise<Pick<Issue, 'id' | 'title' | 'state' | 'project'>[]>
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._/#-]{0,80}$/
export function checkId(id: unknown): string {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error(`invalid issue id: ${JSON.stringify(id)}`)
  return id
}

/** Linear: GraphQL with a personal API key from SKEL_LINEAR_API_KEY or the macOS Keychain (skel-linear-api-key). */
function linear(): Tracker {
  const key = async () => process.env.SKEL_LINEAR_API_KEY
    ?? (await run('security', ['find-generic-password', '-s', 'skel-linear-api-key', '-w']).then((r) => r.stdout.trim()).catch(() => ''))
  const gql = async (query: string, variables: Record<string, unknown>) => {
    const k = await key()
    if (!k) throw new Error('no Linear key: set SKEL_LINEAR_API_KEY or run `skel tracker key`')
    const res = await fetch('https://api.linear.app/graphql', { method: 'POST', headers: { 'content-type': 'application/json', authorization: k }, body: JSON.stringify({ query, variables }) })
    const body = await res.json() as any
    if (body.errors?.length) throw new Error(`Linear: ${body.errors[0].message}`)
    return body.data
  }
  const FIELDS = 'id identifier title description url project{name} labels{nodes{name}} state{name} team{id}'
  const issue = async (id: string) => (await gql(`query($id:String!){issue(id:$id){${FIELDS}}}`, { id })).issue
  return {
    async get(id) {
      const i = await issue(id)
      return { id: i.identifier, title: i.title, description: i.description ?? '', project: i.project?.name ?? null, labels: i.labels.nodes.map((l: any) => l.name), state: i.state.name, url: i.url }
    },
    async setState(id, state) {
      const i = await issue(id)
      const states = (await gql('query($t:String!){team(id:$t){states{nodes{id name}}}}', { t: i.team.id })).team.states.nodes
      const s = states.find((x: any) => x.name.toLowerCase() === state.toLowerCase())
      if (!s) throw new Error(`Linear team has no state "${state}"; add it or change tracker.json states`)
      await gql('mutation($id:String!,$s:String!){issueUpdate(id:$id,input:{stateId:$s}){success}}', { id: i.id, s: s.id })
      return `${i.identifier}: ${s.name}`
    },
    async find(query, limit) {
      const d = await gql(`query($q:String!,$n:Int!){issueSearch(query:$q,first:$n){nodes{identifier title state{name} project{name}}}}`, { q: query, n: limit })
      return d.issueSearch.nodes.map((i: any) => ({ id: i.identifier, title: i.title, state: i.state.name, project: i.project?.name ?? null }))
    },
  }
}

/** GitHub Issues through the logged-in gh CLI. Ids are owner/repo#123. Pipeline states are labels skel:<state>. */
function github(): Tracker {
  const parse = (id: string) => {
    const m = id.match(/^([\w.-]+\/[\w.-]+)#(\d+)$/)
    if (!m) throw new Error('GitHub issue ids look like owner/repo#123')
    return { repo: m[1], n: m[2] }
  }
  const gh = async (args: string[]) => (await run('gh', args, { maxBuffer: 8 * 1024 * 1024 })).stdout
  const label = (state: string) => `skel:${state.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  return {
    async get(id) {
      const { repo, n } = parse(id)
      const i = JSON.parse(await gh(['issue', 'view', n, '-R', repo, '--json', 'number,title,body,labels,state,url']))
      const labels = i.labels.map((l: any) => l.name)
      return { id, title: i.title, description: i.body ?? '', project: repo, labels, state: labels.find((l: string) => l.startsWith('skel:')) ?? i.state, url: i.url }
    },
    async setState(id, state) {
      const { repo, n } = parse(id)
      const want = label(state)
      const i = JSON.parse(await gh(['issue', 'view', n, '-R', repo, '--json', 'labels']))
      const stale = i.labels.map((l: any) => l.name).filter((l: string) => l.startsWith('skel:') && l !== want)
      await gh(['label', 'create', want, '-R', repo, '--color', '5319e7', '--force'])
      await gh(['issue', 'edit', n, '-R', repo, '--add-label', want, ...stale.flatMap((l: string) => ['--remove-label', l])])
      return `${id}: ${want}`
    },
    async find(query, limit, repos = []) {
      if (!repos.length) throw new Error('no GitHub repos in this project (projects.json repos, or tracker.repos): nothing to search')
      // `--` ends gh's options: a query starting with "-" stays a query.
      const out = JSON.parse(await gh(['search', 'issues', '--limit', String(limit), '--json', 'number,title,state,repository', ...repos.flatMap((r) => ['--repo', r]), '--', query]))
      return out.map((i: any) => ({ id: `${i.repository.nameWithOwner}#${i.number}`, title: i.title, state: i.state, project: i.repository.nameWithOwner }))
    },
  }
}

function none(): Tracker {
  const no = async (): Promise<never> => { throw new Error('tracker.adapter is "none": tasks come as plain text; set one with `skel config set tracker.adapter linear|github`') }
  return { get: no, setState: no, find: no }
}

export const trackers: Record<string, () => Tracker> = { linear, github, none }
