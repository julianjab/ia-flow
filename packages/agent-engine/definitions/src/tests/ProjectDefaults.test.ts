import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { MemorySource, pipelineDoc } from './memory.js'

const functions = { block: () => undefined, comment: () => undefined }

function source(doc: Record<string, unknown>) {
  return new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      source: { path: 'mem:source', doc: doc as never },
      agents: [],
      pipelines: [pipelineDoc({ id: 'p', on: ['e'], do: [{ function: 'block' }] })],
    }),
    { functions },
  )
}

describe('lo que define el proyecto (source.yaml / project.yaml)', () => {
  it('su onError y su onInterrupt son los defaults de la fuente', () => {
    const defaults = source({
      onError: { to: { function: 'block', id: 'block' } },
      onInterrupt: { to: { function: 'comment', id: 'notice' } },
    }).defaults
    expect(Object.keys(defaults).sort()).toEqual(['onError', 'onInterrupt'])
  })

  it('un report del proyecto no carga, y dice dónde va', () => {
    expect(() => source({ report: { function: 'comment', id: 'close' } }).list()).toThrow(
      /mem:source: report ya no va en el proyecto — el reporte de cierre es del agente \(su report\) o de la pipeline/,
    )
  })
})
