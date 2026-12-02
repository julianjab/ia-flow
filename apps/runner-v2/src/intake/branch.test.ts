import { describe, expect, it } from 'bun:test'
import {
  Capabilities,
  createEvent,
  EventBus,
  FunctionAction,
  type PipelineExecutionContext,
} from '@ia-flow/agent-engine'
import type { GithubTaskReader } from '@ia-flow/github-tools'
import { sanitizeBranchName, TaskBranches } from './branch.js'

const reader = (linked: string[] = [], remote: string[] | Error = []) =>
  ({
    linkedBranches: async () => linked,
    branchExists: async (_o: string, _r: string, branch: string) => {
      if (remote instanceof Error) throw remote
      return remote.includes(branch)
    },
  }) as unknown as GithubTaskReader
const ISSUE = { title: 'Paginar leads', body: 'el listado no pagina', type: 'technical' }

function ctx(branch?: string | Error): PipelineExecutionContext {
  const bus = new EventBus()
  const namer = new FunctionAction({
    fn: () => {
      if (branch instanceof Error) throw branch
      return { branch }
    },
  })
  return {
    event: createEvent('e', {}),
    steps: {},
    bus,
    pipelineId: 'intake',
    ...(branch !== undefined ? { capabilities: new Capabilities({ branchName: namer }, bus) } : {}),
  }
}

let n = 100
const task = () => ({ owner: 'la-haus', repo: 'subscriptions', number: n++ })

describe('TaskBranches', () => {
  it('with a prefix, the branch is <prefix><number> and GitHub is not asked', async () => {
    expect(
      await new TaskBranches(reader(['otra']), 'ia-flow/').known({ ...task(), number: 7 }),
    ).toBe('ia-flow/7')
  })

  it('without a prefix, the branch already linked to the issue wins', async () => {
    expect(await new TaskBranches(reader(['feat/x']), undefined).known(task())).toBe('feat/x')
    expect(await new TaskBranches(reader(), undefined).known(task())).toBeUndefined()
  })

  it('proposes a name with the branchName capability, sanitized, and keeps it for the task', async () => {
    const branches = new TaskBranches(reader(), undefined)
    const t = task()
    expect(await branches.propose(t, ISSUE, ctx('Feat/Paginar Leads!'))).toBe('feat/paginar-leads')
    expect(await branches.propose(t, ISSUE, ctx('fix/otra-cosa'))).toBe('feat/paginar-leads')
  })

  it('falls back to task/<n> without the capability, or if it fails', async () => {
    const branches = new TaskBranches(reader(), undefined)
    const a = task()
    const b = task()
    expect(await branches.propose(a, ISSUE, ctx())).toBe(`task/${a.number}`)
    expect(await branches.propose(b, ISSUE, ctx(new Error('529')))).toBe(`task/${b.number}`)
  })
})

describe('TaskBranches: una rama que ya es de otra (T654)', () => {
  it('two sibling tasks with the same proposal get different branches', async () => {
    const branches = new TaskBranches(reader(), undefined)
    const a = task()
    const b = task()
    expect(await branches.propose(a, ISSUE, ctx('feat/hermanas-iguales'))).toBe(
      'feat/hermanas-iguales',
    )
    expect(await branches.propose(b, ISSUE, ctx('feat/hermanas-iguales'))).toBe(
      `feat/hermanas-iguales-${b.number}`,
    )
  })

  it('a branch that already exists in the remote gets the number, or task/<n> if that exists too', async () => {
    const t = task()
    const exists = new TaskBranches(reader([], ['feat/ya-existe']), undefined)
    expect(await exists.propose(t, ISSUE, ctx('feat/ya-existe'))).toBe(`feat/ya-existe-${t.number}`)
    const u = task()
    const both = new TaskBranches(reader([], ['feat/dos', `feat/dos-${u.number}`]), undefined)
    expect(await both.propose(u, ISSUE, ctx('feat/dos'))).toBe(`task/${u.number}`)
  })

  it('if the remote cannot be checked, the number keeps it unique', async () => {
    const t = task()
    const down = new TaskBranches(reader([], new Error('ENOTFOUND')), undefined)
    expect(await down.propose(t, ISSUE, ctx('feat/sin-red'))).toBe(`task/${t.number}`)
  })
})

describe('sanitizeBranchName', () => {
  it('leaves a valid git ref', () => {
    expect(sanitizeBranchName('`feat/Paginar  leads`')).toBe('feat/paginar-leads')
    expect(sanitizeBranchName('/-fix//a--b-/')).toBe('fix/a-b')
    expect(sanitizeBranchName('!!!')).toBe('')
  })
})
