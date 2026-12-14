/**
 * El catálogo de eventos del runner como lo necesita el loader del engine (`Catalogs.events`): cada
 * evento de una task con los campos de toda task (`TASK_FIELDS`) más los suyos, y lo que el intake
 * suma al publicar (`message`, el `replayed` de un comentario repuesto). Con él, un `field` de un
 * `when` que ningún evento de `on` trae rompe la carga de la config en vez de callar en producción.
 * Los crudos (`github.*`, `slack.*`) no se declaran: un tipo que el catálogo no conoce no se juzga.
 */
import { INHERITED_PAYLOAD_KEYS } from '@ia-flow/agent-engine'
import {
  EventCatalog,
  type EventFieldSchema,
  type EventSchema,
} from '@ia-flow/agent-engine-definitions'
import { TASK_EVENTS, TASK_FIELDS } from '@ia-flow/shared'

/** Lo que `resolve_task` agrega al payload de todo evento de task al publicarlo. */
const PUBLISHED: readonly EventFieldSchema[] = [
  // `eventMessage`: el texto que el engine muestra por el evento (`formatMessage`).
  { path: 'message', type: 'string' },
]

/** Lo propio de cada tipo que no sale de `locate` ni del aviso derivado. */
const EXTRA: Readonly<Record<string, readonly EventFieldSchema[]>> = {
  // Un comentario retenido mientras la task estaba fuera del intake, publicado al destrabarla.
  issue_comment: [{ path: 'replayed', type: 'boolean' }],
}

export function taskEventCatalog(): EventCatalog {
  const schemas: EventSchema[] = TASK_EVENTS.map((event) => ({
    type: event.type,
    fields: [
      ...TASK_FIELDS.map(({ path, type }) => ({ path, type })),
      ...event.fields.map(({ path, type }) => ({ path, type })),
      ...PUBLISHED,
      ...(EXTRA[event.type] ?? []),
    ],
  }))
  return new EventCatalog(schemas)
}

/**
 * Los campos de una task que un evento del engine hereda del evento que lo originó
 * (`INHERITED_PAYLOAD_KEYS`): los de toda task y los del PR de los eventos que lo traen. Un flujo
 * sobre `agent.<id>.<salida>` o `pipeline.<id>.exhausted` filtra por ellos como uno de la task.
 */
export function inheritedTaskFields(): EventFieldSchema[] {
  const keys: readonly string[] = INHERITED_PAYLOAD_KEYS
  const inherited = (path: string) => keys.includes(path.split('.')[0] as string)
  const fields = new Map<string, EventFieldSchema>()
  for (const { path, type } of [...TASK_FIELDS, ...TASK_EVENTS.flatMap((event) => event.fields)]) {
    if (inherited(path) && !fields.has(path)) fields.set(path, { path, type })
  }
  return [...fields.values()]
}
