import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { describe, expect, it, vi } from 'vitest'
import { RequestPrReviewersAction } from '../index.js'

const ctx = (payload: Record<string, unknown>): PipelineExecutionContext => ({
  event: createEvent('issue.status_changed', payload),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'review',
})
/** La card que llega a Tests: el intake trae el PR abierto de la task en `task.pr`. */
const reviewEvent = {
  owner: 'julianjab',
  repo: 'ia-flow',
  task: { pr: { number: 7, headSha: 'abc1234567' } },
}

describe('RequestPrReviewersAction', () => {
  it('requests the review of the given logins on the task PR', async () => {
    const requestJson = vi.fn().mockResolvedValueOnce({})
    const action = new RequestPrReviewersAction({ requestJson } as unknown as GithubClient)
    const out = await action.run(ctx(reviewEvent), { reviewers: ['julianjab'] })
    const [path, init] = requestJson.mock.calls[0] as unknown as [
      string,
      { method: string; body: string },
    ]
    expect(path).toBe('/repos/julianjab/ia-flow/pulls/7/requested_reviewers')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ reviewers: ['julianjab'] })
    expect(out).toBe('Review del PR #7 pedida a @julianjab')
  })

  it("does not throw when a reviewer is the PR author (GitHub's 422): it reports it", async () => {
    const author = new Error(
      'GithubClient: GitHub API → 422: {"message":"Review cannot be requested from pull request author."}',
    )
    const requestJson = vi.fn().mockRejectedValueOnce(author)
    const action = new RequestPrReviewersAction({ requestJson } as unknown as GithubClient)
    await expect(action.run(ctx(reviewEvent), { reviewers: ['julianjab'] })).resolves.toMatch(
      /incluye al autor del PR/,
    )
  })

  it('rethrows any other error', async () => {
    const requestJson = vi.fn().mockRejectedValueOnce(new Error('GitHub API → 404: Not Found'))
    const action = new RequestPrReviewersAction({ requestJson } as unknown as GithubClient)
    await expect(action.run(ctx(reviewEvent), { reviewers: ['julianjab'] })).rejects.toThrow(/404/)
  })

  it('needs at least one reviewer', async () => {
    const action = new RequestPrReviewersAction({ requestJson: vi.fn() } as unknown as GithubClient)
    await expect(action.run(ctx(reviewEvent), { reviewers: [] })).rejects.toThrow()
  })
})
