import { describe, expect, it } from 'bun:test'
import {
  Condition,
  Engine,
  EventBus,
  FunctionAction,
  Pipeline,
  type ResolvedRoutes,
  StaticPipelineSource,
} from '@ia-flow/agent-engine'
import type { StoredEvent, StoredTraceRecord } from '@ia-flow/agent-engine-datasource-sqlite'
import { NO_PIPELINE, type ReplayEngine, replayEvents, storedRoutes } from './replay.js'

const noop = () => new FunctionAction({ id: 'noop', fn: () => undefined })
const onlyBack = [new Condition({ field: 'repo', op: 'eq', value: 'back' })]

/** Un engine armado de una lista de pipelines, como lo ve el replay. */
function engineOf(pipelines: Pipeline[], routes?: ReplayEngine['routesOf']): ReplayEngine {
  const engine = new Engine({
    bus: new EventBus(),
    pipelines: [new StaticPipelineSource(pipelines, { id: 'p' })],
  })
  return {
    explain: (event) => engine.explain(event),
    pipelines: () => pipelines,
    routesOf: routes ?? (() => ({ exits: [], onError: null, onInterrupt: null, report: null })),
  }
}

const stored = (over: Partial<StoredEvent>): StoredEvent => ({
  id: 'e1',
  type: 'issue.status_changed',
  occurredAt: '2026-01-01T00:00:00Z',
  depth: 1,
  summary: {},
  outcome: 'dispatched',
  decisions: [],
  recordedAt: '2026-01-01T00:00:01Z',
  payload: { repo: 'back' },
  ...over,
})

const current = [
  new Pipeline({ id: 'build', on: ['issue.status_changed'], when: onlyBack, do: [noop()] }),
  new Pipeline({ id: 'notify', on: ['issue.status_changed'], do: [noop()] }),
]

describe('replayEvents: decisiones', () => {
  it('el mismo engine contra lo que él mismo decidió: cero diferencias', async () => {
    const engine = engineOf(current)
    const event = stored({})
    const decisions = await engine.explain({
      id: 'e1',
      type: event.type,
      payload: event.payload,
      depth: 1,
      occurredAt: event.occurredAt,
    } as never)
    const report = await replayEvents(engine, [stored({ decisions })], () => [])
    expect(report.replayed).toBe(1)
    expect(report.decisions).toBe(2)
    expect(report.decisionDiffs).toEqual([])
  })

  it('una pipeline que cambió de veredicto, una que ya no existe y una nueva, se reportan', async () => {
    const changed = [
      // `build` ahora pide otro repo: deja de correr.
      new Pipeline({
        id: 'build',
        on: ['issue.status_changed'],
        when: [new Condition({ field: 'repo', op: 'eq', value: 'front' })],
        do: [noop()],
      }),
      new Pipeline({ id: 'review', on: ['issue.status_changed'], do: [noop()] }),
    ]
    const report = await replayEvents(
      engineOf(changed),
      [
        stored({
          taskRef: 'acme/api#5',
          decisions: [
            { pipelineId: 'build', sourceId: 'p', verdict: 'ran' },
            { pipelineId: 'notify', sourceId: 'p', verdict: 'ran' },
          ],
        }),
      ],
      () => [],
    )
    expect(report.decisionDiffs.map((d) => [d.pipeline, d.before, d.after])).toEqual([
      ['p/build', 'ran', 'mismatch'],
      ['p/notify', 'ran', undefined],
      ['p/review', undefined, 'ran'],
    ])
    expect(report.decisionDiffs[0]?.taskRef).toBe('acme/api#5')
  })

  it('un evento sin payload no se reproduce; un veredicto que cambia por un whenText sin clasificador es indeterminado', async () => {
    const withText = [
      new Pipeline({
        id: 'build',
        on: ['issue.status_changed'],
        whenText: { text: '¿es urgente?' },
        do: [noop()],
      }),
    ]
    const report = await replayEvents(
      engineOf(withText),
      [
        stored({ id: 'raw', payload: undefined }),
        stored({ decisions: [{ pipelineId: 'build', sourceId: 'p', verdict: 'ran' }] }),
      ],
      () => [],
    )
    expect(report.replayed).toBe(1)
    expect(report.indeterminate).toBe(1)
    expect(report.decisionDiffs).toEqual([])
  })
})

const span = (
  over: Partial<StoredTraceRecord> & { spanId: string; name: string },
): StoredTraceRecord => ({
  seq: 1,
  kind: 'span',
  phase: 'end',
  startTime: '2026-01-01T00:00:00Z',
  traceId: 't',
  executionId: 'x1',
  origin: 'runner',
  attributes: {},
  ...over,
})

