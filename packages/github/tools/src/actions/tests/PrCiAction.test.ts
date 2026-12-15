import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { describe, expect, it, vi } from 'vitest'
import { PrCiAction } from '../index.js'

const ctx = (payload: Record<string, unknown>): PipelineExecutionContext => ({
  event: createEvent('check_suite', payload),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'review',
})

const check = (id: number, name: string, status: string, conclusion: string | null = null) => ({
  id,
  name,
  status,
  conclusion,
})

interface Commit {
  checks?: unknown[]
  statuses?: unknown[]
  runs?: unknown[] | 'forbidden'
}

/** GitHub falso: el PR (por número o por rama) con su head, y el CI de cada sha. */
function github(head: string, ci: Record<string, Commit>) {
  const requestJson = vi.fn(async (path: string) => {
    if (/\/pulls\/\d+$/.test(path)) return { number: 7, head: { sha: head } }
    if (path.includes('/pulls?')) return [{ number: 7, head: { sha: head } }]
    const sha =
      path
        .match(/commits\/(\w+)\/|head_sha=(\w+)/)
        ?.slice(1)
        .find(Boolean) ?? ''
    const commit = ci[sha] ?? {}
    if (path.endsWith('/check-runs?per_page=100')) return { check_runs: commit.checks ?? [] }
    if (path.endsWith('/status')) return { statuses: commit.statuses ?? [] }
    if (path.includes('/actions/runs')) {
      if (commit.runs === 'forbidden') throw new Error('403')
      return { workflow_runs: commit.runs ?? [] }
    }
    throw new Error(`inesperado: ${path}`)
  })
  return { requestJson, client: { requestJson } as unknown as GithubClient }
}

const task = { owner: 'julianjab', repo: 'ia-flow', number: 3 }
const run = (client: GithubClient, payload: Record<string, unknown>, input = {}) =>
  new PrCiAction(client).run(ctx({ ...task, ...payload }), input)

describe('PrCiAction (pr_ci)', () => {
  it('reads the PR by number and checks its CURRENT head, not the headSha of the event', async () => {
    const { requestJson, client } = github('b2', {
      a1: { checks: [check(1, 'test', 'completed', 'success')] },
      b2: { checks: [check(2, 'test', 'in_progress')] },
    })
    const out = await run(client, { task: { pr: { number: 7, headSha: 'a1' } } })
    expect(requestJson.mock.calls[0]?.[0]).toBe('/repos/julianjab/ia-flow/pulls/7')
    expect(out).toMatchObject({ state: 'pending', sha: 'b2', pr: 7, running: ['test'] })
    expect(out.branch).toBeUndefined()
  })

  it('green when everything finished; a cancelled check does not hold it, but is reported', async () => {
    const { client } = github('a1', {
      a1: {
        checks: [
          check(1, 'test', 'completed', 'success'),
          check(2, 'e2e', 'completed', 'cancelled'),
        ],
      },
    })
    expect(await run(client, { prNumber: 7 })).toMatchObject({
      branch: 'green',
      state: 'success',
      cancelled: ['e2e'],
    })
  })

  it('only the latest run of each check counts: a re-run that passed is not red', async () => {
    const { client } = github('a1', {
      a1: {
        checks: [
          check(1, 'test', 'completed', 'failure'),
          check(2, 'test', 'completed', 'success'),
        ],
      },
    })
    expect((await run(client, { prNumber: 7 })).branch).toBe('green')
  })

  it('red as soon as something is red, even with others still running', async () => {
    const { client } = github('a1', {
      a1: { checks: [check(1, 'lint', 'completed', 'failure'), check(2, 'test', 'in_progress')] },
    })
    expect(await run(client, { prNumber: 7 })).toMatchObject({ branch: 'red', red: ['lint'] })
  })

  it('a queued workflow run (no check-runs yet) or a pending status keeps it pending', async () => {
    const queued = github('a1', {
      a1: {
        checks: [check(1, 'lint', 'completed', 'success')],
        runs: [{ name: 'CI', status: 'queued' }],
      },
    })
    expect(await run(queued.client, { prNumber: 7 })).toMatchObject({
      state: 'pending',
      running: ['CI'],
    })
    const status = github('a1', {
      a1: {
        checks: [check(1, 'lint', 'completed', 'success')],
        statuses: [{ context: 'sonar', state: 'pending' }],
      },
    })
    expect(await run(status.client, { prNumber: 7 })).toMatchObject({ running: ['sonar'] })
  })

  it('without permission on actions, decides with checks and statuses', async () => {
    const { client } = github('a1', {
      a1: { checks: [check(1, 'test', 'completed', 'success')], runs: 'forbidden' },
    })
    expect((await run(client, { prNumber: 7 })).branch).toBe('green')
  })

  it('a head without CI waits by default; `noCi: green` takes it as green', async () => {
    const { client } = github('a1', {})
    const waiting = await run(client, { prNumber: 7 })
    expect(waiting).toMatchObject({ state: 'none' })
    expect(waiting.branch).toBeUndefined()
    expect((await run(client, { prNumber: 7 }, { noCi: 'green' })).branch).toBe('green')
  })

  it('without a PR in the event, finds the open one from the task branch', async () => {
    const { requestJson, client } = github('a1', {
      a1: { checks: [check(1, 'test', 'completed', 'success')] },
    })
    const out = await run(client, { task: { branch: 'feat/x' } })
    expect(requestJson.mock.calls[0]?.[0]).toBe(
      '/repos/julianjab/ia-flow/pulls?state=open&head=julianjab%3Afeat%2Fx',
    )
    expect(out.branch).toBe('green')
  })
})
