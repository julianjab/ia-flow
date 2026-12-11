/**
 * La tarjeta de agente, del lado del runner: el contrato es de `@ia-flow/shared` (`flows.ts`), que
 * es lo que la web edita. `readCards` la lee de una config y `compileCards` la vuelve a escribir;
 * lo que la tarjeta no muestra (los filtros del eco, los valores de "Avanzado") viaja en ella para
 * que la vuelta signifique lo mismo.
 */
import type { PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { CardPlace, CardRun } from '@ia-flow/shared'

export type {
  AgentCard,
  CardAgent,
  CardExit,
  CardPlace,
  CardRun,
  CardTrigger,
  CardUse,
  ExitEffect,
  ManualPiece,
  ReadCards,
} from '@ia-flow/shared'

/** Una fila del `when` del engine: lo que la tarjeta guarda en `conditions` y en el eco. */
export type ConditionRow = NonNullable<PipelineDoc['when']>[number]

export type ColumnField = CardRun['filters']['column']

export const placeKey = (place: CardPlace): string =>
  'column' in place ? `column:${place.column}` : 'anywhere'
