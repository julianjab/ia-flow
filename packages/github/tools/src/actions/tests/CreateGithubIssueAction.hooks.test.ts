import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { describe, expect, it, vi } from 'vitest'
import { CreateGithubIssueAction, type GithubProjectContext } from '../index.js'

const ctx = (): PipelineExecutionContext => ({
  event: createEvent('slack.request', { channel: 'C0DEV', ts: '10.1' }),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'intake',
})

function project(requestJson: unknown): GithubProjectContext {
  return {
    client: { requestJson } as unknown as GithubClient,
    board: { owner: 'acme', number: 1 },
    repos: [{ name: 'tienda-web' }],
  }
}

const created = () =>
  vi.fn(async (_path: string, _init?: unknown) => ({
    node_id: 'I_1',
    number: 42,
    id: 9001,
    html_url: 'https://github.com/acme/tienda-web/issues/42',
  }))

const input = { repo: 'tienda-web', title: 'El envío no se calcula', body: 'Pasa en el checkout.' }

describe('CreateGithubIssueAction hooks', () => {
  it('writes the sections of the hook into the body it creates', async () => {
    const requestJson = created()
    await new CreateGithubIssueAction(project(requestJson), {
      sections: async () => [{ id: 'slack', markdown: '## Slack\n\nhttps://acme.slack.com/x' }],
    }).run(ctx(), input)
    const init = requestJson.mock.calls[0]?.[1] as { body: string } | undefined
    const body = JSON.parse(init?.body ?? '{}').body
    expect(body).toContain('Pasa en el checkout.')
    expect(body).toContain('<!-- ia-flow:slack -->')
    expect(body).toContain('## Slack\n\nhttps://acme.slack.com/x')
  })

  it('tells onCreated which issue it created, with its url', async () => {
    const onCreated = vi.fn(async () => {})
    const event = ctx()
    await new CreateGithubIssueAction(project(created()), { onCreated }).run(event, input)
    expect(onCreated).toHaveBeenCalledWith(
      {
        owner: 'acme',
        repo: 'tienda-web',
        number: 42,
        url: 'https://github.com/acme/tienda-web/issues/42',
      },
      event,
    )
  })

  it('a failed onCreated does not undo the issue: it comes back as a notice', async () => {
    const out = await new CreateGithubIssueAction(project(created()), {
      onCreated: async () => {
        throw new Error('Slack no contestó')
      },
    }).run(ctx(), input)
    expect(JSON.parse(out as string)).toMatchObject({
      issueNumber: 42,
      notice: 'issue creado, pero Slack no contestó',
    })
  })

  it('a failed section creates nothing', async () => {
    const requestJson = created()
    await expect(
      new CreateGithubIssueAction(project(requestJson), {
        sections: async () => {
          throw new Error('sin permalink')
        },
      }).run(ctx(), input),
    ).rejects.toThrow(/sin permalink/)
    expect(requestJson).not.toHaveBeenCalled()
  })
})
