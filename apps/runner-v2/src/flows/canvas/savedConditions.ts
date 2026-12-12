/**
 * Las condiciones guardadas que una pipeline del lienzo usa por id (`uses: [not-echo]`). Se
 * expanden AL CARGAR, como los `vars` de una fuente: el engine ve un `when` común y no sabe que
 * existen. Su `when` puede leer `{{runner.*}}` (el login del runner), que se resuelve en ese
 * momento.
 */

import { render } from '@ia-flow/agent-engine'
import type { CardCondition, SavedCondition } from '@ia-flow/shared'
import { RUNNER_WRITE_AGE } from '../../intake/actor.js'

/** Lo que una condición guardada puede leer al expandirse. */
export interface ExpandContext {
  runner: { bot?: string }
}

/**
 * «No es eco» (decisión 13): `actor ≠ {{runner.bot}} O edad_escritura_runner > 30 s`. La edad
 * sale del registro de escrituras del runner (`RunnerWrites`). Si el runner no registró ninguna
 * escritura en el objeto, la edad no viene y manda el actor: un evento del bot sin escritura
 * registrada (un `gh` en bash) sigue siendo eco. Va en un grupo `any`, así el `when` de la
 * pipeline que sigue se encadena con el grupo entero.
 */
export const NOT_ECHO: SavedCondition = {
  id: 'not-echo',
  name: 'No es eco',
  description:
    'El evento no lo causó el propio runner: lo hizo otro, o hace más de 30 s que el runner escribió en ese objeto.',
  when: [
    {
      any: [
        { field: 'actor', op: 'neq', value: '{{runner.bot}}' },
        { field: RUNNER_WRITE_AGE, op: 'gt', value: 30 },
      ],
    },
  ],
  proposed: [],
  caveats: [
    'Lo que un agente escribe con gh en bash no queda en el registro: un evento del runner sobre un objeto donde sólo escribió así cuenta como eco aunque hayan pasado más de 30 s.',
  ],
}

/** Las que trae la org de entrada: por ahora, sólo «No es eco». */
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
