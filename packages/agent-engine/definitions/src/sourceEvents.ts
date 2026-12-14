import type { Catalogs } from './Catalogs.js'
import { EventCatalog, type EventSchema } from './EventCatalog.js'
import { engineEventSchemas } from './engineEvents.js'
import type { Located, SourceDocs } from './SourceBuilder.js'
import type { EventDoc } from './schema.js'

/**
 * El catálogo de eventos de una fuente: el de la app (`Catalogs.events`), con los que el engine
 * publica por sus agentes y pipelines (`engineEventSchemas`) y los que la fuente declara encima
 * (`events/`). Es el que valida los `when` al armarla (`SourceBuilder`) y el que se muestra (la App
 * lo proyecta tal cual): uno solo. `extends` suma los campos de un evento ya conocido (de la app,
 * del engine o declarado antes en la misma fuente). `undefined` sin catálogo de la app ni eventos
 * propios: no se validan campos. Tira si un `extends` nombra un evento que no está.
 */
export function sourceEventCatalog(
  docs: Pick<SourceDocs, 'agents' | 'pipelines' | 'events'>,
  catalogs: Pick<Catalogs, 'events' | 'inheritedFields'> = {},
): EventCatalog | undefined {
  const own = docs.events ?? []
  const base = catalogs.events
  if (!base && own.length === 0) return undefined
  let catalog = (base ?? new EventCatalog()).with(
    engineEventSchemas({
      agents: docs.agents.map(({ doc }) => ({
        id: doc.id,
        exits: Object.keys(doc.exits ?? doc.routes ?? {}),
      })),
      exhaustible: docs.pipelines.filter(({ doc }) => doc.maxRuns).map(({ doc }) => doc.id),
      ...(catalogs.inheritedFields ? { inherited: catalogs.inheritedFields } : {}),
    }),
  )
  for (const located of own) catalog = catalog.with([ownSchema(located, catalog)])
  return catalog
}

/** Un evento de `events/`, con los campos del que extiende (ya en `catalog`). */
function ownSchema({ path, doc }: Located<EventDoc>, catalog: EventCatalog): EventSchema {
  const parent = doc.extends === undefined ? undefined : catalog.get(doc.extends)
  if (doc.extends !== undefined && !parent) {
    throw new Error(
      `${path}: el evento "${doc.id}" extiende "${doc.extends}", que no está en el catálogo`,
    )
  }
  const fields = Object.entries(doc.fields ?? {}).map(([field, spec]) => ({
    path: field,
    type: typeof spec === 'string' ? spec : spec.type,
  }))
  return {
    type: doc.id,
    fields: [...(parent?.fields ?? []), ...fields],
    ...(doc.open || parent?.open ? { open: true } : {}),
  }
}
