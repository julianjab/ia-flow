/**
 * Las pipelines activas del lienzo como una fuente más del engine (`DefinitionSource`): se leen
 * del `CanvasStore` y se recargan en caliente cuando cambia su versión, igual que `.config/`. Una
 * que no se puede armar (usa una condición que no existe, o el runner no sabe su login) queda
 * afuera con un aviso: no apaga a las demás ni el arranque.
 */
import type { DefinitionSource, Located, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { SavedCondition } from '@ia-flow/shared'
import type { CanvasStore } from './CanvasStore.js'
import { CANVAS_SOURCE, canvasPipelineDoc } from './canvasDocs.js'
import type { ExpandContext } from './savedConditions.js'

export interface CanvasSourceOptions {
  store: CanvasStore
  conditions: () => readonly SavedCondition[]
  context: () => ExpandContext
  warn: (line: string) => void
}

export function canvasSource(options: CanvasSourceOptions): DefinitionSource {
  return {
    version: () => options.store.version(),
    read: () => {
      const pipelines: Located<PipelineDoc>[] = []
      for (const pipeline of options.store.list()) {
        if (!pipeline.enabled) continue
        try {
          pipelines.push({
            path: `lienzo «${pipeline.name}»`,
            doc: canvasPipelineDoc(pipeline, options.conditions(), options.context()),
          })
        } catch (err) {
          options.warn(`lienzo «${pipeline.name}»: ${(err as Error).message}`)
        }
      }
      return {
        id: CANVAS_SOURCE,
        source: { path: 'lienzo', doc: {} },
        agents: [],
        pipelines,
      }
    },
  }
}
