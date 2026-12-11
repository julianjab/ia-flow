/**
 * El catálogo de acciones para el lienzo: cada acción del runner que se puede armar como paso, con
 * su input como JSON Schema (como `SchemaTool` lo da al modelo). Una que no se arma fuera de un
 * agente o de un proyecto (`post_comment` firma con el agente) no se ofrece.
 */
import type { Action } from '@ia-flow/agent-engine'
import type { CatalogAction } from '@ia-flow/shared'
import { z } from 'zod'

export function actionCatalog(
  names: readonly string[],
  instantiate: (name: string) => Action | Action[],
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
    catalog.push({ id: name, description: made.description ?? '', input: schema })
  }
  return catalog.sort((a, b) => a.id.localeCompare(b.id))
}
