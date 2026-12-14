/**
 * La respuesta de una persona en el hilo de un pedido de review, hasta la task a la que contesta:
 * `locateSlack` (puro, contra un hilo simulado), el texto que abre el hilo y el pipeline de entrada.
 */
import { describe, expect, it } from 'bun:test'
import { withThreadRefs } from '../actions/RequestSlackReviewAction.js'
import { locateSlack, type SlackThreadMessage, type SlackThreadPort, taskMessage } from './slack.js'

const ROOT =
  '<@U1> porfavor revisar\nhttps://github.com/acme/tienda-web/pull/12\nIssue: acme/tienda-web#7'

function thread(messages: SlackThreadMessage[] = [{ text: ROOT, fromBot: true }]) {
  const calls: string[] = []
  const port: SlackThreadPort = {
    messagesOf: async (channel, threadTs) => {
      calls.push(`thread ${channel} ${threadTs}`)
      return messages
    },
    permalink: async (channel, ts) =>
      `https://x.slack.com/archives/${channel}/p${ts.replace('.', '')}`,
    userName: async (id) => `nombre-${id}`,
  }
  return { port, calls }
}

const reply = (extra: Record<string, unknown> = {}) => ({
  text: 'cambia el color del botón',
  channel: 'CREV1',
  author: 'UJULI',
  ts: '1700000001.000200',
  threadTs: '1700000000.000100',
  isThreadReply: true,
  ...extra,
})

describe('locateSlack', () => {
  it('turns a reply in the bot thread into a comment on the issue, from the thread itself', async () => {
    const { port } = thread()
    const location = await locateSlack(reply(), {
      threads: port,
      users: { julianjab: { id: 'UJULI' } },
    })
    expect(location).toMatchObject({
      owner: 'acme',
      repo: 'tienda-web',
      number: 7,
      pr: 12,
      emit: 'issue_comment',
      comment: { body: 'cambia el color del botón', author: 'julianjab', id: 1700000001000200 },
      extra: {
        action: 'created',
        source: 'slack',
        authorLogin: 'julianjab',
        slack: {
          channel: 'CREV1',
          threadTs: '1700000000.000100',
          thread: 'https://x.slack.com/archives/CREV1/p1700000000000100',
        },
      },
    })
    expect(location).not.toHaveProperty('inspect')
    const { extra } = location as unknown as { extra: { replyInstructions: string } }
    expect(extra.replyInstructions).toContain('slack_post_message')
    expect(extra.replyInstructions).toContain('CREV1')
  })

  it('falls back to the Slack display name when the author is not in slack.users', async () => {
    const { port } = thread()
    const location = await locateSlack(reply(), { threads: port })
    expect(location).toMatchObject({ comment: { author: 'nombre-UJULI' } })
    // Un nombre de Slack no es un login: no puede pasar por un asignado.
    expect((location as unknown as { extra: object }).extra).not.toHaveProperty('authorLogin')
  })

  it('asks the PR for the issue when the thread only carries the PR', async () => {
    const { port } = thread([
      { text: 'revisar https://github.com/acme/tienda-web/pull/12', fromBot: true },
    ])
    const location = await locateSlack(reply(), { threads: port })
    expect(location).toMatchObject({ pr: 12, inspect: 12 })
    expect(location).not.toHaveProperty('number')
  })

  it('skips what is not a reply to a review request of the bot', async () => {
    const { port, calls } = thread()
    for (const extra of [
      { isThreadReply: false },
      { threadTs: undefined },
      { text: '' },
      { author: undefined },
    ]) {
      expect(await locateSlack(reply(extra), { threads: port }), JSON.stringify(extra)).toEqual({
        skip: 'slack.message no es la respuesta de un hilo',
      })
    }
    expect(calls).toEqual([])

    const human = thread([{ text: ROOT, fromBot: false }])
    expect(await locateSlack(reply(), { threads: human.port })).toEqual({
      skip: 'el hilo no es de una task del bot',
    })
    const missing = thread([])
    expect(await locateSlack(reply(), { threads: missing.port })).toEqual({
      skip: 'el hilo no es de una task del bot',
    })
    const noRefs = thread([{ text: 'hola a todos', fromBot: true }])
    expect(await locateSlack(reply(), { threads: noRefs.port })).toEqual({
      skip: 'el mensaje que abrió el hilo no trae un issue ni un PR',
    })
  })
})

describe('locateSlack in the thread of a Slack request', () => {
  const REQUEST = [
    { text: '<@UBOT> el checkout de tienda-web no calcula el envío', fromBot: false },
    { text: 'yo también lo vi', fromBot: false },
    {
      text: 'Issue: acme/tienda-web#42\nhttps://github.com/acme/tienda-web/issues/42',
      fromBot: true,
    },
    { text: 'Issue: acme/tienda-web#43', fromBot: true },
  ]

  it('takes the task from the first answer of the bot that names an issue', async () => {
    const { port } = thread(REQUEST)
    expect(await locateSlack(reply({ channel: 'C0DEV' }), { threads: port })).toMatchObject({
      owner: 'acme',
      repo: 'tienda-web',
      number: 42,
      emit: 'issue_comment',
      extra: { slack: { channel: 'C0DEV' } },
    })
  })

  it('skips the thread of a request the bot has not answered with an issue yet', async () => {
    const { port } = thread([
      REQUEST[0] as SlackThreadMessage,
      { text: 'lo estoy mirando', fromBot: true },
    ])
    expect(await locateSlack(reply(), { threads: port })).toEqual({
      skip: 'el hilo no es de una task del bot',
    })
  })
})

describe('taskMessage', () => {
  it('a person naming an issue in the thread does not make it a task', () => {
    expect(
      taskMessage([
        { text: 'pedido', fromBot: false },
        { text: 'es como acme/tienda-web#9', fromBot: false },
      ]),
    ).toBeUndefined()
  })
})

describe('withThreadRefs', () => {
  it('adds the issue and the PR that the template left out', () => {
    expect(withThreadRefs('revisar', 'acme/tienda-web#7', 'https://gh/pr/12')).toBe(
      'revisar\nIssue: acme/tienda-web#7\nhttps://gh/pr/12',
    )
  })

  it('leaves the text alone when it already carries both', () => {
    const text = 'revisar https://gh/pr/12 de acme/tienda-web#7'
    expect(withThreadRefs(text, 'acme/tienda-web#7', 'https://gh/pr/12')).toBe(text)
  })

  it('adds only what is missing', () => {
    expect(withThreadRefs('x https://gh/pr/12', 'a/b#1', 'https://gh/pr/12')).toBe(
      'x https://gh/pr/12\nIssue: a/b#1',
    )
  })
})
