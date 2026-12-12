import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { GithubClient } from '@ia-flow/github-api'
import { GithubTokenAuth } from '@ia-flow/github-auth'
import { describe, expect, it, vi } from 'vitest'
import { COMMENT_MARKER, CommentAction } from '../CommentAction.js'

function ctxFor(payload: Record<string, unknown>): PipelineExecutionContext {
  return { event: createEvent('e', payload), steps: {}, bus: new EventBus(), pipelineId: 'p' }
}

function fakeGithub() {
  const calls: Array<{ url: string; body: { body: string } }> = []
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string) })
    return new Response(JSON.stringify({ html_url: 'https://github.com/c/1' }), { status: 201 })
  })
  const client = new GithubClient({
    auth: new GithubTokenAuth('t'),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return { client, calls }
}

/** Lo esencial de un `issue_comment` crudo, como lo manda GitHub. */
const RAW_COMMENT = {
  action: 'created',
  issue: { number: 7 },
  comment: { body: '/ping' },
  repository: { full_name: 'acme/sandbox' },
}

describe('CommentAction', () => {
  it('comenta el texto tal cual, con la marca de ia-flow, en el issue de un crudo', async () => {
    const { client, calls } = fakeGithub()

    const result = await new CommentAction({ client }).run(ctxFor(RAW_COMMENT), { body: 'pong' })

    expect(result).toBe('Comentario publicado: https://github.com/c/1')
    expect(calls[0]?.url).toContain('/repos/acme/sandbox/issues/7/comments')
    expect(calls[0]?.body.body).toBe(`pong\n\n${COMMENT_MARKER}`)
  })

  it('en un evento de task usa owner/repo/number', async () => {
    const { client, calls } = fakeGithub()

    await new CommentAction({ client }).run(ctxFor({ owner: 'o', repo: 'r', number: 3 }), {
      body: 'hola',
    })

    expect(calls[0]?.url).toContain('/repos/o/r/issues/3/comments')
  })

  it('el PR de un pull_request crudo', async () => {
    const { client, calls } = fakeGithub()

    await new CommentAction({ client }).run(
      ctxFor({ pull_request: { number: 9 }, repository: { full_name: 'acme/sandbox' } }),
      { body: 'hola' },
    )

    expect(calls[0]?.url).toContain('/repos/acme/sandbox/issues/9/comments')
  })

  it('sin issue en el evento, falla diciendo qué falta', async () => {
    const { client } = fakeGithub()

    await expect(
      new CommentAction({ client }).run(ctxFor({ repository: { full_name: 'acme/x' } }), {
        body: 'hola',
      }),
    ).rejects.toThrow(/ni un issue en su scope/)
  })

  it('un evento derivado sin issue en el payload usa el issue de su scope', async () => {
    const { client, calls } = fakeGithub()
    const ctx: PipelineExecutionContext = {
      event: createEvent(
        'sandbox.ping',
        {},
        { scope: { issue: 'acme/sandbox#4', repo: 'acme/sandbox' } },
      ),
      steps: {},
      bus: new EventBus(),
      pipelineId: 'p',
    }

    await new CommentAction({ client }).run(ctx, { body: 'pong de b' })

    expect(calls[0]?.url).toContain('/repos/acme/sandbox/issues/4/comments')
  })

  it('un issue de scope mal formado no se usa', async () => {
    const { client } = fakeGithub()
    const ctx: PipelineExecutionContext = {
      event: createEvent('x', {}, { scope: { issue: '../../orgs/otra#1' } }),
      steps: {},
      bus: new EventBus(),
      pipelineId: 'p',
    }
    await expect(new CommentAction({ client }).run(ctx, { body: 'x' })).rejects.toThrow(
      /ni un issue en su scope/,
    )
  })
})
