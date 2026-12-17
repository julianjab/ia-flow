import { describe, expect, it } from 'bun:test'
import {
  createEvent,
  Engine,
  EventBus,
  FunctionAction,
  Pipeline,
  StaticPipelineSource,
} from '@ia-flow/agent-engine'
import {
  type DefinitionSource,
  SourceBuilder,
  type SourceDocs,
} from '@ia-flow/agent-engine-definitions'
import { forgedEmits, withoutForgedEmits } from './scopeEmits.js'

/** Una fuente con estos documentos (lo demás, vacío). */
function docsWith(parts: Partial<Record<'agents' | 'pipelines', unknown[]>>): SourceDocs {
  const located = (docs: unknown[] = []) => docs.map((doc) => ({ path: 'mem', doc }))
  return {
    id: 'app-42-repo-1',
    source: { path: 'mem', doc: {} },
    agents: located(parts.agents),
    pipelines: located(parts.pipelines),
  } as unknown as SourceDocs
}

describe('forgedEmits (T226)', () => {
  it('flags scope, a whole-template payload and the inherited keys, at any depth', () => {
    const docs = docsWith({
      pipelines: [
        {
          id: 'flow',
          on: ['x'],
          do: [
            { emit: 'a', scope: { projectId: 'otro' }, payload: { owner: 'o', note: '{{x}}' } },
            { parallel: [{ emit: 'b', payload: '{{steps.agent.output}}' }], id: 'group' },
          ],
        },
      ],
      agents: [
        {
          id: 'refiner',
          exits: { done: { default: [{ emit: 'c', payload: { task: {}, pr: 1 } }] } },
        },
      ],
    })
    expect(forgedEmits(docs).map((problem) => `${problem.ref.id}:${problem.path}`)).toEqual([
      'refiner:exits.done.default[0].payload.task',
      'refiner:exits.done.default[0].payload.pr',
      'flow:do[0].scope',
      'flow:do[0].payload.owner',
      'flow:do[1].parallel[0].payload',
    ])
  })

  it('an emit with its own fields, templated or not, passes', () => {
    const docs = docsWith({
      pipelines: [
        {
          id: 'flow',
          on: ['x'],
          do: [
            { emit: 'a' },
            {
              emit: 'b',
              payload: { child: '{{item}}', reason: 'listo' },
              forEach: '{{steps.list}}',
            },
          ],
        },
      ],
    })
    expect(forgedEmits(docs)).toEqual([])
  })
})

describe('withoutForgedEmits (T226)', () => {
  const source = (docs: SourceDocs): DefinitionSource => ({ version: () => '1', read: () => docs })

  it('a source with a forged emit does not load: the engine keeps the last good one', () => {
    const forged = docsWith({
      pipelines: [{ id: 'flow', on: ['x'], do: [{ emit: 'a', scope: {} }] }],
    })
    expect(() => withoutForgedEmits(source(forged)).read()).toThrow('flows/flow: do[0].scope')
  })

  it('a clean source reads as it is', () => {
    const clean = docsWith({ pipelines: [{ id: 'flow', on: ['x'], do: [{ emit: 'a' }] }] })
    expect(withoutForgedEmits(source(clean)).read()).toBe(clean)
  })
})

describe('forgedEmits: los tipos del ingreso', () => {
  it('un emit de un ámbito no publica lo que sólo publica el ingreso, ni un tipo en plantilla', () => {
    const docs = docsWith({
      pipelines: [
        {
          id: 'flow',
          on: ['x'],
          do: [
            { emit: 'github.pull_request', payload: { action: 'opened' } },
            { emit: 'slack.message' },
            { emit: '{{kind}}' },
            { emit: 'build.requested' },
          ],
        },
      ],
    })
    expect(forgedEmits(docs).map((problem) => problem.path)).toEqual([
      'do[0].emit',
      'do[1].emit',
      'do[2].emit',
    ])
  })

  it('con la fuente vetada, un intake global nunca ve un evento del ingreso salido de un ámbito', async () => {
    const forged = docsWith({
      pipelines: [
        {
          id: 'flow',
          on: ['issue.labeled'],
          do: [{ emit: 'github.pull_request', payload: { installation: { id: 999 } } }],
        },
      ],
    })
    const datasource = withoutForgedEmits({ version: () => '1', read: () => forged })
    expect(() => datasource.read()).toThrow('flows/flow: do[0].emit')

    // Sin el veto, el evento llegaría al intake global con la instalación del payload.
    const seen: unknown[] = []
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: [
        new SourceBuilder({}).build(forged),
        new StaticPipelineSource([
          new Pipeline({
            id: 'intake',
            on: ['github.pull_request'],
            do: [new FunctionAction({ id: 'record', fn: (ctx) => seen.push(ctx.event.payload) })],
          }),
        ]),
      ],
    })
    engine.start()
    await engine.dispatch(createEvent('issue.labeled', {}, { scope: { projectId: 'p' } }))
    expect(seen).toMatchObject([{ installation: { id: 999 } }])
  })
})
