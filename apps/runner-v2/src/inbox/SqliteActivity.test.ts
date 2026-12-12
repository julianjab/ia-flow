import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import { createEvent, deriveEvent } from '@ia-flow/agent-engine'
import {
  SqliteActivityReader,
  SqliteDispatchJournal,
  SqliteExecutionRepository,
  SqliteTraceJournal,
} from '@ia-flow/agent-engine-datasource-sqlite'
import type { TraceRecord } from '@ia-flow/telemetry'
import { summarizeEvent } from './eventSummary.js'
import { pricingTable } from './pricing.js'
import { SqliteActivity } from './SqliteActivity.js'

const KEY = JSON.stringify([
  ['issue', 'o/r#1'],
  ['projectId', 'p'],
])

const span = (patch: Partial<TraceRecord>): TraceRecord => ({
  kind: 'span',
  phase: 'end',
  name: 'span',
  startTime: '2026-09-29T11:00:00.000Z',
  endTime: '2026-09-29T11:00:01.000Z',
  traceId: 't1',
  spanId: `s${Math.random()}`,
  executionId: 'e1',
  origin: 'runner',
  status: 'ok',
  attributes: { 'ia.execution.id': 'e1' },
  ...patch,
})

function setup() {
  const database = new Database(':memory:')
  const repository = new SqliteExecutionRepository({ database })
  const events = new SqliteDispatchJournal({
    database,
    summarize: (event) => summarizeEvent(event, 140),
  })
  const traces = new SqliteTraceJournal({ database })
  const reader = new SqliteActivityReader(database)
  return {
    repository,
    events,
    traces,
    reader,
    activity: new SqliteActivity(reader),
  }
}

