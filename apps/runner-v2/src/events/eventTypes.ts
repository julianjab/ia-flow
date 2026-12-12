/**
 * Los tipos de evento que conoce el runner y el esquema de cada uno, para el lienzo. Puro: recibe
 * lo que llegó (las muestras) y devuelve la lista y los campos. Un tipo sale de tres lados:
 * `seen` (llegó y tiene muestras), `declared` (el catálogo de eventos de una task, `TASK_EVENTS`)
 * y `known` (los crudos que el runner sabe recibir aunque todavía no llegó ninguno).
 */
import {
  type EventSchema,
  type EventSchemaVersion,
  type EventTypeInfo,
  type SchemaField,
  TASK_EVENTS,
  TASK_FIELDS,
} from '@ia-flow/shared'
import { inferSchema } from './inferSchema.js'
import { RAW_SCHEMAS } from './rawSchemas.js'

/** Los crudos de GitHub y Slack que llegan al runner: el combobox no arranca vacío. */
export const KNOWN_RAW_TYPES: readonly string[] = [
  'github.issue_comment',
  'github.issues',
  'github.label',
  'github.projects_v2_item',
  'github.pull_request',
  'github.pull_request_review',
  'github.pull_request_review_comment',
  'github.push',
  'github.workflow_run',
  'github.check_suite',
  'slack.message',
]

/** Un tipo que declara una pipeline del lienzo en `emits`, con quién lo emite. */
export interface EmittedType {
  type: string
  by: string
  fields: readonly SchemaField[]
}

export function eventTypes(
  sampled: ReadonlyMap<string, number>,
  emitted: readonly EmittedType[] = [],
): EventTypeInfo[] {
  const byType = new Map<string, EventTypeInfo>()
  const add = (type: string, origin: EventTypeInfo['origins'][number], label?: string) => {
    const entry = byType.get(type) ?? { type, origins: [], samples: sampled.get(type) ?? 0 }
    if (!entry.origins.includes(origin)) entry.origins.push(origin)
    if (label && !entry.label) entry.label = label
    byType.set(type, entry)
  }
  for (const type of sampled.keys()) add(type, 'seen')
  for (const event of TASK_EVENTS) add(event.type, 'declared', event.label)
  for (const type of KNOWN_RAW_TYPES) add(type, 'known')
  for (const emit of emitted) add(emit.type, 'declared', `lo emite «${emit.by}»`)
  return [...byType.values()].sort((a, b) => a.type.localeCompare(b.type))
}

/** El declarado si el tipo está en el catálogo de tasks; el de un crudo conocido de GitHub más lo
 *  inferido de sus muestras; si no, sólo lo inferido. `version` es la última del registro de lo
 *  inferido (`schemaVersions.ts`): sale con el esquema si el tipo no es de una task. */
export function eventSchema(
  type: string,
  samples: readonly Record<string, unknown>[],
  version?: EventSchemaVersion,
  emitted: readonly EmittedType[] = [],
): EventSchema {
  const declared = TASK_EVENTS.find((event) => event.type === type)
  if (declared) {
    return {
      type,
      source: 'declared',
      samples: samples.length,
      fields: [...TASK_FIELDS, ...declared.fields].map((field) => ({
        path: field.path,
        type: field.type,
        label: field.label,
        ...(field.values ? { values: [...field.values] } : {}),
        ...(field.optional ? { optional: true } : {}),
      })),
    }
  }
  // Lo que declara una pipeline que lo emite cuenta como el esquema de un crudo conocido.
  const declaredBy = emitted.find((emit) => emit.type === type && emit.fields.length > 0)
  const raw = RAW_SCHEMAS[type] ?? (declaredBy ? [...declaredBy.fields] : undefined)
  const inferred = samples.length > 0 ? inferSchema(samples) : []
  const versioned = version
    ? {
        version: {
          version: version.version,
          since: version.since,
          added: version.added,
          removed: version.removed,
        },
      }
    : {}
  if (raw) {
    // Lo declarado primero; lo inferido suma las rutas que no declara.
    const known = new Set(raw.map((field) => field.path))
    return {
      type,
      source: 'declared',
      samples: samples.length,
      fields: [...raw, ...inferred.filter((field) => !known.has(field.path))],
      ...versioned,
    }
  }
  if (samples.length === 0) return { type, source: 'none', samples: 0, fields: [] }
  return { type, source: 'inferred', samples: samples.length, fields: inferred, ...versioned }
}
