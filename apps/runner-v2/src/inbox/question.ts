/**
 * Lo que un agente entrega en una salida que deja una pregunta (`doubt`, `escalate`…), además de su
 * reporte: las respuestas que ve posibles. Un agente lo declara con `input: question` en la salida
 * (`Catalogs.schemas`); el modelo las manda en `submit_<salida>` y llegan a la bandeja tal cual
 * (`InboxItem.agent_options`). Nunca salen de leer su texto.
 */
import type { AgentOutcome } from '@ia-flow/agent-engine-datasource-sqlite'
import { AGENT_OPTION_LENGTH, AGENT_OPTIONS_MAX } from '@ia-flow/shared'
import { z } from 'zod'

/** Con el zod del engine: el de `@ia-flow/shared` es otra versión y no entra en un schema suyo. */
const Options = z.array(z.string().trim().min(1).max(AGENT_OPTION_LENGTH)).max(AGENT_OPTIONS_MAX)

export const QuestionInput = z.strictObject({
  options: Options.optional().describe(
    'Las respuestas posibles a tu pregunta, de 0 a 4, cada una completa por sí sola y de hasta 80 caracteres: la persona elige una con un botón y es lo que vas a leer como su respuesta. La que recomendás, primero. Sin opciones claras, no lo mandes.',
  ),
})

/** Los schemas que un agente nombra en el `input` de una salida. */
export const EXIT_SCHEMAS = { question: QuestionInput }

/** Las opciones que declaró el agente al cerrar; sin ellas (o con otra forma), ninguna. */
export function declaredOptions(outcome: AgentOutcome | undefined): string[] {
  const parsed = Options.safeParse(outcome?.exitInput?.options)
  return parsed.success ? parsed.data : []
}
