/**
 * La respuesta de una persona en el hilo de un pedido de review, hasta la task a la que contesta:
 * `locateSlack` (puro, contra un hilo simulado), el texto que abre el hilo y el pipeline de entrada.
 */
import { describe, expect, it } from 'bun:test'
import { withThreadRefs } from '../actions/RequestSlackReviewAction.js'
import { locateSlack, type SlackThreadPort, type SlackThreadRoot } from './slack.js'

const ROOT =
  '<@U1> porfavor revisar\nhttps://github.com/acme/subscriptions/pull/12\nIssue: acme/subscriptions#7'

function thread(
  root: SlackThreadRoot | null = {
    text: ROOT,
    fromBot: true,
    fromSelf: true,
  },
) {
  const calls: string[] = []
  const port: SlackThreadPort = {
    rootOf: async (channel, threadTs) => {
      calls.push(`root ${channel} ${threadTs}`)
      return root ?? undefined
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
  it('takes the reply of a reviewer agent (a bot) in a thread this runner opened', async () => {
    const { port } = thread({ text: ROOT, fromBot: true, fromSelf: true })
    const location = await locateSlack(reply({ author: 'UGORDO', fromBot: true }), {
      threads: port,
    })
    expect(location).toMatchObject({ owner: 'acme', repo: 'subscriptions', number: 7, pr: 12 })
  })

  it('skips the reply of a bot in a thread another bot opened (agents talking among themselves)', async () => {
    const { port } = thread({ text: ROOT, fromBot: true, fromSelf: false })
    expect(
      await locateSlack(reply({ author: 'UGORDO', fromBot: true }), { threads: port }),
    ).toEqual({
      skip: 'el hilo no lo abrió este runner ni lo menciona',
    })
  })

  it('skips the reply of the same bot that opened the thread (the runner answering itself)', async () => {
    const { port } = thread({ text: ROOT, fromBot: true, fromSelf: true, author: 'UBOT' })
    expect(await locateSlack(reply({ author: 'UBOT', fromBot: true }), { threads: port })).toEqual({
      skip: 'la respuesta del mismo bot que abrió el hilo',
    })
  })

  it('skips a person replying in a thread another bot opened without mentioning this runner', async () => {
    const { port } = thread({ text: ROOT, fromBot: true, fromSelf: false })
    expect(await locateSlack(reply(), { threads: port })).toEqual({
      skip: 'el hilo no lo abrió este runner ni lo menciona',
    })
  })

  it('turns a reply in the bot thread into a comment on the issue, from the thread itself', async () => {
    const { port } = thread()
    const location = await locateSlack(reply(), {
      threads: port,
      users: { julianjab: { id: 'UJULI' } },
    })
    expect(location).toMatchObject({
      owner: 'acme',
      repo: 'subscriptions',
      number: 7,
      pr: 12,
      emit: 'issue_comment',
      comment: { body: 'cambia el color del botón', author: 'julianjab', id: 1700000001000200 },
      extra: {
        action: 'created',
        source: 'slack',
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

  it('takes a thread that another bot opened only when its first message mentions this runner', async () => {
    const other = thread({ text: ROOT, fromBot: true, fromSelf: false })
    expect(await locateSlack(reply(), { threads: other.port })).toEqual({
      skip: 'el hilo no lo abrió este runner ni lo menciona',
    })
    const tagged = thread({ text: ROOT, fromBot: true, fromSelf: false, mentionsSelf: true })
    expect(await locateSlack(reply(), { threads: tagged.port })).toMatchObject({
      owner: 'acme',
      number: 7,
    })
  })

  it('takes a thread that a person opened mentioning this runner', async () => {
    const { port } = thread({ text: ROOT, fromBot: false, mentionsSelf: true })
    expect(await locateSlack(reply(), { threads: port })).toMatchObject({
      owner: 'acme',
      repo: 'subscriptions',
      number: 7,
    })
  })

  it('still skips the reply of a bot in a thread that only mentions this runner', async () => {
    const { port } = thread({ text: ROOT, fromBot: false, mentionsSelf: true })
    expect(
      await locateSlack(reply({ author: 'UGORDO', fromBot: true }), { threads: port }),
    ).toEqual({ skip: 'la respuesta de un bot en un hilo que no abrió este runner' })
  })

  it('falls back to the Slack display name when the author is not in slack.users', async () => {
    const { port } = thread()
    expect(await locateSlack(reply(), { threads: port })).toMatchObject({
      comment: { author: 'nombre-UJULI' },
    })
  })

  it('asks the PR for the issue when the thread only carries the PR', async () => {
    const { port } = thread({
      text: 'revisar https://github.com/acme/subscriptions/pull/12',
      fromBot: true,
      fromSelf: true,
    })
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

    const human = thread({ text: ROOT, fromBot: false })
    expect(await locateSlack(reply(), { threads: human.port })).toEqual({
      skip: 'el hilo no lo abrió este runner ni lo menciona',
    })
    const missing = thread(null)
    expect(await locateSlack(reply(), { threads: missing.port })).toEqual({
      skip: 'el hilo no es un pedido del bot',
    })
    const noRefs = thread({ text: 'hola a todos', fromBot: true, fromSelf: true })
    expect(await locateSlack(reply(), { threads: noRefs.port })).toEqual({
      skip: 'el mensaje que abrió el hilo no trae un issue ni un PR',
    })
  })
})

describe('withThreadRefs', () => {
  it('adds the issue and the PR that the template left out', () => {
    expect(withThreadRefs('revisar', 'acme/subscriptions#7', 'https://gh/pr/12')).toBe(
      'revisar\nIssue: acme/subscriptions#7\nhttps://gh/pr/12',
    )
  })

  it('leaves the text alone when it already carries both', () => {
    const text = 'revisar https://gh/pr/12 de acme/subscriptions#7'
    expect(withThreadRefs(text, 'acme/subscriptions#7', 'https://gh/pr/12')).toBe(text)
  })

  it('adds only what is missing', () => {
    expect(withThreadRefs('x https://gh/pr/12', 'a/b#1', 'https://gh/pr/12')).toBe(
      'x https://gh/pr/12\nIssue: a/b#1',
    )
  })
})
