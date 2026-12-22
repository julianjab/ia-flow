/**
 * El catálogo de eventos del runner como lo necesita el loader del engine (`Catalogs.events`): cada
 * evento de una task con los campos de toda task (`TASK_FIELDS`) más los suyos, y lo que el intake
 * suma al publicar (`message`, el `replayed` de un comentario repuesto). Con él, un `field` de un
 * `when` que ningún evento de `on` trae rompe la carga de la config en vez de callar en producción.
 * Los crudos de GitHub (`github.*`) no se declaran: un tipo que el catálogo no conoce no se juzga
 * (y no avisa como "nadie lo publica": ver `isRawType`). `slack.message` sí: lo arma el ingreso.
 */
import { INHERITED_PAYLOAD_KEYS } from '@ia-flow/agent-engine'
import {
  EventCatalog,
  type EventFieldSchema,
  type EventSchema,
} from '@ia-flow/agent-engine-definitions'
import { TASK_EVENTS, TASK_FIELDS } from '@ia-flow/shared'
import { RAW_PREFIX, SLACK_PREFIX } from './listening.js'
import {
  SLACK_ACTION,
  SLACK_ACTION_FIELDS,
  SLACK_HOME_OPENED,
  SLACK_HOME_OPENED_FIELDS,
  SLACK_MESSAGE,
  SLACK_MESSAGE_FIELDS,
} from './slackIngress.js'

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

/**
 * Los eventos que publica el intake y no están en `TASK_EVENTS` (el contrato con la web): el
 * cierre de un hijo sobre su épica (`notifyParent`, con `stateReason` y lo construido sobre él).
 */
const INTAKE_ONLY: readonly { type: string; fields: readonly EventFieldSchema[] }[] = [
  {
    type: 'issue.child_closed',
    fields: [
      { path: 'child', type: 'string' },
      { path: 'childUrl', type: 'string' },
      { path: 'stateReason', type: 'string' },
      { path: 'builtDependents', type: 'list' },
    ],
  },
]

export function taskEventCatalog(): EventCatalog {
  const schemas: EventSchema[] = [...TASK_EVENTS, ...INTAKE_ONLY].map((event) => ({
    type: event.type,
    fields: [
      ...TASK_FIELDS.map(({ path, type }) => ({ path, type })),
      ...event.fields.map(({ path, type }) => ({ path, type })),
      ...PUBLISHED,
      ...(EXTRA[event.type] ?? []),
    ],
  }))
  // Lo que arma el propio ingreso (no un webhook: su forma es la del runner). Los `github.*`
  // crudos no se declaran: su payload es el de GitHub.
  return new EventCatalog([
    ...schemas,
    { type: SLACK_MESSAGE, fields: SLACK_MESSAGE_FIELDS },
    { type: SLACK_HOME_OPENED, fields: SLACK_HOME_OPENED_FIELDS },
    { type: SLACK_ACTION, fields: SLACK_ACTION_FIELDS },
  ])
}

/** Un webhook crudo que publica el servidor tal cual llega (`github.<evento>`, `slack.<tipo>`). */
export function isRawType(type: string): boolean {
  return type.startsWith(RAW_PREFIX) || type.startsWith(SLACK_PREFIX)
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
