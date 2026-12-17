import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { GithubClient } from '@ia-flow/github-api'
import { GithubTokenAuth } from '@ia-flow/github-auth'
import { describe, expect, it, vi } from 'vitest'
import { ReactToCommentAction } from '../ReactToCommentAction.js'

const ISSUE = { owner: 'acme', repo: 'subscriptions', number: 42 }

const ctx = (extra: Record<string, unknown> = {}): PipelineExecutionContext => ({
  event: createEvent('e', { ...ISSUE, ...extra }),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'p',
})

function fakeGithub() {
  const urls: string[] = []
  const fetchImpl = vi.fn(async (url: string) => {
    urls.push(url)
    return new Response(JSON.stringify({ id: 1 }), { status: 201 })
  })
  const client = new GithubClient({
    auth: new GithubTokenAuth('gho_x'),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return { client, urls }
}

describe('ReactToCommentAction', () => {
  it('reacts to a GitHub comment of the issue', async () => {
    const { client, urls } = fakeGithub()
    await new ReactToCommentAction(client).run(ctx({ commentId: 7 }), {
      comment_id: 7,
      reaction: '+1',
    })
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain('/repos/acme/subscriptions/issues/comments/7/reactions')
  })

  it('a comment that came from Slack has no GitHub comment: it says so instead of a 404', async () => {
    const { client, urls } = fakeGithub()
    const slackId = 1797384678874519
    const result = await new ReactToCommentAction(client).run(
      ctx({ source: 'slack', commentId: slackId }),
      { comment_id: slackId, reaction: '+1' },
    )
    expect(urls).toEqual([])
    expect(JSON.stringify(result)).toContain('llegó por Slack')
  })

  it('from a Slack event, another comment id still goes to GitHub', async () => {
    const { client, urls } = fakeGithub()
    await new ReactToCommentAction(client).run(ctx({ source: 'slack', commentId: 1 }), {
      comment_id: 7,
      reaction: '-1',
    })
    expect(urls).toHaveLength(1)
  })
})
