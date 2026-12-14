import {
  createEvent,
  type DomainEvent,
  EventBus,
  type PipelineExecutionContext,
} from '@ia-flow/agent-engine'
import { describe, expect, it, vi } from 'vitest'
import { OpenSlackRequestAction, type OpenSlackRequestOptions } from '../OpenSlackRequestAction.js'

function setup(
  opts: { requests?: OpenSlackRequestOptions['requests'] | null; taken?: boolean } = {},
) {
  const bus = new EventBus()
  const published: DomainEvent<any>[] = []
  bus.subscribe('slack.request', (event) => {
    published.push(event)
  })
  const slack = {
    enabled: true,
    postMessage: vi.fn(async () => ({ channel: 'C0DEV', ts: '1700000000.000100' })),
    permalink: vi.fn(async () => 'https://acme.slack.com/archives/C0DEV/p1700000000000100'),
  }
  const quota = { take: vi.fn(() => opts.taken ?? true) }
  const requests =
    opts.requests === null ? undefined : (opts.requests ?? { channels: ['C0DEV'], agentsPerDay: 2 })
  const action = new OpenSlackRequestAction({
    slack,
    requests,
    quota,
    now: () => new Date('2026-12-14T15:00:00Z'),
  })
  const ctx = (
    payload: Record<string, unknown> = {},
    agentId: string | null = 'reviewer',
  ): PipelineExecutionContext => ({
    event: createEvent('agent.reviewer.done', payload, { scope: { repo: 'acme/tienda-web' } }),
    steps: {},
    bus,
    pipelineId: 'review',
    ...(agentId ? { agentId } : {}),
  })
  return { action, ctx, slack, quota, published }
}

const input = { channel: 'C0DEV', text: 'tienda-web: el checkout no valida el cupón vencido' }

describe('open_slack_request', () => {
  it('posts the request with the mark of the agent and dispatches its slack.request', async () => {
    const { action, ctx, slack, quota, published } = setup()
    const out = await action.run(ctx(), input)
    expect(out).toBe('Pedido abierto: https://acme.slack.com/archives/C0DEV/p1700000000000100')
    expect(quota.take).toHaveBeenCalledWith(
      { day: '2026-12-14', channel: 'C0DEV', agent: 'reviewer' },
      2,
    )
    expect(slack.postMessage).toHaveBeenCalledWith({
      channel: 'C0DEV',
      text: `${input.text}\n\n_Pedido abierto por el agente \`reviewer\`._`,
    })
    expect(published).toHaveLength(1)
    expect(published[0]?.payload).toEqual({
      text: input.text,
      channel: 'C0DEV',
      author: 'reviewer',
      ts: '1700000000.000100',
      threadTs: '1700000000.000100',
      eventId: 'slack.request:C0DEV:1700000000.000100',
      mentionsBot: false,
      openedBy: { agent: 'reviewer' },
    })
    expect(published[0]?.scope).toEqual({
      source: 'slack',
      channel: 'C0DEV',
      thread: 'C0DEV:1700000000.000100',
    })
  })

  it('does not open a request from the request of another agent: it cuts the loop', async () => {
    const { action, ctx, slack, quota } = setup()
    await expect(action.run(ctx({ openedBy: { agent: 'triage' } }), input)).rejects.toThrow(
      /un agente no abre otro pedido/,
    )
    expect(quota.take).not.toHaveBeenCalled()
    expect(slack.postMessage).not.toHaveBeenCalled()
  })

  it('stops at the daily cap', async () => {
    const { action, ctx, slack } = setup({ taken: false })
    await expect(action.run(ctx(), input)).rejects.toThrow(
      /reviewer ya abrió 2 pedido\(s\) hoy en C0DEV/,
    )
    expect(slack.postMessage).not.toHaveBeenCalled()
  })

  it('refuses a channel outside the list, a cap of 0, no config, or no agent', async () => {
    const outside = setup()
    await expect(
      outside.action.run(outside.ctx(), { ...input, channel: 'C0RANDOM' }),
    ).rejects.toThrow(/C0RANDOM no es un canal de pedidos/)
    const none = setup({ requests: { channels: ['C0DEV'], agentsPerDay: 0 } })
    await expect(none.action.run(none.ctx(), input)).rejects.toThrow(/Los agentes no abren pedidos/)
    const unset = setup({ requests: null })
    await expect(unset.action.run(unset.ctx(), input)).rejects.toThrow(/falta slack.requests/)
    const step = setup()
    await expect(step.action.run(step.ctx({}, null), input)).rejects.toThrow(/como tool/)
    for (const s of [outside, none, unset, step]) expect(s.slack.postMessage).not.toHaveBeenCalled()
  })
})
