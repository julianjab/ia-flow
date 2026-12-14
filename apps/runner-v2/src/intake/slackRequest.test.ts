import { describe, expect, it } from 'bun:test'
import type { SlackSocketEvent } from '@ia-flow/slack-socket'
import { classifyRequest, requestText, slackRequestEvent } from './slackRequest.js'

const message = (extra: Partial<SlackSocketEvent> = {}): SlackSocketEvent => ({
  kind: 'app_mention',
  eventId: 'Ev1',
  channel: 'C0DEV',
  user: 'U1',
  text: '<@UBOT> el checkout de tienda-web no calcula el envío',
  ts: '10.1',
  isThreadReply: false,
  mentions: ['UBOT'],
  ...extra,
})

const requests = { channels: ['C0DEV'] }

describe('classifyRequest', () => {
  it('a root message in an allowed channel is a request, mention or not', () => {
    expect(classifyRequest(message(), requests, 'UBOT')).toEqual({ request: true })
    expect(classifyRequest(message({ kind: 'message', mentions: [] }), requests, 'UBOT')).toEqual({
      request: true,
    })
  })

  it('a thread reply is never a request: it answers a task', () => {
    const reply = message({ threadTs: '9.0', isThreadReply: true })
    expect(classifyRequest(reply, requests, 'UBOT')).toEqual({ request: false })
  })

  it('without slack.requests no message is a request', () => {
    expect(classifyRequest(message(), undefined, 'UBOT')).toEqual({ request: false })
  })

  it('ignores a mention to the bot outside the list, and says why', () => {
    const verdict = classifyRequest(message({ channel: 'C0RANDOM' }), requests, 'UBOT')
    expect(verdict).toEqual({
      request: false,
      ignored: 'el canal C0RANDOM no está en slack.requests.channels',
    })
  })

  it('a plain message outside the list is not even worth a log', () => {
    const verdict = classifyRequest(
      message({ channel: 'C0RANDOM', kind: 'message', mentions: [] }),
      requests,
      'UBOT',
    )
    expect(verdict).toEqual({ request: false })
  })
})

describe('requestText', () => {
  it('drops the mention to the bot and keeps the rest', () => {
    expect(requestText('<@UBOT>  arreglá <@U2> el envío', 'UBOT')).toBe('arreglá <@U2> el envío')
  })

  it('keeps the lines, lists and indentation of a longer request', () => {
    const text = [
      '<@UBOT> el checkout de tienda-web falla:',
      '- no calcula el envío',
      '- el total queda en 0',
      '',
      'Pasa con este carrito:',
      '    { "items": [1, 2] }',
    ].join('\n')
    expect(requestText(text, 'UBOT')).toBe(
      [
        'el checkout de tienda-web falla:',
        '- no calcula el envío',
        '- el total queda en 0',
        '',
        'Pasa con este carrito:',
        '    { "items": [1, 2] }',
      ].join('\n'),
    )
  })

  it('drops a mention in the middle of a line without leaving a double space', () => {
    expect(requestText('mirá <@UBOT> esto', 'UBOT')).toBe('mirá esto')
  })

  it('without the bot id, only trims', () => {
    expect(requestText('  <@UBOT> hola ', undefined)).toBe('<@UBOT> hola')
  })
})

describe('slackRequestEvent', () => {
  it('carries the request, threaded on its own message', () => {
    const event = slackRequestEvent(message(), 'UBOT')
    expect(event.type).toBe('slack.request')
    expect(event.payload).toEqual({
      text: 'el checkout de tienda-web no calcula el envío',
      channel: 'C0DEV',
      author: 'U1',
      ts: '10.1',
      threadTs: '10.1',
      eventId: 'Ev1',
      mentionsBot: true,
    })
    expect(event.scope).toEqual({ source: 'slack', channel: 'C0DEV', thread: 'C0DEV:10.1' })
  })
})
