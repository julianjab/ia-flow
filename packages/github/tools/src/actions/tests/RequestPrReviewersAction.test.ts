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

type Init = { method?: string; body?: string } | undefined

/** Un `requestJson` falso que responde por método: el GET del PR trae `pr`, el POST lo que dé
 *  `post` (o tira lo que tire). */
function fakeClient(pr: unknown, post: () => unknown = () => ({})) {
  const requestJson = vi.fn(async (_path: string, init?: Init) =>
    init?.method === 'POST' ? post() : pr,
  )
  return { requestJson, client: { requestJson } as unknown as GithubClient }
}

const posts = (requestJson: ReturnType<typeof fakeClient>['requestJson']) =>
  requestJson.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([path, init]) => ({ path, body: JSON.parse(init?.body ?? '{}') }))

describe('RequestPrReviewersAction', () => {
  it('requests the review of the given logins on the task PR', async () => {
    const { requestJson, client } = fakeClient({ user: { login: 'autor' } })
    const out = await new RequestPrReviewersAction(client).run(ctx(reviewEvent), {
      reviewers: ['a', 'b'],
    })
    expect(requestJson.mock.calls[0]?.[0]).toBe('/repos/julianjab/ia-flow/pulls/7')
    expect(posts(requestJson)).toEqual([
      {
        path: '/repos/julianjab/ia-flow/pulls/7/requested_reviewers',
        body: { reviewers: ['a', 'b'] },
      },
    ])
    expect(out).toBe('Review del PR #7 pedida a @a, @b')
  })

  it('with no reviewers configured, requests nothing and says so (T277)', async () => {
    const { requestJson, client } = fakeClient({ user: { login: 'autor' } })
    const out = await new RequestPrReviewersAction(client).run(ctx(reviewEvent), { reviewers: [] })
    expect(requestJson).not.toHaveBeenCalled()
    expect(out).toBe('Review del PR #7 sin pedir: no hay revisores configurados')
  })

  it('leaves the PR author out and requests the rest', async () => {
    const { requestJson, client } = fakeClient({ user: { login: 'autor' } })
    const out = await new RequestPrReviewersAction(client).run(ctx(reviewEvent), {
      reviewers: ['autor', 'otro'],
    })
    expect(posts(requestJson)).toEqual([
      {
        path: '/repos/julianjab/ia-flow/pulls/7/requested_reviewers',
        body: { reviewers: ['otro'] },
      },
    ])
    expect(out).toMatch(/pedida a @otro/)
    expect(out).toMatch(/sin pedir a @autor: es el autor del PR/)
  })

  it('compares the author login ignoring case, keeping the casing of the rest', async () => {
    const { requestJson, client } = fakeClient({ user: { login: 'JulianJab' } })
    await new RequestPrReviewersAction(client).run(ctx(reviewEvent), {
      reviewers: ['julianjab', 'Otro'],
    })
    expect(posts(requestJson).map((p) => p.body)).toEqual([{ reviewers: ['Otro'] }])
  })

  it('does not POST when the author is the only reviewer, and says so', async () => {
    const { requestJson, client } = fakeClient({ user: { login: 'autor' } })
    const out = await new RequestPrReviewersAction(client).run(ctx(reviewEvent), {
      reviewers: ['autor'],
    })
    expect(requestJson).toHaveBeenCalledTimes(1)
    expect(posts(requestJson)).toEqual([])
    expect(out).toMatch(/sin pedir: @autor es el autor del PR/)
    expect(out).toMatch(/no queda nadie/)
  })

  it('requests everyone when the PR does not say its author', async () => {
    const { requestJson, client } = fakeClient({ user: null })
    const out = await new RequestPrReviewersAction(client).run(ctx(reviewEvent), {
      reviewers: ['autor', 'otro'],
    })
    expect(posts(requestJson).map((p) => p.body)).toEqual([{ reviewers: ['autor', 'otro'] }])
    expect(out).toBe('Review del PR #7 pedida a @autor, @otro')
  })

  it("does not throw on GitHub's author 422 (the author changed after the read): it reports it", async () => {
    const { client } = fakeClient({ user: { login: 'otro' } }, () => {
      throw new Error(
        'GithubClient: GitHub API → 422: {"message":"Review cannot be requested from pull request author."}',
      )
    })
    await expect(
      new RequestPrReviewersAction(client).run(ctx(reviewEvent), { reviewers: ['julianjab'] }),
    ).resolves.toMatch(/incluye al autor del PR/)
  })

  it('rethrows any other error of the POST', async () => {
    const { client } = fakeClient({ user: { login: 'otro' } }, () => {
      throw new Error('GitHub API → 404: Not Found')
    })
    await expect(
      new RequestPrReviewersAction(client).run(ctx(reviewEvent), { reviewers: ['julianjab'] }),
    ).rejects.toThrow(/404/)
  })

  it('rethrows an error reading the PR, without POSTing', async () => {
    const requestJson = vi.fn().mockRejectedValueOnce(new Error('GitHub API → 500: boom'))
    const action = new RequestPrReviewersAction({ requestJson } as unknown as GithubClient)
    await expect(action.run(ctx(reviewEvent), { reviewers: ['julianjab'] })).rejects.toThrow(/500/)
    expect(requestJson).toHaveBeenCalledTimes(1)
  })

  it('still validates its input: a reviewer is a non-empty login', async () => {
    const action = new RequestPrReviewersAction({ requestJson: vi.fn() } as unknown as GithubClient)
    await expect(action.run(ctx(reviewEvent), { reviewers: [''] })).rejects.toThrow()
  })
})
