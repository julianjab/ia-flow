import { describe, expect, it } from 'bun:test'
import { createEvent, type DroppedEvent } from '@ia-flow/agent-engine'
import { DROP_MARK, type DropNoticePorts, dropNoticeText, noticeDropped } from './dropNotice.js'

const SCOPE = { projectId: 'p', repo: 'acme/app', issue: 'acme/app#12' }

function comment(extra: Record<string, unknown> = {}) {
  return createEvent(
    'issue_comment',
    {
      owner: 'acme',
      repo: 'app',
      number: 12,
      action: 'created',
      body: 'probá con el endpoint nuevo',
      author: 'ana',
      commentId: 555,
      ...extra,
    },
    { scope: SCOPE },
  )
}

const skipped = (event = comment()): DroppedEvent => ({
  event,
  reason: 'skipped',
  pipelineId: 'comment',
  detail: 'la task estaba ocupada',
  executionId: 'exec-1',
})

/** Un GitHub falso: el comentario 555 está en el PR #34 (la task es el issue #12). */
function ports(over: Partial<DropNoticePorts> = {}) {
  const requests: Array<{ path: string; init?: RequestInit }> = []
  const slack: Array<{ channel: string; text: string; threadTs?: string }> = []
  const logs: string[] = []
  const github = {
    requestJson: async <T>(path: string, init?: RequestInit): Promise<T> => {
      requests.push({ path, ...(init ? { init } : {}) })
      if (!init?.method) {
        return {
          issue_url: 'https://api.github.com/repos/acme/app/issues/34',
          html_url: 'https://github.com/acme/app/pull/34#issuecomment-555',
        } as T
      }
      return {} as T
    },
  }
  const value: DropNoticePorts = {
    github: () => github,
    slack: {
      enabled: true,
      postMessage: async (input) => {
        slack.push(input)
        return {}
      },
    },
    log: (line) => logs.push(line),
    ...over,
  }
  return { value, requests, slack, logs }
}

/** Lo que dispara `dropped` sale en segundo plano: se espera a que se asiente. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('noticeDropped — el aviso a quien comentó y no corrió', () => {
  it('responde en el issue o PR del comentario de GitHub, con la marca del engine y su link', async () => {
    const { value, requests } = ports()
    noticeDropped(value)(skipped())
    await settle()

    expect(requests[0]?.path).toBe('/repos/acme/app/issues/comments/555')
    expect(requests[1]?.path).toBe('/repos/acme/app/issues/34/comments')
    const body = JSON.parse(String(requests[1]?.init?.body)).body as string
    expect(body.startsWith(DROP_MARK)).toBe(true)
    expect(body).toContain('[Tu comentario](https://github.com/acme/app/pull/34#issuecomment-555)')
    expect(body).toContain('llegó mientras un agente trabajaba')
  })

  it('un mensaje de Slack se contesta en su hilo, no en GitHub', async () => {
    const { value, requests, slack } = ports()
    const event = comment({ source: 'slack', slack: { channel: 'C1', threadTs: '1700.1' } })
    noticeDropped(value)(skipped(event))
    await settle()

    expect(requests).toEqual([])
    expect(slack).toHaveLength(1)
    expect(slack[0]).toMatchObject({ channel: 'C1', threadTs: '1700.1' })
    expect(slack[0]?.text).toContain('Tu mensaje llegó mientras un agente trabajaba')
  })

  it('un bot, un comentario del engine u otro tipo de evento no avisan', async () => {
    const { value, requests, slack } = ports()
    const notice = noticeDropped(value)
    notice(skipped(comment({ author: 'ci-helper[bot]' })))
    notice(skipped(comment({ body: '<!-- ia-flow:report --> listo' })))
    notice({ ...skipped(), event: createEvent('issue.labeled', { owner: 'acme', repo: 'app' }) })
    notice(skipped(comment({ owner: '../x' })))
    await settle()

    expect(requests).toEqual([])
    expect(slack).toEqual([])
  })

  it('sin token de Slack no avisa en el hilo ni tira', async () => {
    const { value, slack, logs } = ports({
      slack: { enabled: false, postMessage: async () => ({}) },
    })
    const event = comment({ source: 'slack', slack: { channel: 'C1', threadTs: '1700.1' } })
    noticeDropped(value)(skipped(event))
    await settle()

    expect(slack).toEqual([])
    expect(logs).toEqual([])
  })

  it('si GitHub falla, lo loguea y no tira', async () => {
    const { value, logs } = ports({
      github: () => ({
        requestJson: async () => {
          throw new Error('502')
        },
      }),
    })
    expect(() => noticeDropped(value)(skipped())).not.toThrow()
    await settle()

    expect(logs[0]).toContain('no pude avisar')
    expect(logs[0]).toContain('502')
  })
})

describe('dropNoticeText', () => {
  it('skip: corto, sin nombrar la pipeline', () => {
    expect(dropNoticeText(skipped(), 'Tu comentario')).toBe(
      '⏭️ Tu comentario llegó mientras un agente trabajaba y no se atendió. Escribilo de nuevo cuando termine.',
    )
  })

  it('superseded: dice a qué columna pasó la tarea, no el `when`', () => {
    const drop: DroppedEvent = {
      ...skipped(),
      reason: 'superseded',
      detail: 'ya no aplica al tomar su turno: item.status es "Build"',
      current: comment({ item: { status: 'Build' } }),
    }
    expect(dropNoticeText(drop, 'Tu comentario')).toBe(
      '⏭️ Tu comentario esperó su turno, pero la tarea ya pasó a Build y no aplica. Si sigue haciendo falta, escribilo de nuevo.',
    )
  })

  it('superseded sin columna conocida: no la inventa', () => {
    const drop: DroppedEvent = { ...skipped(), reason: 'superseded', detail: 'x' }
    expect(dropNoticeText(drop, 'Tu mensaje')).toContain('cuando le tocó ya no aplicaba')
  })
})
