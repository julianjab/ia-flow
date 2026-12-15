import { describe, expect, it } from 'bun:test'
import type { DefinitionSource, SourceDocs } from '@ia-flow/agent-engine-definitions'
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
