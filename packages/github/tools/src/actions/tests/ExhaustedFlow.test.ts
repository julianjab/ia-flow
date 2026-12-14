import {
  ActionStep,
  Agent,
  createEvent,
  Engine,
  EventBus,
  InMemoryExecutionStore,
  Pipeline,
  ProviderRegistry,
  StaticPipelineSource,
} from '@ia-flow/agent-engine'
import { GithubClient } from '@ia-flow/github-api'
import { GithubTokenAuth } from '@ia-flow/github-auth'
import { describe, expect, it, vi } from 'vitest'
import { PostCommentAction } from '../PostCommentAction.js'
import { UpdateIssueAction } from '../UpdateIssueAction.js'

/** Un GitHub falso que anota cada llamada y contesta como si todo saliera bien. */
function fakeGithub() {
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({
      method: init.method ?? 'GET',
      path: new URL(url).pathname,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    })
    return new Response(JSON.stringify({ html_url: 'https://github.com/c/1' }), { status: 200 })
  })
  const client = new GithubClient({
    auth: new GithubTokenAuth('t'),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return { client, calls }
}

describe('un flujo sobre pipeline.<id>.exhausted', () => {
  it('avisa en el PR y bloquea el issue de la task que agotó el tope, sin onExhausted', async () => {
    const { client, calls } = fakeGithub()
    const bus = new EventBus()
    // Un agente: el tope se cuenta en las pipelines que corren como ejecución.
    const reviewer = new Agent(
      { id: 'reviewer', provider: 'fake', prompt: 'p' },
      new ProviderRegistry().register({ id: 'fake', run: (async () => ({})) as never }),
    )
    const capped = new Pipeline({
      id: 'pr-review',
      on: ['check_suite'],
      do: [reviewer],
      maxRuns: { max: 1 },
    })
    const flow = new Pipeline({
      id: 'pr-review-capped',
      on: ['pipeline.pr-review.exhausted'],
      do: [
        new ActionStep({
          action: new PostCommentAction({ client, id: 'post_notice' }),
          with: {
            target: 'pr-else-issue',
            summary: 'tope de {{max}} vueltas — el último check: {{trigger.payload.url}}',
            validations: [],
          },
        }),
        new ActionStep({
          action: new UpdateIssueAction({ client }),
          with: { addLabels: ['blocked'] },
        }),
      ],
    })
    const engine = new Engine({
      bus,
      pipelines: new StaticPipelineSource([capped, flow]),
      executions: new InMemoryExecutionStore(),
    })
    engine.start()

    const task = {
      owner: 'acme',
      repo: 'tienda-web',
      number: 7,
      pr: { number: 12 },
      url: 'https://ci/run/9',
    }
    const scope = { projectId: 'p', issue: 7 }
    await engine.dispatch(createEvent('check_suite', task, { scope }))
    await engine.dispatch(createEvent('check_suite', task, { scope }))

    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'POST /repos/acme/tienda-web/issues/12/comments',
      'POST /repos/acme/tienda-web/issues/7/labels',
    ])
    // Lo que traía el evento que agotó el tope (`url`, que no es de la task) llega en `trigger`.
    expect(JSON.stringify(calls[0]?.body)).toContain(
      'tope de 1 vueltas — el último check: https://ci/run/9',
    )
    expect(calls[1]?.body).toEqual({ labels: ['blocked'] })
  })
})
