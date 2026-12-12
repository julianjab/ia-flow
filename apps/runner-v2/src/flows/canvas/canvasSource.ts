/**
 * Las pipelines activas del lienzo como una fuente más del engine (`DefinitionSource`): se leen
 * del `CanvasStore` y se recargan en caliente cuando cambia su versión, igual que `.config/`. Una
 * que no se puede armar (usa una condición que no existe, o el runner no sabe su login) o que
 * cierra un ciclo de tipos con otras activas queda afuera con un aviso: no apaga a las demás ni
 * el arranque.
 */
import { typeCycles } from '@ia-flow/agent-engine'
import type {
  AgentDoc,
  DefinitionSource,
  Located,
  PipelineDoc,
} from '@ia-flow/agent-engine-definitions'
import type { SavedCondition } from '@ia-flow/shared'
import type { CanvasStore } from './CanvasStore.js'
import { CANVAS_SOURCE, canvasAgentDocs, canvasEdges, canvasPipelineDoc } from './canvasDocs.js'
import type { ExpandContext } from './savedConditions.js'

export interface CanvasSourceOptions {
  store: CanvasStore
  conditions: () => readonly SavedCondition[]
  context: () => ExpandContext
  /** Con qué corre un agente del lienzo que no elige provider. */
  provider: () => string | undefined
  warn: (line: string) => void
}

export function canvasSource(options: CanvasSourceOptions): DefinitionSource {
  return {
    version: () => options.store.version(),
    read: () => {
      const pipelines: Located<PipelineDoc>[] = []
      const agents: Located<AgentDoc>[] = []
      const enabled = options.store.list().filter((pipeline) => pipeline.enabled)
      const cycles = typeCycles(canvasEdges(enabled))
      for (const pipeline of enabled) {
        const cycle = cycles.get(pipeline.id)
        if (cycle) {
          options.warn(`lienzo «${pipeline.name}»: tipo repetido en la cadena: ${cycle}`)
          continue
        }
        try {
          const path = `lienzo «${pipeline.name}»`
          const doc = canvasPipelineDoc(pipeline, options.conditions(), options.context())
          const own = canvasAgentDocs(pipeline, options.provider())
          pipelines.push({ path, doc })
          agents.push(...own.map((agent) => ({ path, doc: agent })))
        } catch (err) {
          options.warn(`lienzo «${pipeline.name}»: ${(err as Error).message}`)
        }
      }
      return {
        id: CANVAS_SOURCE,
        source: { path: 'lienzo', doc: {} },
        agents,
        pipelines,
      }
    },
  }
}
