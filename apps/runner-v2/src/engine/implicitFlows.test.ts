import { describe, expect, it } from 'bun:test'
import {
  DefinitionPipelineSource,
  type DefinitionSource,
  type SourceDocs,
} from '@ia-flow/agent-engine-definitions'
import { withImplicitFlows } from './implicitFlows.js'

/** Una fuente con un agente cuya salida `done` tiene default (corre como flujo) y `ask` no lleva
 *  a nada (no hay flujo que armar). */
const memory: DefinitionSource = {
  version: () => '1',
  read: (): SourceDocs => ({
    id: 'proj',
    source: { path: 'mem:proj', doc: {} },
    agents: [
      {
        path: 'mem:proj/agents/fix',
        doc: {
          id: 'fix',
          provider: 'fake',
          prompt: 'p',
          exits: { done: { default: { emit: 'fixed' } }, ask: { default: 'end' } },
        } as never,
      },
    ],
    pipelines: [
      {
        path: 'mem:proj/pipelines/build',
        doc: { id: 'build', on: ['build'], do: [{ agent: 'fix' }] } as never,
      },
    ],
  }),
}

describe('withImplicitFlows', () => {
  it('lists the declared pipelines first, then the flows the engine adds — each marked', () => {
    const listed = withImplicitFlows(new DefinitionPipelineSource(memory))
    expect(listed[0]).toMatchObject({ implicit: false, pipeline: { id: 'build' } })
    const flows = listed.filter((entry) => entry.implicit).map((entry) => entry.pipeline.id)
    expect(flows).toContain('agent-default/fix/done')
    expect(flows).not.toContain('agent-default/fix/ask')
    expect(listed.filter((entry) => !entry.implicit)).toHaveLength(1)
  })
})
