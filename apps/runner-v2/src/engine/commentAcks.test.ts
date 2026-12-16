import { afterEach, describe, expect, it } from 'bun:test'
import { createEvent } from '@ia-flow/agent-engine'
import { ACKS, type CommentAckPorts, commentAcks, QUEUED_MARK } from './commentAcks.js'

const SCOPE = { projectId: 'p', repo: 'acme/app', issue: 'acme/app#12' }

function comment(extra: Record<string, unknown> = {}) {
  return createEvent(
    'issue_comment',
    {
      owner: 'acme',
      repo: 'app',
      number: 12,
      action: 'created',
      body: 'sumá un test para el caso vacío',
      author: 'ana',
      commentId: 555,
      ...extra,
    },
    { scope: SCOPE },
  )
}

const fromSlack = (ts: string | null = '1700000001.000200') =>
  comment({
    source: 'slack',
    slack: { channel: 'C1', threadTs: '1700000000.000100', ...(ts ? { ts } : {}) },
  })

function ports(over: Partial<CommentAckPorts> = {}) {
  const github: Array<{ path: string; body?: unknown }> = []
  const slack: string[] = []
  const logs: string[] = []
  const value: CommentAckPorts = {
    github: () => ({
      requestJson: async <T>(path: string, init?: RequestInit): Promise<T> => {
        github.push({ path, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) })
        return (
          init?.method
            ? {}
            : {
                issue_url: 'https://api.github.com/repos/acme/app/issues/34',
                html_url: 'https://github.com/acme/app/pull/34#issuecomment-555',
              }
        ) as T
      },
    }),
    slack: {
      enabled: true,
      addReaction: async ({ channel, ts, name }) => {
        slack.push(`+${name}@${channel}/${ts}`)
      },
      removeReaction: async ({ channel, ts, name }) => {
        slack.push(`-${name}@${channel}/${ts}`)
      },
    },
    log: (line) => logs.push(line),
    ...over,
  }
  return { value, github, slack, logs }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const ack = { executionId: 'exec-1', pipelineId: 'reply' }

describe('commentAcks — el acuse de un comentario humano', () => {
  const line = ACKS.githubQueuedLine
  afterEach(() => {
    ACKS.githubQueuedLine = line
  })

  it('inyectado en GitHub: 👀 sobre el comentario', async () => {
    const { value, github } = ports()
    commentAcks(value).injected({ event: comment(), executionId: 'exec-1' })
    await settle()

    expect(github).toEqual([
      { path: '/repos/acme/app/issues/comments/555/reactions', body: { content: 'eyes' } },
    ])
  })

  it('en cola en GitHub: nada (no hay ⏳ entre sus reacciones)', async () => {
    const { value, github } = ports()
    commentAcks(value).queued({ event: comment(), ...ack })
    commentAcks(value).started({ event: comment(), ...ack })
    await settle()

    expect(github).toEqual([])
  })

  it('en cola en GitHub con la línea activada: la deja en el issue o PR del comentario', async () => {
    ACKS.githubQueuedLine = '⏳ [Tu comentario]({link}) queda en cola.'
    const { value, github } = ports()
    commentAcks(value).queued({ event: comment(), ...ack })
    await settle()

    expect(github[1]).toEqual({
      path: '/repos/acme/app/issues/34/comments',
      body: {
        body: `${QUEUED_MARK}\n⏳ [Tu comentario](https://github.com/acme/app/pull/34#issuecomment-555) queda en cola.`,
      },
    })
  })

  it('Slack: 👀 al inyectar; ⏳ al encolar, que pasa a 👀 cuando arranca', async () => {
    const { value, slack } = ports()
    const acks = commentAcks(value)
    acks.injected({ event: fromSlack('1.1'), executionId: 'exec-1' })
    acks.queued({ event: fromSlack('2.2'), ...ack })
    await settle()
    acks.started({ event: fromSlack('2.2'), ...ack })
    await settle()

    expect(slack).toEqual([
      '+eyes@C1/1.1',
      '+hourglass_flowing_sand@C1/2.2',
      '-hourglass_flowing_sand@C1/2.2',
      '+eyes@C1/2.2',
    ])
  })

  it('Slack sin el ts del mensaje o sin token: no reacciona', async () => {
    const noTs = ports()
    commentAcks(noTs.value).queued({ event: fromSlack(null), ...ack })
    const off = ports({
      slack: { enabled: false, addReaction: async () => {}, removeReaction: async () => {} },
    })
    commentAcks(off.value).injected({ event: fromSlack(), executionId: 'exec-1' })
    await settle()

    expect(noTs.slack).toEqual([])
    expect(noTs.github).toEqual([])
    expect(off.github).toEqual([])
  })

  it('un bot o un comentario del engine no reciben acuse', async () => {
    const { value, github, slack } = ports()
    const acks = commentAcks(value)
    acks.injected({ event: comment({ author: 'ci-helper[bot]' }), executionId: 'exec-1' })
    acks.queued({ event: comment({ body: '<!-- ia-flow:report --> listo' }), ...ack })
    await settle()

    expect(github).toEqual([])
    expect(slack).toEqual([])
  })

  it('si GitHub falla, lo loguea y no tira', async () => {
    const { value, logs } = ports({
      github: () => ({
        requestJson: async () => {
          throw new Error('403')
        },
      }),
    })
    expect(() =>
      commentAcks(value).injected({ event: comment(), executionId: 'exec-1' }),
    ).not.toThrow()
    await settle()

    expect(logs[0]).toContain('no pude dar el acuse (injected)')
  })
})
