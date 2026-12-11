/**
 * El catálogo de acciones para el lienzo: cada acción del runner que se puede armar como paso, con
 * su input como JSON Schema (como `SchemaTool` lo da al modelo), si escribe, dónde sirve y qué
 * necesita. Una que no se arma fuera de un agente o de un proyecto (`post_comment` firma con el
 * agente) no se ofrece.
 */
import type { Action } from '@ia-flow/agent-engine'
import type { CatalogAction } from '@ia-flow/shared'
import { z } from 'zod'
import type { ActionFamily } from './builtin/index.js'

const PULL_REQUEST = /(^|_)pr(_|$)|pull_request/

/** Dónde sirve y qué necesita, según el módulo del que sale; una de la config, en el crudo y
 *  sin requisitos conocidos. `needs` se lee tras «requiere»: «requiere un issue o PR». */
export function actionUse(
  id: string,
  action: Action,
  family: ActionFamily | undefined,
): Pick<CatalogAction, 'use' | 'needs'> {
  if (action.workspace || family === 'workspace')
    return { use: 'agent', needs: ['el worktree de una task'] }
  if (family === 'assistant') return { use: 'agent', needs: ['el asistente de la web'] }
  if (family === 'tasks') return { use: 'task', needs: ['una task (resolve_task antes)'] }
  if (family === 'slack') return { use: 'raw', needs: ['Slack'] }
  if (family === 'github')
    return {
      use: 'raw',
      needs: [PULL_REQUEST.test(id) ? 'un PR' : 'un issue o PR'],
    }
  if (family === 'intake') return { use: 'raw', needs: ['un board'] }
  return { use: 'raw', needs: [] }
}

export function actionCatalog(
  names: readonly string[],
  instantiate: (name: string) => Action | Action[],
  families: Readonly<Record<string, ActionFamily>> = {},
): CatalogAction[] {
  const catalog: CatalogAction[] = []
  for (const name of names) {
    let made: Action | Action[]
    try {
      made = instantiate(name)
    } catch {
      continue
    }
    // Un id que arma varias (las tools de un grupo) no es un paso.
    if (Array.isArray(made)) continue
    const input = made.acceptsInput()
    if (!(input instanceof z.ZodType)) continue
    const { $schema: _, ...schema } = z.toJSONSchema(input) as Record<string, unknown>
    catalog.push({
      id: name,
      description: made.description ?? '',
      input: schema,
      writes: made.sideEffects !== 'none',
      ...actionUse(name, made, families[name]),
    })
  }
  return catalog.sort((a, b) => a.id.localeCompare(b.id))
}
