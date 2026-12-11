/**
 * Las condiciones guardadas que una pipeline del lienzo usa por id (`uses: [not-echo]`). Se
 * expanden AL CARGAR, como los `vars` de una fuente: el engine ve un `when` común y no sabe que
 * existen. Su `when` puede leer `{{runner.*}}` (el login del runner), que se resuelve en ese
 * momento.
 */

import { render } from '@ia-flow/agent-engine'
import type { CardCondition, SavedCondition } from '@ia-flow/shared'

/** Lo que una condición guardada puede leer al expandirse. */
export interface ExpandContext {
  runner: { bot?: string }
}

/**
 * «No es eco», v1: el evento no lo causó el propio runner. La rama de «el runner escribió en ese
 * objeto hace menos de 30 s» llega con el registro de escrituras (F2); hasta entonces se ofrece
 * como propuesta, deshabilitada.
 */
export const NOT_ECHO: SavedCondition = {
  id: 'not-echo',
  name: 'No es eco',
  description: 'El evento no lo causó el propio runner (su login en GitHub o Slack).',
  when: [{ field: 'actor', op: 'neq', value: '{{runner.bot}}' }],
  proposed: [
    {
      label: 'o el runner no escribió ahí hace menos de 30 s',
      detail: 'Llega con el registro de escrituras del runner.',
    },
  ],
}

/** Las que trae la org de entrada. En F1, sólo «No es eco». */
export const SEEDED_CONDITIONS: readonly SavedCondition[] = [NOT_ECHO]

/** Lo que usa una pipeline, ya expandido y antes de su propio `when`. Un id que no existe o una
 *  plantilla que no se puede resolver rompen la carga, diciendo cuál. */
export function expandUses(
  uses: readonly string[],
  conditions: readonly SavedCondition[],
  context: ExpandContext,
): CardCondition[] {
  return uses.flatMap((id) => {
    const condition = conditions.find((candidate) => candidate.id === id)
    if (!condition) throw new Error(`usa "${id}", que no es una condición guardada`)
    if (id === NOT_ECHO.id && !context.runner.bot) {
      throw new Error(`«${condition.name}» necesita el login del runner ({{runner.bot}})`)
    }
    return render(condition.when, context as unknown as Record<string, unknown>) as CardCondition[]
  })
}
