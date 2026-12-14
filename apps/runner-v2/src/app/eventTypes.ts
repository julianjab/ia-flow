/**
 * El catálogo de eventos de la fuente de un ámbito como lo ve la App (T180 B5, plan §4): una
 * proyección del `EventCatalog` que valida sus `when` (`sourceEventCatalog`), tipo por tipo y
 * campo por campo, sin sumar ni sacar nada. Encima, sólo para mostrar: el origen, un `label` y una
 * `phrase` en lenguaje llano, los `values`/`optional` que declaran `events.ts` o el `EventDoc`, y
 * en un tipo `open` lo visto en sus muestras. Puro.
 */
import type { EventCatalog, EventDoc, EventSchema } from '@ia-flow/agent-engine-definitions'
import {
  type EventField,
  type EventFieldInfo,
  type EventOrigin,
  type EventTypeInfo,
  TASK_EVENTS,
  TASK_FIELDS,
  type TaskEvent,
} from '@ia-flow/shared'

/** Lo que hace falta además del catálogo. */
export interface EventTypeContext {
  /** Los `events/` de la fuente. */
  sourceEvents: readonly EventDoc[]
  /** Cuántas muestras hay de cada tipo en la instalación. */
  counts: Readonly<Record<string, number>>
  /** Las muestras de un tipo (sólo se piden para un tipo `open`). */
  samples: (type: string) => readonly Record<string, unknown>[]
}

const TASK_BY_TYPE = new Map(TASK_EVENTS.map((event) => [event.type, event]))