const trace: StoredTraceRecord[] = [
  span({
    spanId: 'a',
    name: 'agent reviewer',
    attributes: { 'ia.step.id': 'reviewer', 'ia.agent.exit': 'approved' },
  }),
  span({
    spanId: 'a',
    name: 'agent reviewer',
    phase: 'start',
    attributes: { 'ia.step.id': 'reviewer' },
  }),
  span({
    spanId: 'r',
    name: 'action post_comment',
    parentSpanId: 'a',
    attributes: { 'ia.step.id': 'post_comment', 'ia.step.via': 'report:approved' },
  }),
  span({
    spanId: 't1',
    name: 'action update_issue',
    parentSpanId: 'a',
    attributes: { 'ia.step.id': 'update_issue', 'ia.step.via': 'exit:approved' },
  }),
  span({
    spanId: 't2',
    name: 'action move_card',
    parentSpanId: 'a',
    attributes: { 'ia.step.id': 'move_card', 'ia.step.via': 'exit:approved' },
  }),
  span({
    spanId: 'o',
    name: 'action other',
    parentSpanId: 'a',
    attributes: { 'ia.step.id': 'other', 'ia.step.via': 'onStart' },
  }),
]

describe('replayEvents: salidas', () => {
  it('lee de la traza qué eligió cada agente y a dónde llevó (reporte y destinos, en orden)', () => {
    expect(storedRoutes(trace)).toEqual([
      {
        agentId: 'reviewer',
        exit: 'approved',
        route: { report: 'post_comment', targets: ['update_issue', 'move_card'] },
        traceId: 't',
      },
    ])
  })

  it('con el core v3, una salida no reclamada corre en su flujo default: también la lee', () => {
    // El árbol que deja la telemetría real del runner (agente → evento → flujo → su paso →
    // destinos), en la misma ejecución.
    const v3: StoredTraceRecord[] = [
      span({
        spanId: 'a',
        name: 'agent fix',
        attributes: { 'ia.step.id': 'fix', 'ia.agent.exit': 'done' },
      }),
      span({
        spanId: 'r',
        name: 'action comment',
        parentSpanId: 'a',
        attributes: {
          'ia.step.id': 'comment',
          'ia.step.via': 'report:done',
        },
      }),
      span({ spanId: 'e', name: 'event agent.fix.done', parentSpanId: 'a' }),
      span({
        spanId: 'p',
        name: 'pipeline agent-default/fix/done',
        parentSpanId: 'e',
        attributes: {
          'ia.pipeline.id': 'agent-default/fix/done',
        },
      }),
      span({
        spanId: 'd',
        name: 'action default',
        parentSpanId: 'p',
        attributes: {
          'ia.step.id': 'default',
          'ia.step.via': 'do',
        },
      }),
      span({
        spanId: 'n',
        name: 'action notify',
        parentSpanId: 'd',
        attributes: {
          'ia.step.id': 'notify',
          'ia.step.via': 'default:done',
        },
      }),
      span({
        spanId: 'c',
        name: 'action close',
        parentSpanId: 'd',
        attributes: {
          'ia.step.id': 'close',
          'ia.step.via': 'default:done',
        },
      }),
      // El flujo de OTRA salida u otro agente que colgara del mismo evento no cuenta.
      span({
        spanId: 'p2',
        name: 'pipeline agent-default/fix/other',
        parentSpanId: 'e',
        attributes: {
          'ia.pipeline.id': 'agent-default/fix/other',
        },
      }),
      span({ spanId: 'd2', name: 'action default', parentSpanId: 'p2' }),
      span({
        spanId: 'x',
        name: 'action stray',
        parentSpanId: 'd2',
        attributes: {
          'ia.step.id': 'stray',
          'ia.step.via': 'default:done',
        },
      }),
    ]
    expect(storedRoutes(v3)).toEqual([
      {
        agentId: 'fix',
        exit: 'done',
        route: { report: 'comment', targets: ['notify', 'close'] },
        traceId: 't',
      },
    ])
  })

  it('compara con a dónde llevaría hoy esa salida en la pipeline que corrió', async () => {
    const routes = (report: string | undefined, targets: string[]): ResolvedRoutes =>
      ({
        exits: [
          {
            name: 'approved',
            targets: targets.map((id) => ({ id })),
            report: report ? { id: report } : null,
          },
        ],
      }) as unknown as ResolvedRoutes
    const review = new Pipeline({ id: 'review', on: ['issue.status_changed'], do: [noop()] })
    const event = stored({
      executionId: 'x1',
      decisions: [{ pipelineId: 'review', sourceId: 'p', verdict: 'ran' }],
    })
    const same = await replayEvents(
      engineOf([review], () => routes('post_comment', ['update_issue', 'move_card'])),
      [event],
      () => trace,
    )
    expect(same.exits).toBe(1)
    expect(same.routeDiffs).toEqual([])

    const changed = await replayEvents(
      engineOf([review], () => routes(undefined, ['move_card'])),
      [event],
      () => trace,
    )
    expect(changed.routeDiffs).toEqual([
      {
        eventId: 'e1',
        executionId: 'x1',
        pipeline: 'review',
        agentId: 'reviewer',
        exit: 'approved',
        before: { report: 'post_comment', targets: ['update_issue', 'move_card'] },
        after: { targets: ['move_card'] },
      },
    ])
  })
  it('una salida sin pipeline a la que atribuirla (traza vieja, evento sin `ran`) lo dice', async () => {
    const review = new Pipeline({ id: 'review', on: ['issue.status_changed'], do: [noop()] })
    // Un evento que retomó una pausa no tiene `ran`, y esta traza no trae la pipeline en el span.
    const report = await replayEvents(
      engineOf([review], () => ({ exits: [] }) as unknown as ResolvedRoutes),
      [stored({ executionId: 'x1', decisions: [] })],
      () => trace,
    )
    expect(report.routeDiffs.map((diff) => diff.pipeline)).toEqual([NO_PIPELINE])
    expect(NO_PIPELINE).toBe('(sin pipeline)')
  })

  it('un evento que retomó una ejecución pausada no repite las salidas de antes de la pausa', async () => {
    // La traza de la ejecución trae al implementer de `build-arrival`, con la traza del evento
    // que la empezó (t); el workflow_run que la retomó (t2) no decidió `ran` para nadie.
    const build = new Pipeline({ id: 'build-arrival', on: ['issue.status_changed'], do: [noop()] })
    const implementer: StoredTraceRecord[] = [
      span({
        spanId: 'i',
        name: 'agent implementer',
        attributes: {
          'ia.step.id': 'implementer',
          'ia.agent.exit': 'done',
          'ia.pipeline.id': 'build-arrival',
        },
      }),
      span({
        spanId: 'w',
        name: 'pause wait-ci',
        parentSpanId: 'i',
        attributes: { 'ia.step.id': 'wait-ci', 'ia.step.via': 'exit:done' },
      }),
    ]
    const routes = () =>
      ({
        exits: [{ name: 'done', targets: [{ id: 'wait-ci' }], report: null }],
      }) as unknown as ResolvedRoutes
    const started = stored({
      id: 'e-start',
      executionId: 'x1',
      traceId: 't',
      decisions: [{ pipelineId: 'build-arrival', sourceId: 'p', verdict: 'ran' }],
    })
    const resumed = stored({
      id: 'e-resume',
      type: 'workflow_run',
      outcome: 'resumed',
      executionId: 'x1',
      traceId: 't2',
      decisions: [{ pipelineId: 'ci-red', sourceId: 'p', verdict: 'mismatch' }],
    })
    const report = await replayEvents(
      engineOf([build], routes),
      [started, resumed],
      () => implementer,
    )
    expect(report.exits).toBe(1)
    expect(report.routeDiffs).toEqual([])
  })

  it('la pipeline sale del span del agente, aunque el evento no haya decidido ran para ella', async () => {
    const build = new Pipeline({ id: 'build-arrival', on: ['issue.status_changed'], do: [noop()] })
    const seen: string[] = []
    const routes: ReplayEngine['routesOf'] = (pipeline) => {
      seen.push(pipeline.id)
      return {
        exits: [
          {
            name: 'approved',
            targets: [{ id: 'update_issue' }, { id: 'move_card' }],
            report: { id: 'post_comment' },
          },
        ],
      } as unknown as ResolvedRoutes
    }
    const withPipeline = trace.map((record) =>
      record.spanId === 'a'
        ? { ...record, attributes: { ...record.attributes, 'ia.pipeline.id': 'build-arrival' } }
        : record,
    )
    const report = await replayEvents(
      engineOf([build], routes),
      [stored({ executionId: 'x1', traceId: 't', decisions: [] })],
      () => withPipeline,
    )
    expect(seen).toEqual(['build-arrival'])
    expect(report.routeDiffs).toEqual([])
  })
})
