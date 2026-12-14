/**
 * Un ✅ en el hilo de una task, hasta `task.approved` o el aviso a quien no puede aprobar:
 * `locateSlackReaction` contra un hilo y unos asignados simulados.
 */
import { describe, expect, it } from 'bun:test'
import type { SlackThreadMessage } from './slack.js'
import {
  isApproval,
  locateSlackReaction,
  notAssigneeNotice,
  slackReactionEvent,
  unknownUserNotice,
} from './slackApproval.js'

/** El hilo de un pedido: la raíz es de una persona y el bot contestó con el issue. */
const REQUEST_THREAD: SlackThreadMessage[] = [
  { text: 'el envío no se calcula en el checkout', fromBot: false, ts: '100.1' },
  {
    text: 'Issue: acme/tienda-web#7 https://github.com/acme/tienda-web/issues/7',
    fromBot: true,
    ts: '100.2',
  },
  { text: 'PRD listo, ¿lo aprueban?', fromBot: true, ts: '100.3' },
]

function deps(
  opts: { messages?: SlackThreadMessage[]; assignees?: string[]; withApprovals?: boolean } = {},
) {
  const replies: Array<{ channel: string; threadTs: string; text: string }> = []
  const reads: string[] = []
  return {
    replies,
    reads,
    deps: {
      users: { ana: { id: 'UANA' }, beto: { id: 'UBETO' } },
      threads: {
        messagesOf: async (channel: string, ts: string) => {
          reads.push(`${channel} ${ts}`)
          return opts.messages ?? REQUEST_THREAD
        },
        permalink: async (channel: string, ts: string) =>
          `https://x.slack.com/archives/${channel}/p${ts.replace('.', '')}`,
        userName: async (id: string) => `nombre-${id}`,
      },
      ...(opts.withApprovals === false
        ? {}
        : {
            approvals: {
              assigneesOf: async () => opts.assignees ?? ['Ana'],
              reply: async (channel: string, threadTs: string, text: string) =>
                void replies.push({ channel, threadTs, text }),
            },
          }),
    },
  }
}

const reaction = (extra: Record<string, unknown> = {}) => ({
  channel: 'CPED1',
  ts: '100.3',
  author: 'UANA',
  reaction: 'white_check_mark',
  eventId: 'Ev1',
  ...extra,
})

describe('locateSlackReaction', () => {
  it('a check mark of an assignee approves the task of the thread', async () => {
    const { deps: d, reads, replies } = deps()
    const location = await locateSlackReaction(reaction(), d)
    expect(location).toEqual({
      owner: 'acme',
      repo: 'tienda-web',
      number: 7,
      emit: 'task.approved',
      extra: {
        approvedBy: 'ana',
        reaction: 'white_check_mark',
        source: 'slack',
        slack: {
          channel: 'CPED1',
          threadTs: '100.1',
          thread: 'https://x.slack.com/archives/CPED1/p1001',
        },
      },
    })
    // Se lee el hilo desde el mensaje que recibió la reacción, y no se contesta nada.
    expect(reads).toEqual(['CPED1 100.3'])
    expect(replies).toEqual([])
  })

  it('tells someone who is not assigned that the check mark does not count', async () => {
    const { deps: d, replies } = deps({ assignees: ['ana'] })
    const location = await locateSlackReaction(reaction({ author: 'UBETO' }), d)
    expect(location).toEqual({ skip: 'beto no está asignado a acme/tienda-web#7' })
    expect(replies).toEqual([
      { channel: 'CPED1', threadTs: '100.1', text: notAssigneeNotice('UBETO', ['ana']) },
    ])
    expect(replies[0]?.text).toContain('<@UBETO>')
  })

  it('tells someone slack.users does not know that it cannot tell whether they are assigned', async () => {
    const { deps: d, replies } = deps()
    const location = await locateSlackReaction(reaction({ author: 'UOTRO' }), d)
    expect(location).toEqual({ skip: 'UOTRO no está en slack.users' })
    expect(replies.map((reply) => reply.text)).toEqual([unknownUserNotice('UOTRO')])
  })

  it('skips without a word what is not an approval in the thread of an issue', async () => {
    const prOnly: SlackThreadMessage[] = [
      {
        text: 'porfa revisar https://github.com/acme/tienda-web/pull/12',
        fromBot: true,
        ts: '1.0',
      },
    ]
    const cases = [
      [reaction({ reaction: 'eyes' }), deps()],
      [reaction({ author: undefined }), deps()],
      [reaction(), deps({ messages: [{ text: 'un mensaje cualquiera', fromBot: false }] })],
      [reaction(), deps({ messages: prOnly })],
      [reaction(), deps({ withApprovals: false })],
    ] as const
    for (const [raw, { deps: d, replies }] of cases) {
      expect(await locateSlackReaction(raw, d)).toHaveProperty('skip')
      expect(replies).toEqual([])
    }
  })
})

describe('slackReactionEvent', () => {
  it('carries the reacted message and who reacted, scoped by channel', () => {
    const event = slackReactionEvent({
      eventId: 'Ev1',
      user: 'UANA',
      reaction: 'heavy_check_mark',
      channel: 'CPED1',
      ts: '100.3',
    })
    expect(event.type).toBe('slack.reaction')
    expect(event.payload).toEqual({
      channel: 'CPED1',
      ts: '100.3',
      author: 'UANA',
      reaction: 'heavy_check_mark',
      eventId: 'Ev1',
    })
    expect(event.scope).toEqual({ source: 'slack', channel: 'CPED1' })
    expect(isApproval('heavy_check_mark')).toBe(true)
    expect(isApproval('+1')).toBe(false)
  })
})