describe('SqliteActivity', () => {
  it('an execution comes back with its agent, how it failed and the tokens it spent', () => {
    const { repository, traces, activity } = setup()
    repository.save({
      id: 'e1',
      key: KEY,
      pipelineId: 'refine',
      status: 'done',
      startedAt: '2026-09-29T11:00:00.000Z',
      waitedMs: 0,
      closedAt: '2026-09-29T11:05:00.000Z',
    })
    traces.write(
      span({
        name: 'chat claude-opus',
        attributes: {
          'ia.execution.id': 'e1',
          'gen_ai.usage.input_tokens': 1_000,
          'gen_ai.usage.output_tokens': 200,
        },
      }),
    )
    traces.write(
      span({
        name: 'agent refiner',
        status: 'error',
        statusMessage: 'Agent(refiner): el agente declaró que falló: ¿Aplica a downgrades?',
        attributes: {
          'ia.execution.id': 'e1',
          'ia.agent.id': 'refiner',
          'ia.step.kind': 'agent',
          'ia.agent.exit': 'error',
        },
      }),
    )

    const [execution] = activity.executions({ taskRef: 'o/r#1' })
    expect(execution).toMatchObject({
      id: 'e1',
      key: KEY,
      task_ref: 'o/r#1',
      project_id: 'p',
      pipeline_id: 'refine',
      status: 'done',
      agent_id: 'refiner',
      usage: { input_tokens: 1_000, output_tokens: 200, cache_read_tokens: 0 },
      failure: { by: 'agent', message: '¿Aplica a downgrades?' },
    })
    expect(activity.trace('e1', 10).map((entry) => entry.name)).toEqual([
      'chat claude-opus',
      'agent refiner',
    ])
  })

  it('estimates the cost of an execution from its model, with the prices of runner.yaml', () => {
    const { repository, traces, reader } = setup()
    const activity = new SqliteActivity(
      reader,
      Date.now,
      pricingTable({ 'claude-opus-5-5': { input: 10, output: 100 } }),
    )
    repository.save({
      id: 'e1',
      key: KEY,
      pipelineId: 'refine',
      status: 'done',
      startedAt: '2026-09-29T11:00:00.000Z',
      waitedMs: 0,
      closedAt: '2026-09-29T11:05:00.000Z',
    })
    const chat = (scope: string, tokens: number) =>
      span({
        name: 'chat claude-opus-5-5',
        scope,
        attributes: {
          'ia.execution.id': 'e1',
          'gen_ai.request.model': 'claude-opus-5-5',
          'gen_ai.usage.input_tokens': tokens,
          'gen_ai.usage.output_tokens': tokens / 10,
        },
      })
    traces.write(chat('@ia-flow/provider-anthropic-api', 100_000))
    // El CLI corre con la suscripción: sus tokens no suman plata.
    traces.write(chat('@ia-flow/provider-anthropic-cli', 500_000))

    const [execution] = activity.executions({ taskRef: 'o/r#1' })
    expect(execution?.cost).toEqual({ usd: 2, subscription: true })
  })

  it('a settled execution summary is built once; a recently closed one is rebuilt (late host telemetry)', () => {
    let now = Date.parse('2026-09-29T11:06:00.000Z')
    const fresh = setup()
    const activity = new SqliteActivity(fresh.reader, () => now)
    fresh.repository.save({
      id: 'e1',
      key: KEY,
      pipelineId: 'build',
      status: 'done',
      startedAt: '2026-09-29T11:00:00.000Z',
      waitedMs: 0,
      closedAt: '2026-09-29T11:05:00.000Z',
    })
    const tokens = (n: number) =>
      span({
        name: 'chat',
        attributes: { 'ia.execution.id': 'e1', 'gen_ai.usage.output_tokens': n },
      })
    fresh.traces.write(tokens(100))
    const output = () => activity.executions({ taskRef: 'o/r#1' })[0]?.usage?.output_tokens

    // Cerrada hace un minuto: la telemetría del host todavía puede llegar.
    expect(output()).toBe(100)
    fresh.traces.write(tokens(50))
    expect(output()).toBe(150)

    // Cerrada hace más de cinco minutos: ya no cambia, y no se vuelve a recorrer su traza.
    now = Date.parse('2026-09-29T11:20:00.000Z')
    expect(output()).toBe(150)
    fresh.traces.write(tokens(999))
    expect(output()).toBe(150)
  })

  it('in batch: the last closed execution and the last event of each task, in one read', () => {
    const { repository, events, activity } = setup()
    const key = (ref: string) =>
      JSON.stringify([
        ['issue', ref],
        ['projectId', 'p'],
      ])
    const save = (
      id: string,
      ref: string,
      status: 'done' | 'failed' | 'running',
      startedAt: string,
    ) =>
      repository.save({
        id,
        key: key(ref),
        pipelineId: 'build',
        status,
        startedAt,
        waitedMs: 0,
        ...(status === 'running' ? {} : { closedAt: startedAt }),
      })
    save('a1', 'o/r#1', 'done', '2026-09-29T10:00:00.000Z')
    save('a2', 'o/r#1', 'failed', '2026-09-29T11:00:00.000Z')
    save('a3', 'o/r#1', 'running', '2026-09-29T12:00:00.000Z')
    save('b1', 'o/r#2', 'done', '2026-09-29T09:00:00.000Z')
    save('c1', 'o/r#3', 'done', '2026-09-29T09:00:00.000Z')
    const event = (ref: string, at: string) =>
      events.record({
        event: {
          ...createEvent('github.issue_comment', {}, { scope: { issue: ref } }),
          occurredAt: at,
        },
        decisions: [],
        outcome: 'dispatched',
      })
    event('o/r#1', '2026-09-29T10:00:00.000Z')
    event('o/r#1', '2026-09-29T13:00:00.000Z')
    event('o/r#2', '2026-09-29T08:00:00.000Z')

    const closed = activity.lastClosedByTask(['o/r#1', 'o/r#2', 'o/r#9'])
    expect([...closed.keys()].sort()).toEqual(['o/r#1', 'o/r#2'])
    expect(closed.get('o/r#1')).toMatchObject({ id: 'a2', status: 'failed' })
    // Lo mismo que la consulta de a una.
    expect(closed.get('o/r#1')?.id).toBe(
      activity.executions({
        taskRef: 'o/r#1',
        statuses: ['done', 'failed', 'superseded'],
        limit: 1,
      })[0]?.id,
    )
    const lastEvents = activity.lastEventAtByTask(['o/r#1', 'o/r#2', 'o/r#9'])
    expect(lastEvents.get('o/r#1')).toBe(activity.lastEventAt('o/r#1'))
    expect(lastEvents.get('o/r#2')).toBe(activity.lastEventAt('o/r#2'))
    expect(lastEvents.has('o/r#9')).toBe(false)
    expect(activity.lastEventAtByTask([]).size).toBe(0)
  })

  it('a failed run without an agent failure is a runtime failure with its close reason', () => {
    const { repository, activity } = setup()
    repository.save({
      id: 'e2',
      key: KEY,
      pipelineId: 'build',
      status: 'failed',
      startedAt: '2026-09-29T11:00:00.000Z',
      waitedMs: 0,
      closeReason: 'task budget exceeded',
    })
    expect(activity.executions({ taskRef: 'o/r#1' })[0]?.failure).toEqual({
      by: 'runtime',
      message: 'task budget exceeded',
    })
  })

  it('finds the event that opened an execution, past the ones that only woke its pause', () => {
    const { events, activity } = setup()
    const at = (minute: number) => `2026-10-23T15:${String(minute).padStart(2, '0')}:00.000Z`
    const scope = { scope: { issue: 'o/r#1', projectId: 'p' }, depth: 1 }
    const ran = (pipelineId: string) => [{ pipelineId, sourceId: 'p', verdict: 'ran' as const }]
    // Antes: otra etapa, con su propia pipeline.
    const refine = createEvent(
      'issue.status_changed',
      { to: 'Refine' },
      { ...scope, occurredAt: at(0) },
    )
    events.record({ event: refine, decisions: ran('refine'), outcome: 'dispatched' })
    // La que abrió la ejecución de `build-reentry` (arrancó a las 15:02).
    const edited = createEvent('projects_v2_item.edited', { n: 1 }, { ...scope, occurredAt: at(1) })
    events.record({ event: edited, decisions: ran('build-reentry'), outcome: 'dispatched' })
    // Después: el CI verde que despertó su pausa — el último de la task.
    const green = createEvent(
      'check_suite',
      { conclusion: 'success' },
      { ...scope, occurredAt: at(10) },
    )
    events.record({ event: green, decisions: [], outcome: 'resumed' })

    expect(activity.lastDispatchedEvent('o/r#1')?.id).toBe(green.id)
    expect(
      activity.lastDispatchedEvent('o/r#1', { pipelineId: 'build-reentry', startedAt: at(2) }),
    ).toMatchObject({ id: edited.id, type: 'projects_v2_item.edited', payload: { n: 1 } })
    // Ninguno abrió una ejecución de `review` antes de las 15:02.
    expect(
      activity.lastDispatchedEvent('o/r#1', { pipelineId: 'review', startedAt: at(2) }),
    ).toBeUndefined()
  })

  it('events keep what each pipeline decided; retry re-dispatches the last domain event', () => {
    const { events, activity } = setup()
    const raw = createEvent(
      'github.projects_v2_item',
      { action: 'edited' },
      { scope: { issue: 'o/r#1' } },
    )
    events.record({ event: raw, decisions: [], outcome: 'dispatched' })
    const derived = deriveEvent(
      raw,
      'projects_v2_item.edited',
      { fieldName: 'Working', author: 'julian' },
      {
        scope: { issue: 'o/r#1', projectId: 'p' },
      },
    )
    events.record({
      event: derived,
      decisions: [
        {
          pipelineId: 'build-reentry',
          sourceId: 'p',
          verdict: 'mismatch',
          reason: 'fieldName notIn […]',
        },
      ],
      outcome: 'skipped',
    })
    const comment = deriveEvent(
      raw,
      'issue_comment',
      { body: 'mirá esto' },
      { scope: { issue: 'o/r#1' } },
    )
    events.record({ event: comment, decisions: [], outcome: 'injected' })

    const entries = activity.eventsForTask('o/r#1', 10)
    const edited = entries.find((entry) => entry.id === derived.id)
    expect(edited).toMatchObject({
      parent_id: raw.id,
      summary: { field: 'Working', author: 'julian', issue: 'o/r#1' },
      decisions: [
        { pipeline_id: 'build-reentry', verdict: 'mismatch', reason: 'fieldName notIn […]' },
      ],
      outcome: 'skipped',
    })
    // El raw (profundidad 0) no se re-despacha y el `skipped` no cuenta: el último útil es el comentario.
    expect(activity.lastDispatchedEvent('o/r#1')).toMatchObject({
      id: comment.id,
      type: 'issue_comment',
      payload: { body: 'mirá esto' },
    })
    expect(activity.lastEventAt('o/r#1')).toBeDefined()
  })

  describe('lineage', () => {
    it('eventsForOrigin returns the chain of an origin as log entries with their origin_id', () => {
      const { events, activity } = setup()
      const root = createEvent('github.issues', {})
      const child = deriveEvent(root, 'build.requested', {})
      events.record({ event: root, decisions: [], outcome: 'dispatched' })
      events.record({ event: child, decisions: [], outcome: 'dispatched' })
      events.record({ event: createEvent('other', {}), decisions: [], outcome: 'skipped' })

      const chain = activity.eventsForOrigin(root.id)
      expect(chain.map((entry) => entry.id)).toEqual([root.id, child.id])
      expect(chain.every((entry) => entry.origin_id === root.id)).toBe(true)
      expect(chain[1]?.parent_id).toBe(root.id)
      expect(activity.eventsForOrigin('nope')).toEqual([])
    })

    it('originCost sums the estimated cost of every execution of the chain', () => {
      const { events, traces, reader } = setup()
      const activity = new SqliteActivity(
        reader,
        Date.now,
        pricingTable({ 'claude-opus-5-5': { input: 10, output: 100 } }),
      )
      const root = createEvent('github.issues', {})
      const child = deriveEvent(root, 'build.requested', {})
      events.record({ event: root, decisions: [], outcome: 'dispatched', executionId: 'e1' })
      events.record({ event: child, decisions: [], outcome: 'dispatched', executionId: 'e2' })
      const chat = (executionId: string, scope: string) =>
        span({
          name: 'chat claude-opus-5-5',
          scope,
          executionId,
          attributes: {
            'ia.execution.id': executionId,
            'gen_ai.request.model': 'claude-opus-5-5',
            'gen_ai.usage.input_tokens': 100_000,
            'gen_ai.usage.output_tokens': 10_000,
          },
        })
      traces.write(chat('e1', '@ia-flow/provider-anthropic-api'))
      traces.write(chat('e2', '@ia-flow/provider-anthropic-api'))
      // La suscripción no suma plata.
      traces.write(chat('e2', '@ia-flow/provider-anthropic-cli'))

      expect(activity.originCost(root.id)).toBe(4)
    })

    it('originCost is 0 for an origin with no executions or an unknown one', () => {
      const { events, activity } = setup()
      const root = createEvent('github.issues', {})
      events.record({ event: root, decisions: [], outcome: 'skipped' })
      expect(activity.originCost(root.id)).toBe(0)
      expect(activity.originCost('nope')).toBe(0)
    })
  })
})
