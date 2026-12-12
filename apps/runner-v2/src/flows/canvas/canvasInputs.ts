/**
 * La entrada de una pipeline del lienzo (`inputs: { pais: lead.pais }`): sus pasos leen
 * `{{input.pais}}` y al cargar se vuelve `{{lead.pais}}`, la ruta del payload de SU evento. Así un
 * mismo prompt o una misma acción compuesta sirve a eventos distintos. Una plantilla entera sigue
 * entera (conserva su tipo al correr). Corre después de expandir las compuestas, así un
 * `with: { pais: '{{input.pais}}' }` llega a sus pasos.
 */
import { substituteRefs } from '@ia-flow/agent-engine'
import type { CanvasPipeline } from '@ia-flow/shared'

/** Los pasos de la pipeline (con sus salidas, `on_error` y `on_exhausted`) con cada
 *  `{{input.x}}` vuelto la ruta que mapea. Uno sin mapeo rompe la carga, diciendo cuál. */
export function mapInputs(pipeline: CanvasPipeline): CanvasPipeline {
  const paths = Object.fromEntries(
    Object.entries(pipeline.inputs).map(([name, path]) => [name, `{{${path}}}`]),
  )
  const map = <T>(doc: T): T =>
    substituteRefs(doc, 'input', paths, (name) => {
      throw new Error(`usa {{input.${name}}} y la pipeline no lo mapea`)
    })
  return {
    ...pipeline,
    steps: map(pipeline.steps),
    on_error: map(pipeline.on_error),
    ...(pipeline.max_runs ? { max_runs: map(pipeline.max_runs) } : {}),
  }
}
