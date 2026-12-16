/**
 * Un mensaje de Slack hasta la task de la que habla: `locateSlack` (puro, contra un hilo simulado)
 * sólo la ubica y publica los hechos (quién abrió el hilo, si es un bot, si menciona al runner) para
 * que la config decida; y el texto que abre el hilo.
 */
import { describe, expect, it } from 'bun:test'
import { withThreadRefs } from '../actions/RequestSlackReviewAction.js'
import { locateSlack, type SlackThreadPort, type SlackThreadRoot } from './slack.js'

const ROOT =
  '<@U1> porfavor revisar\nhttps://github.com/acme/subscriptions/pull/12\nIssue: acme/subscriptions#7'

function thread(root: SlackThreadRoot | null = { text: ROOT, fromBot: true }) {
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
          ts: '1700000001.000200',
        },
      },
    })
    expect(location).not.toHaveProperty('inspect')
    const { extra } = location as unknown as { extra: { replyInstructions: string } }
    expect(extra.replyInstructions).toContain('slack_post_message')
    expect(extra.replyInstructions).toContain('CREV1')
  })

  it('publishes the facts a config filters on, without filtering', async () => {
    const { port } = thread({
      text: ROOT,
      fromBot: true,
      fromSelf: false,
      mentionsSelf: true,
      author: 'UOTHER',
    })
    const location = await locateSlack(reply({ authorIsBot: true, mentionsBot: true }), {
      threads: port,
    })
    expect(location).toMatchObject({
      number: 7,
      extra: {
        slack: {
          isThreadReply: true,
          author: 'UJULI',
          authorIsBot: true,
          mentionsSelf: true,
          root: { fromBot: true, fromSelf: false, mentionsSelf: true, author: 'UOTHER' },
        },
      },
    })
  })

  it('takes what main used to skip: a thread a person opened, a bot reply', async () => {
    for (const root of [
      { text: ROOT, fromBot: false },
      { text: ROOT, fromBot: true, fromSelf: false },
    ]) {
      const { port } = thread(root)
      expect(await locateSlack(reply({ authorIsBot: true }), { threads: port })).toMatchObject({
        number: 7,
      })
    }
  })

  it('uses the root the ingress put in the event, without asking Slack', async () => {
    const { port, calls } = thread(null)
    const root = { text: ROOT, fromBot: true, fromSelf: true, mentionsSelf: false, author: 'UBOT' }
    const location = await locateSlack(reply({ root }), { threads: port })
    expect(location).toMatchObject({ number: 7, extra: { slack: { root: { fromSelf: true } } } })
    expect(calls).toEqual([])
  })

  it('outside a thread, the task comes from the message itself, and the reply opens a thread under it', async () => {
    const { port, calls } = thread()
    const location = await locateSlack(
      reply({ isThreadReply: false, threadTs: undefined, text: 'mirá acme/subscriptions#9' }),
      { threads: port },
    )
    expect(location).toMatchObject({
      number: 9,
      extra: { slack: { isThreadReply: false, threadTs: '1700000001.000200' } },
    })
    expect((location as unknown as { extra: { slack: object } }).extra.slack).not.toHaveProperty(
      'root',
    )
    expect(calls).toEqual([])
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
    })
    const location = await locateSlack(reply(), { threads: port })
    expect(location).toMatchObject({ pr: 12, inspect: 12 })
    expect(location).not.toHaveProperty('number')
  })

  it('skips only what has no task: no issue nor PR, an unreadable root, a message without text', async () => {
    const { port } = thread()
    for (const extra of [{ text: '' }, { author: undefined }]) {
      expect(await locateSlack(reply(extra), { threads: port }), JSON.stringify(extra)).toEqual({
        skip: 'slack.message sin canal, ts, autor o texto',
      })
    }
    expect(await locateSlack(reply({ threadTs: undefined }), { threads: port })).toEqual({
      skip: 'una respuesta de hilo sin threadTs',
    })
    const missing = thread(null)
    expect(await locateSlack(reply(), { threads: missing.port })).toEqual({
      skip: 'no se pudo leer el mensaje que abrió el hilo',
    })
    const noRefs = thread({ text: 'hola a todos', fromBot: true })
    expect(await locateSlack(reply(), { threads: noRefs.port })).toEqual({
      skip: 'el mensaje que abrió el hilo no trae un issue ni un PR',
    })
    expect(
      await locateSlack(reply({ isThreadReply: false, text: 'hola' }), { threads: port }),
    ).toEqual({ skip: 'el mensaje no trae un issue ni un PR' })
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