/** Las frases que no salen de anteponer «Cuando la tarea» al `label` (los que son un sustantivo). */
const TASK_PHRASES: Readonly<Record<string, string>> = {
  issue_comment: 'Cuando alguien comenta en la tarea',
  check_suite: 'Cuando termina el CI del PR (check suite)',
  workflow_run: 'Cuando termina el CI del PR (workflow de Actions)',
  pull_request: 'Cuando pasa algo en el PR de la tarea',
  pull_request_review: 'Cuando llega un review del PR de la tarea',
  'issue.opened': 'Cuando se abre el issue',
  'issue.child_status_changed': 'Cuando un hijo de la tarea cambia de columna',
  'issue.child_labeled': 'Cuando un hijo de la tarea recibe un label',
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

function taskWords(event: TaskEvent): { label: string; phrase: string } {
  return {
    label: event.label,
    phrase: TASK_PHRASES[event.type] ?? `Cuando la tarea ${lowerFirst(event.label)}`,
  }
}

const AGENT_EVENT = /^agent\.(.+)\.([^.]+)$/
const EXHAUSTED_EVENT = /^pipeline\.(.+)\.exhausted$/

function engineWords(type: string): { label: string; phrase: string } {
  const agent = AGENT_EVENT.exec(type)
  if (agent) {
    const [, id, exit] = agent as unknown as [string, string, string]
    if (exit === 'failed') {
      return { label: `${id} falla`, phrase: `Cuando el agente ${id} falla` }
    }
    if (exit === 'interrupted') {
      return { label: `${id} se interrumpe`, phrase: `Cuando el agente ${id} se interrumpe` }
    }
    return { label: `${id} → ${exit}`, phrase: `Cuando el agente ${id} termina con ${exit}` }
  }
  const exhausted = EXHAUSTED_EVENT.exec(type)
  if (exhausted) {
    const id = exhausted[1] as string
    return {
      label: `${id} agota sus vueltas`,
      phrase: `Cuando el flujo ${id} llega a su tope de corridas`,
    }
  }
  return { label: type, phrase: `Cuando llega ${type}` }
}

function sourceWords(doc: EventDoc): { label: string; phrase: string } {
  return {
    label: doc.description ?? doc.id,
    phrase: `Cuando llega el evento ${doc.id}${doc.description ? `: ${lowerFirst(doc.description)}` : ''}`,
  }
}

/** Lo que se sabe de cada campo además de su tipo, por ruta: lo del evento gana sobre lo de toda
 *  task; lo de un `EventDoc`, lo declarado en él. */
function knownFields(
  task: TaskEvent | undefined,
  doc: EventDoc | undefined,
): Map<string, Omit<EventFieldInfo, 'path' | 'type'>> {
  const known = new Map<string, Omit<EventFieldInfo, 'path' | 'type'>>()
  const fromTask = (field: EventField) => ({
    label: field.label,
    ...(field.values ? { values: [...field.values] } : {}),
    ...(field.optional ? { optional: true } : {}),
  })
  if (task)
    for (const field of [...TASK_FIELDS, ...task.fields]) known.set(field.path, fromTask(field))
  for (const [path, spec] of Object.entries(doc?.fields ?? {})) {
    if (typeof spec === 'string') continue
    known.set(path, {
      ...(spec.description ? { label: spec.description } : {}),
      ...(spec.values ? { values: spec.values } : {}),
      ...(spec.optional ? { optional: true } : {}),
    })
  }
  return known
}

/** Los campos del schema, uno por ruta (el último gana el tipo; el orden es el de su primera
 *  aparición). */
function fieldsOf(schema: EventSchema, known: Map<string, Omit<EventFieldInfo, 'path' | 'type'>>) {
  const fields = new Map<string, EventFieldInfo>()
  for (const { path, type } of schema.fields) fields.set(path, { path, type, ...known.get(path) })
  return [...fields.values()]
}

const MAX_DEPTH = 4

type Seen = Map<string, EventFieldInfo>

/** Un valor del payload en `seen`: una hoja con su tipo, o sus claves (hasta `MAX_DEPTH`). */
function walk(seen: Seen, value: unknown, path: string, depth: number): void {
  if (value === null || value === undefined) return
  if (Array.isArray(value)) {
    seen.set(path, { path, type: 'list' })
    return
  }
  if (typeof value !== 'object') {
    const type = typeof value
    if (type === 'string' || type === 'number' || type === 'boolean') seen.set(path, { path, type })
    return
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (depth >= MAX_DEPTH || entries.length === 0) {
    seen.set(path, { path, type: 'object' })
    return
  }
  for (const [key, inner] of entries) walk(seen, inner, path ? `${path}.${key}` : key, depth + 1)
}

/** La forma de unos payloads: cada ruta hoja (u objeto vacío, o lista) con su tipo. */
export function seenFields(payloads: readonly Record<string, unknown>[]): EventFieldInfo[] {
  const seen: Seen = new Map()
  for (const payload of payloads) walk(seen, payload, '', 0)
  return [...seen.values()].filter((field) => field.path !== '')
}

/** Un tipo del catálogo como lo ve la App. `undefined` si el catálogo no lo tiene. */
export function eventTypeInfo(
  catalog: EventCatalog,
  type: string,
  context: EventTypeContext,
): EventTypeInfo | undefined {
  const schema = catalog.get(type)
  if (!schema) return undefined
  const doc = context.sourceEvents.find((event) => event.id === type)
  const task = doc ? undefined : TASK_BY_TYPE.get(type)
  const origin: EventOrigin = doc ? 'source' : task ? 'task' : 'engine'
  const words = doc ? sourceWords(doc) : task ? taskWords(task) : engineWords(type)
  const open = schema.open === true
  return {
    type,
    origin,
    ...words,
    fields: fieldsOf(schema, knownFields(task, doc)),
    open,
    ...(open ? { seen_fields: seenFields(context.samples(type)) } : {}),
    samples_count: context.counts[type] ?? 0,
  }
}

/** Todo el catálogo, en su orden (los de task, los del engine y los de la fuente). */
export function eventTypeInfos(catalog: EventCatalog, context: EventTypeContext): EventTypeInfo[] {
  return catalog.types().flatMap((type) => eventTypeInfo(catalog, type, context) ?? [])
}
