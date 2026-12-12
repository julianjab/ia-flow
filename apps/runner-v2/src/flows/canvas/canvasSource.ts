/**
 * Las pipelines activas del lienzo como una fuente más del engine (`DefinitionSource`): se leen
 * del `CanvasStore` y se recargan en caliente cuando cambia su versión, igual que `.config/`. Una
 * que no se puede armar (usa una condición o una compuesta que no existe, un `{{input.x}}` sin
 * mapeo, o el runner no sabe su login) o que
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
import type { CompositeAction, SavedCondition } from '@ia-flow/shared'
import type { CanvasStore } from './CanvasStore.js'
import {
  CANVAS_SOURCE,
  canvasAgentDocs,
  canvasEdges,
  canvasPipelineDoc,
  resolvedPipeline,
} from './canvasDocs.js'
import type { ExpandContext } from './savedConditions.js'

export interface CanvasSourceOptions {
  store: CanvasStore
  conditions: () => readonly SavedCondition[]
  /** Las acciones compuestas de la org; sin ellas, ninguna. */
  composites?: () => readonly CompositeAction[]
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
      const composites = options.composites?.() ?? []
      const cycles = typeCycles(canvasEdges(enabled, composites))
      for (const pipeline of enabled) {
        const cycle = cycles.get(pipeline.id)
        if (cycle) {
          options.warn(`lienzo «${pipeline.name}»: tipo repetido en la cadena: ${cycle}`)
          continue
        }
        try {
          const path = `lienzo «${pipeline.name}»`
          const resolved = resolvedPipeline(pipeline, composites)
          const doc = canvasPipelineDoc(resolved, options.conditions(), options.context())
          const own = canvasAgentDocs(resolved, options.provider())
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
