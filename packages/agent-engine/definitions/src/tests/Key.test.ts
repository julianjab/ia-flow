import { createEvent } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { PipelineDoc } from '../schema.js'
import { MemorySource, pipelineDoc } from './memory.js'

const agents = [
  {
    path: 'mem:agents/implementer',
    doc: { id: 'implementer', provider: 'fake', prompt: 'p' } as never,
  },
]

function source(extra: Record<string, unknown>) {
  return new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents,
      pipelines: [
        pipelineDoc({
          id: 'leads',
          on: ['acme.lead_created'],
          do: [{ agent: 'implementer' }],
          ...extra,
        }),
      ],
    }),
    {} as never,
  )
}

describe('key (YAML)', () => {
  it('pasa la clave, que se resuelve contra el payload al correr', () => {
    const [pipeline] = source({ key: '{{lead_id}}' }).list()
    expect(pipeline?.key).toBe('{{lead_id}}')
    expect(pipeline?.executionKey(createEvent('acme.lead_created', { lead_id: 42 }))).toBe(
      'key:{{lead_id}}=42',
    )
  })

  it('sin `key`, la del engine', () => {
    const [pipeline] = source({}).list()
    expect(
      pipeline?.executionKey(createEvent('acme.lead_created', { lead_id: 42 })),
    ).toBeUndefined()
  })

  it('el schema rechaza una clave vacía', () => {
    const doc = { id: 'x', on: ['e'], do: [{ agent: 'implementer' }] }
    expect(PipelineDoc.safeParse({ ...doc, key: '' }).success).toBe(false)
  })
})
