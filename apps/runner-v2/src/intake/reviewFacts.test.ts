import { describe, expect, it } from 'bun:test'
import {
  Capabilities,
  CapabilityTextClassifier,
  Condition,
  EventBus,
  FunctionAction,
} from '@ia-flow/agent-engine'
import type { RawThread } from '@ia-flow/github-tools'
import { WHEN_TEXT_EXPENDABLE } from './payload.js'
import { reviewThreadFacts, THREAD_BODY_MAX, THREAD_LIST_MAX } from './reviewFacts.js'
import { type TaskInput, taskPayload } from './task.js'

const REVIEW = 501

/** Un hilo como lo devuelve `REVIEW_THREADS`: el autor con su `__typename` en `type`. */
function thread(
  id: string,
  over: {
    resolved?: boolean
    author?: string
    type?: 'User' | 'Bot'
    review?: number
    at?: string
    body?: string
  } = {},
): RawThread {
  return {
    id,
    isResolved: over.resolved ?? false,
    path: 'src/a.ts',
    line: 3,
    comments: {
      nodes: [
        {
          body: over.body ?? `pedido ${id}`,
          createdAt: over.at ?? '2026-12-01T10:00:00Z',
          author: { login: over.author ?? 'dev', type: over.type ?? 'User' },
          pullRequestReview: { databaseId: over.review ?? 400 },
        },
        { body: 'respuesta', createdAt: '2026-12-02T10:00:00Z', author: { login: 'otro' } },
      ],
    },
  }
}

describe('reviewThreadFacts', () => {
  it('cuenta los hilos del review y los del PR, y un hilo de una App no es de una persona', () => {
    const facts = reviewThreadFacts(REVIEW, [
      thread('a', { review: REVIEW }),
      thread('b', { review: REVIEW, author: 'ci-app', type: 'Bot' }),
      thread('c', { review: REVIEW, resolved: true }),
      thread('d'),
      // Un agente con cuenta de usuario cuenta como persona.
      thread('e', { author: 'agent-user', type: 'User' }),
    ])
    expect(facts.review.threads).toEqual({ total: 3, unresolved: 2, unresolvedHuman: 1 })
    expect(facts.threads).toMatchObject({ unresolved: 4, unresolvedHuman: 3, truncated: false })
  })

  it('una cuenta borrada (sin autor, o ghost) no cuenta como persona', () => {
    const deleted: RawThread = {
      id: 'sin-autor',
      isResolved: false,
      comments: { nodes: [{ body: 'x', createdAt: '2026-12-01T00:00:00Z', author: null }] },
    }
    const facts = reviewThreadFacts(REVIEW, [deleted, thread('g', { author: 'ghost' })])
    expect(facts.threads).toMatchObject({ unresolved: 2, unresolvedHuman: 0 })
    expect(facts.threads.list.map((t) => t.authorIsBot)).toEqual([false, false])
  })

  it('la lista: sólo los sin resolver, primero los del review y después por fecha', () => {
    const facts = reviewThreadFacts(REVIEW, [
      thread('viejo', { at: '2026-11-01T00:00:00Z' }),
      thread('nuevo-del-review', { review: REVIEW, at: '2026-12-03T00:00:00Z' }),
      thread('resuelto', { resolved: true }),
      thread('del-review', { review: REVIEW, at: '2026-12-01T00:00:00Z' }),
    ])
    expect(facts.threads.list.map((t) => t.id)).toEqual(['del-review', 'nuevo-del-review', 'viejo'])
    expect(facts.threads.list[0]).toEqual({
      id: 'del-review',
      path: 'src/a.ts',
      line: 3,
      author: 'dev',
      authorIsBot: false,
      ofReview: true,
      body: 'pedido del-review',
    })
  })

  it('acota la lista y el texto de cada hilo', () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      thread(`t${String(i).padStart(2, '0')}`, { body: 'x'.repeat(3_000) }),
    )
    const { list } = reviewThreadFacts(REVIEW, many).threads
    expect(list).toHaveLength(THREAD_LIST_MAX)
    expect(list[0]?.body.startsWith('x'.repeat(THREAD_BODY_MAX))).toBe(true)
    expect(list[0]?.body.endsWith('…(recortado)')).toBe(true)
  })

  it('truncated: el PR tiene más hilos de los que se leyeron', () => {
    expect(reviewThreadFacts(REVIEW, [thread('a')], 31).threads.truncated).toBe(true)
    expect(reviewThreadFacts(REVIEW, [thread('a')], 1).threads.truncated).toBe(false)
    expect(reviewThreadFacts(REVIEW, [thread('a')]).threads.truncated).toBe(false)
  })
})

