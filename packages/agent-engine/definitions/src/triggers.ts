import type { EventCatalog } from './EventCatalog.js'
import type { SourceDocs } from './SourceBuilder.js'

/** Un `on` de una pipeline que nadie publica, con dónde está. */
export interface UnknownTrigger {
  /** El documento de la pipeline. */
  path: string
  pipeline: string
  on: string
}

/**
 * Los `on` de las pipelines de una fuente que ningún publicador conocido produce: no están en el
 * catálogo de eventos (los de la app —su intake—, los del engine y los `events/` de la fuente), ni
 * los publica la app por fuera de él (`publishedOutside`: un webhook crudo), ni los emite un `emit`
 * de la fuente con su tipo escrito (sin `{{...}}`). Casi siempre es un typo, o
 * un evento que publica una acción propia y conviene declarar en `events/`. Sin catálogo no se
 * puede juzgar: no devuelve nada. Un aviso, no un error: una acción puede publicar lo que sea.
 */
export function unknownTriggers(
  docs: Pick<SourceDocs, 'source' | 'agents' | 'pipelines'>,
  catalog: EventCatalog | undefined,
  /** Lo que la app publica sin declararlo en el catálogo (`Catalogs.publishedOutside`). */
  publishedOutside: (type: string) => boolean = () => false,
): UnknownTrigger[] {
  if (!catalog) return []
  const emitted = new Set<string>()
  for (const { doc } of [docs.source, ...docs.agents, ...docs.pipelines]) emitsIn(doc, emitted)
  return docs.pipelines.flatMap(({ path, doc }) =>
    doc.on
      .filter(
        (type) =>
          type !== '*' && !catalog.has(type) && !emitted.has(type) && !publishedOutside(type),
      )
      .map((on) => ({ path, pipeline: doc.id, on })),
  )
}

/** Los tipos que emite un `emit` con el tipo escrito, en cualquier nivel del documento. */
function emitsIn(node: unknown, found: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) emitsIn(item, found)
    return
  }
  if (node === null || typeof node !== 'object') return
  const record = node as Record<string, unknown>
  if (typeof record.emit === 'string' && !record.emit.includes('{{')) found.add(record.emit)
  for (const value of Object.values(record)) emitsIn(value, found)
}

/** El aviso, uno por carga: qué `on` y dónde. */
export function unknownTriggersWarning(triggers: readonly UnknownTrigger[]): string {
  const places = triggers.map(({ path, on }) => `${path}: on "${on}"`).join('; ')
  return `${triggers.length} on que nadie publica (no está en el catálogo de eventos ni lo emite un emit de la fuente) — ¿un typo? Si lo publica una acción propia, declaralo en events/: ${places}`
}
