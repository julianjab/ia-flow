import { createEvent, type DomainEvent, EventBus } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { MemorySource, pipelineDoc } from './memory.js'

function source(emit: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents: [],
      pipelines: [pipelineDoc({ id: 'board', on: ['issue.labeled'], do: [emit] })],
      ...extra,
    }),
    {} as never,
  )
}

/** Corre la pipeline `board` y devuelve lo que publicó su `emit`. */
async function emitted(emit: Record<string, unknown>, extra?: Record<string, unknown>) {
  const [pipeline] = source(emit, extra).list()
  const bus = new EventBus()
  const event = createEvent(
    'issue.labeled',
    { item: { status: 'Build' }, sender: 'octocat' },
    { executionId: 'exec-0' },
  )
  const steps = await pipeline?.execute({ event, steps: {}, bus, pipelineId: 'board' })
  return Object.values(steps ?? {})[0] as DomainEvent<any>
}

const inBuild = [{ field: 'item.status', op: 'eq', value: 'Build' }]

describe('emit como pedido de trabajo (YAML): inherit, detach, guard', () => {
  it('inherit + detach: el payload del padre con el propio encima, sin ejecución', async () => {
    const event = await emitted({
      id: 'build',
      emit: 'build.requested',
      inherit: true,
      detach: true,
      payload: { reason: 'reentry' },
    })
    expect(event.payload).toEqual({
      item: { status: 'Build' },
      sender: 'octocat',
      reason: 'reentry',
    })
    expect(event.executionId).toBeUndefined()
  })

  it('guard: true es el `when` del paso, con las condiciones con nombre resueltas', async () => {
    const event = await emitted(
      { id: 'build', emit: 'build.requested', when: [{ ref: 'build-lane' }], guard: true },
      {
        conditions: [{ path: 'mem:conditions', doc: { conditions: { 'build-lane': inBuild[0] } } }],
      },
    )
    expect(event.guard).toEqual(inBuild)
  })

  it('guard con filas propias', async () => {
    const event = await emitted({ id: 'build', emit: 'build.requested', guard: inBuild })
    expect(event.guard).toEqual(inBuild)
  })

  it('guard: true sin when no carga', () => {
    expect(() => source({ emit: 'build.requested', guard: true }).list()).toThrow(/sin when/)
  })

  it('una guarda que lee steps.* no carga: se revalida sin la corrida', () => {
    expect(() =>
      source({
        emit: 'build.requested',
        guard: [{ field: 'steps.triage.output', op: 'exists' }],
      }).list(),
    ).toThrow(/guard no puede leer steps/)
  })
})

describe('emitDefaults de la pipeline (YAML)', () => {
  function board(steps: Record<string, unknown>[]) {
    return new DefinitionPipelineSource(
      new MemorySource({
        id: 's',
        agents: [],
        pipelines: [
          pipelineDoc({
            id: 'board',
            on: ['issue.labeled'],
            emitDefaults: { inherit: true, detach: true, guard: true },
            do: steps,
          }),
        ],
      }),
      {} as never,
    )
  }

  async function run(steps: Record<string, unknown>[]) {
    const [pipeline] = board(steps).list()
    const event = createEvent(
      'issue.labeled',
      { item: { status: 'Build' }, sender: 'octocat' },
      { executionId: 'exec-0' },
    )
    const out = await pipeline?.execute({
      event,
      steps: {},
      bus: new EventBus(),
      pipelineId: 'board',
    })
    return out as Record<string, DomainEvent<any>>
  }

  it('cada emit los lleva sin escribirlos: payload heredado, desacoplado y con su when de guarda', async () => {
    const { build } = await run([
      { id: 'build', emit: 'build.requested', when: inBuild, payload: { reason: 'arrival' } },
    ])
    expect(build?.payload).toEqual({
      item: { status: 'Build' },
      sender: 'octocat',
      reason: 'arrival',
    })
    expect(build?.executionId).toBeUndefined()
    expect(build?.guard).toEqual(inBuild)
  })

  it('un paso los pisa, y guard no va a un emit sin when', async () => {
    const { own, bare } = await run([
      {
        id: 'own',
        emit: 'a.requested',
        when: inBuild,
        inherit: false,
        detach: false,
        payload: { x: 1 },
      },
      { id: 'bare', emit: 'b.requested' },
    ])
    expect(own?.payload).toEqual({ item: { status: 'Build' }, x: 1 })
    expect(own?.executionId).toBe('exec-0')
    expect(bare?.guard).toBeUndefined()
    expect(bare?.payload).toMatchObject({ sender: 'octocat' })
  })
})
