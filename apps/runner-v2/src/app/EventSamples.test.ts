import { describe, expect, it } from 'bun:test'
import { redactSample, sampleRepoOf, visibleTo } from './EventSamples.js'

/** Lo que trae toda task, como lo arma `assemblePayload` (con el espejo en `event.payload`). */
function taskPayload(own: Record<string, unknown>): Record<string, any> {
  const payload = {
    owner: 'acme',
    repo: 'demo',
    number: 7,
    item: { status: 'Build', labels: ['bug'], repos: ['demo'] },
    project: { repos: 'demo: el repo' },
    task: {
      id: 'acme/demo#7',
      title: 'Arreglar el login',
      description: 'El body del issue, con datos privados',
      issueUrl: 'https://github.com/acme/demo/issues/7',
      branch: 'feat/login',
      repo_prompts: 'Notas internas del repo',
      comments: 'someone: un comentario privado',
      news: 'someone: lo nuevo desde la última corrida',
      blockers: '#3 Un prerrequisito de otro repo (https://github.com/acme/otro/issues/3)',
      ci: 'success',
      pr: { number: 9, url: 'https://github.com/acme/demo/pull/9' },
    },
    ...own,
  }
  return { ...payload, event: { payload: { ...payload } } }
}

/** Lo que queda: la card, el PR, el CI y los datos del evento. */
const KEPT_TASK = {
  id: 'acme/demo#7',
  title: 'Arreglar el login',
  issueUrl: 'https://github.com/acme/demo/issues/7',
  branch: 'feat/login',
  ci: 'success',
  pr: { number: 9, url: 'https://github.com/acme/demo/pull/9' },
}

describe('redactSample', () => {
  it('an issue_comment loses the issue body, the conversation, the notes and the comment text', () => {
    const original = taskPayload({
      eventType: 'issue_comment',
      action: 'created',
      body: 'El texto del comentario',
      author: 'someone',
      commentId: 11,
    })
    const redacted = redactSample(original)
    for (const view of [redacted, (redacted.event as { payload: Record<string, unknown> }).payload])
      expect(view).toEqual({
        eventType: 'issue_comment',
        action: 'created',
        author: 'someone',
        commentId: 11,
        owner: 'acme',
        repo: 'demo',
        number: 7,
        item: { status: 'Build', labels: ['bug'], repos: ['demo'] },
        project: { repos: 'demo: el repo' },
        task: KEPT_TASK,
        ...(view === redacted ? { event: expect.anything() } : {}),
      })
    // Puro: el original no se toca.
    expect(original.body).toBe('El texto del comentario')
    expect(original.task.description).toContain('privados')
  })

  it('an issue.status_changed keeps everything but the content; a child PRD goes too', () => {
    const redacted = redactSample(
      taskPayload({
        eventType: 'issue.status_changed',
        from: 'Refine',
        to: 'Build',
        child: 'acme/otro#4',
        childTitle: 'El título del hijo',
        childPrd: 'El PRD del hijo',
      }),
    )
    expect(redacted).toMatchObject({ from: 'Refine', to: 'Build', child: 'acme/otro#4' })
    expect(redacted.task).toEqual(KEPT_TASK)
    for (const gone of ['childTitle', 'childPrd', 'body']) expect(redacted).not.toHaveProperty(gone)
    const mirror = (redacted.event as { payload: Record<string, unknown> }).payload
    expect(mirror.task).toEqual(KEPT_TASK)
    expect(mirror).not.toHaveProperty('childPrd')
  })

  it('a pull_request_review loses the review text and the thread texts, keeps the counts', () => {
    const redacted = redactSample(
      taskPayload({
        eventType: 'pull_request_review',
        body: 'El texto del review',
        review: { id: 501, state: 'commented', body: 'El texto del review', threads: { total: 2 } },
        threads: { unresolved: 2, list: [{ id: 'T1', body: 'Un hilo' }] },
      }),
    )
    expect(redacted).toMatchObject({
      review: { id: 501, state: 'commented', threads: { total: 2 } },
      threads: { unresolved: 2 },
    })
    expect(redacted.review).not.toHaveProperty('body')
    expect(redacted.threads).not.toHaveProperty('list')
    const mirror = (redacted.event as { payload: Record<string, unknown> }).payload
    expect(mirror.review).not.toHaveProperty('body')
    expect(mirror.threads).not.toHaveProperty('list')
  })

  it('is idempotent and tolerates payloads without task or mirror', () => {
    const once = redactSample(taskPayload({ body: 'x' }))
    expect(redactSample(once)).toEqual(once)
    expect(redactSample({ n: 1, task: 'no es un objeto' })).toEqual({
      n: 1,
      task: 'no es un objeto',
    })
  })
})

describe('visibleTo', () => {
  it('the operator sees all; a person only the repos she sees; without a repo, nobody', () => {
    const repos = new Set(['acme/demo'])
    expect(sampleRepoOf({ owner: 'Acme', repo: 'Demo' })).toBe('acme/demo')
    expect(visibleTo({ owner: 'Acme', repo: 'Demo' }, repos)).toBe(true)
    expect(visibleTo({ owner: 'acme', repo: 'secreto' }, repos)).toBe(false)
    expect(visibleTo({ number: 7 }, repos)).toBe(false)
    expect(visibleTo({ number: 7 }, undefined)).toBe(true)
  })
})