const reviewInput = (threads: RawThread[], over: Partial<TaskInput> = {}): TaskInput => ({
  emit: 'pull_request_review',
  owner: 'acme',
  repo: 'api',
  number: 5,
  pr: 9,
  card: { itemId: 'PVTI_5', type: 'technical', status: 'Review' },
  issue: { title: 'T', body: 'p'.repeat(20_000), html_url: 'https://x/5', labels: [] },
  projectId: 'p',
  branch: 'feat/t',
  repos: '',
  threads,
  threadsTotal: threads.length,
  extra: {
    action: 'submitted',
    state: 'commented',
    reviewer: 'dev',
    body: 'mirá los hilos',
    review: {
      id: REVIEW,
      state: 'commented',
      body: 'mirá los hilos',
      author: 'dev',
      authorIsBot: false,
      url: 'https://x/9#pullrequestreview-501',
    },
  },
  ...over,
})

describe('taskPayload — pull_request_review', () => {
  it('suma los hechos de los hilos a `review` y `threads`, y un `when` los lee sin un modelo', () => {
    const { payload } = taskPayload(reviewInput([thread('a', { review: REVIEW })]))
    expect(payload).toMatchObject({
      review: { id: REVIEW, body: 'mirá los hilos', threads: { unresolvedHuman: 1 } },
      threads: { unresolved: 1, truncated: false },
    })
    const asksForWork = Condition.fromRows([
      { field: 'review.authorIsBot', op: 'eq', value: false },
      { field: 'review.threads.unresolvedHuman', op: 'gt', value: 0 },
    ])
    expect(Condition.evaluateAll(asksForWork, payload)).toBe(true)
    const onlyBots = taskPayload(reviewInput([thread('b', { review: REVIEW, type: 'Bot' })]))
    expect(Condition.evaluateAll(asksForWork, onlyBots.payload)).toBe(false)
  })

  it('sin hilos leídos (el PR ya no está abierto) no inventa conteos en 0', () => {
    const { payload } = taskPayload(reviewInput([], { threads: undefined }))
    expect(payload).not.toHaveProperty('threads')
    expect(payload.review).toEqual(reviewInput([]).extra?.review)
  })

  it('otro evento no trae `threads`', () => {
    const { payload } = taskPayload(reviewInput([thread('a')], { emit: 'pull_request' }))
    expect(payload).not.toHaveProperty('threads')
  })
})

describe('el whenText de un review, con lo que el runner recorta primero', () => {
  it('el body entero del review sobrevive a un PRD y un timeline largos', async () => {
    let event = ''
    const classifier = new CapabilityTextClassifier(
      new Capabilities(
        {
          whenText: new FunctionAction({
            fn: (ctx) => {
              event = String((ctx.event.payload as { event: string }).event)
              return { matches: true, reason: 'pide cambios' }
            },
          }),
        },
        new EventBus(),
      ),
      { expendable: WHEN_TEXT_EXPENDABLE },
    )
    const body = `${'Revisá el manejo de errores del cliente. '.repeat(60)}FIN`
    const input = reviewInput([thread('a', { review: REVIEW, body: 'h'.repeat(900) })])
    const { payload } = taskPayload({
      ...input,
      issueComments: [{ body: 'c'.repeat(20_000), created_at: '2026-12-01T00:00:00Z' }],
      extra: {
        ...input.extra,
        body,
        review: { ...(input.extra?.review as object), body },
      },
    })
    await classifier.classify({ whenText: { text: '¿pide trabajo?' }, subject: payload })
    expect(event.length).toBeLessThan(13_000)
    const seen = JSON.parse(event)
    // El mismo body en la raíz y en `review.body` cuenta una vez.
    expect(seen.body).toBe(body)
    expect(seen.review.body).toBe('(igual que body)')
    expect(seen.threads.list[0].body).toBe('h'.repeat(900))
  })

  it('con 20 hilos largos, el body de 2000 y el state salen enteros, con y sin fields', async () => {
    let event = ''
    const classifier = new CapabilityTextClassifier(
      new Capabilities(
        {
          whenText: new FunctionAction({
            fn: (ctx) => {
              event = String((ctx.event.payload as { event: string }).event)
              return { matches: true, reason: '' }
            },
          }),
        },
        new EventBus(),
      ),
      { expendable: WHEN_TEXT_EXPENDABLE },
    )
    const body = `${'x'.repeat(1_997)}FIN`
    const threads = Array.from({ length: 20 }, (_, i) =>
      thread(`t${String(i).padStart(2, '0')}`, { body: `${i} `.padEnd(1_500, 'h') }),
    )
    const input = reviewInput(threads)
    const { payload } = taskPayload({
      ...input,
      issueComments: [{ body: 'c'.repeat(20_000), created_at: '2026-12-01T00:00:00Z' }],
      extra: { ...input.extra, body, review: { ...(input.extra?.review as object), body } },
    })
    for (const fields of [undefined, ['review.body', 'review.state', 'threads.list']]) {
      await classifier.classify({
        whenText: { text: '¿pide trabajo?', ...(fields ? { fields } : {}) },
        subject: payload,
      })
      expect(event.length).toBeLessThan(13_000)
      const seen = JSON.parse(event)
      expect(seen.review.state).toBe('commented')
      expect(fields ? seen.review.body : seen.body).toBe(body)
    }
  })
})
