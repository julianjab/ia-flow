import type { CanvasPipeline, CanvasPipelineInput, CanvasSettings } from '@ia-flow/shared'

/** Dónde se guardan las pipelines del lienzo (en el store del runner, decisión D1). */
export interface CanvasStore {
  list(): CanvasPipeline[]
  get(id: string): CanvasPipeline | undefined
  create(input: CanvasPipelineInput): CanvasPipeline
  /** La guardada, o `undefined` si no existe. */
  update(id: string, input: CanvasPipelineInput): CanvasPipeline | undefined
  /** `false` si no existía. */
  remove(id: string): boolean
  /** Los ajustes de la org (sus topes); sin guardar, los vacíos: sin tope. */
  settings(): CanvasSettings
  saveSettings(settings: CanvasSettings): CanvasSettings
  /** Cambia con cada escritura: la fuente del engine la mira para recargar en caliente. */
  version(): string
}
