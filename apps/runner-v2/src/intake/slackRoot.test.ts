import { describe, expect, it } from 'bun:test'
import { readThreadRoot, ThreadRoots } from './slackRoot.js'

function slack(messages: Array<Record<string, unknown>> = []) {
  const reads: string[] = []
  return {
    reads,
    client: {
      replies: (async (ref: { channel: string; ts: string }) => {
        reads.push(`${ref.channel}:${ref.ts}`)
        return messages
      }) as never,
    },
  }
}

describe('readThreadRoot', () => {
  it('el hilo que abrió el runner: de un bot, propio, con su autor', async () => {
    const { client } = slack([{ user: 'UBOT', text: 'revisar acme/api#7' }])
    expect(await readThreadRoot(client, 'UBOT', 'C1', '1.0')).toEqual({
      text: 'revisar acme/api#7',
      fromBot: true,
      fromSelf: true,
      mentionsSelf: false,
      author: 'UBOT',
    })
  })

  it('el que abrió otro bot y menciona al runner', async () => {
    const { client } = slack([{ user: 'UOTRO', bot_id: 'B2', text: '<@UBOT> mirá acme/api#7' }])
    expect(await readThreadRoot(client, 'UBOT', 'C1', '1.0')).toMatchObject({
      fromBot: true,
      fromSelf: false,
      mentionsSelf: true,
      author: 'UOTRO',
    })
  })

  it('el que abrió una persona; sin el id del bot, nada es propio', async () => {
    const { client } = slack([{ user: 'UJULI', text: '<@UBOT> acme/api#7' }])
    expect(await readThreadRoot(client, undefined, 'C1', '1.0')).toMatchObject({
      fromBot: false,
      fromSelf: false,
      mentionsSelf: false,
    })
  })

  it('un hilo sin mensajes no tiene raíz', async () => {
    expect(await readThreadRoot(slack().client, 'UBOT', 'C1', '1.0')).toBeUndefined()
  })
})

describe('ThreadRoots', () => {
  it('lee el raíz de cada hilo una vez, hasta que vence', async () => {
    let now = 0
    const { client, reads } = slack([{ user: 'UBOT', text: 'acme/api#7' }])
    const roots = new ThreadRoots(client, 'UBOT', () => now)
    await roots.of('C1', '1.0')
    await roots.of('C1', '1.0')
    await roots.of('C1', '2.0')
    expect(reads).toEqual(['C1:1.0', 'C1:2.0'])
    now = 11 * 60_000
    await roots.of('C1', '1.0')
    expect(reads).toEqual(['C1:1.0', 'C1:2.0', 'C1:1.0'])
  })

  it('un error no se cachea', async () => {
    let fail = true
    const reads: string[] = []
    const roots = new ThreadRoots(
      {
        replies: (async () => {
          reads.push('read')
          if (fail) throw new Error('ratelimited')
          return [{ user: 'UBOT', text: 'x' }]
        }) as never,
      },
      'UBOT',
    )
    await expect(roots.of('C1', '1.0')).rejects.toThrow('ratelimited')
    fail = false
    expect(await roots.of('C1', '1.0')).toMatchObject({ fromSelf: true })
    expect(reads).toEqual(['read', 'read'])
  })
})
