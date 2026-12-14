/**
 * Las acciones que puede nombrar la fuente de un ámbito (T180 B5, `GET …/catalog/actions`): las
 * del runner (globales) y las de la plantilla con la que se sembró, cada una armada para esa fuente
 * (sin `options`; con un agente genérico si sólo va en uno) para leer su descripción y su `input` como JSON Schema (`z.toJSONSchema`). Una
 * que no se arma sin `options`, o cuyo schema no se convierte, va con `input: null`.
 */
import type { Action } from '@ia-flow/agent-engine'
import type { ActionProvider, Catalogs } from '@ia-flow/agent-engine-definitions'
import type { ActionInfo } from '@ia-flow/shared'
import { z } from 'zod'

function jsonSchemaOf(action: Action): Record<string, unknown> | null {
  try {
    return z.toJSONSchema(action.input as z.ZodType, {
      io: 'input',
      unrepresentable: 'any',
    }) as Record<string, unknown>
  } catch {
    return null
  }
}

function infoOf(name: string, made: Action | Action[]): ActionInfo {
  if (!Array.isArray(made)) {
    return { id: name, description: made.description, input: jsonSchemaOf(made) }
  }
  if (made.length === 1) {
    const [only] = made as [Action]
    return { id: name, description: only.description, input: jsonSchemaOf(only) }
  }
  return {
    id: name,
    description: `Arma ${made.length} tools para un agente: ${made.map((a) => a.id).join(', ')}`,
    input: null,
    tools: made.map((action) => action.id),
  }
}

/** Una que sólo va en un agente (firma con su nombre) se arma con uno genérico: su descripción
 *  y su input no dependen de cuál. */
function armed(provider: ActionProvider, sourceId: string): Action | Action[] {
  try {
    return provider({ sourceId, options: {} })
  } catch {
    return provider({ sourceId, agentId: 'agente', options: {} })
  }
}

/** Las acciones `names` del catálogo, armadas para `sourceId`, ordenadas por id. Los nombres que
 *  no son acciones (un mapper) se ignoran. */
export function actionInfos(
  actions: Catalogs['actions'],
  names: Iterable<string>,
  sourceId: string,
): ActionInfo[] {
  const infos: ActionInfo[] = []
  for (const name of [...new Set(names)].sort()) {
    const entry = actions?.[name]
    if (!entry) continue
    try {
      const made = typeof entry === 'function' ? armed(entry, sourceId) : entry
      infos.push(infoOf(name, made))
    } catch (error) {
      infos.push({
        id: name,
        description: `no se arma sin options: ${(error as Error).message}`,
        input: null,
      })
    }
  }
  return infos
}
