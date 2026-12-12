/**
 * El registro de versiones del esquema inferido de un tipo de evento. Una versión es la unión de
 * los campos de las últimas muestras (las que guarda `event_samples`, 20 por tipo): un campo que
 * falta en algunas queda `optional` («a veces»), no se da de baja. La versión cambia cuando aparece
 * una ruta nueva o cuando una ya no viene en NINGUNA de las muestras. Puro: recibe la última
 * versión y los campos inferidos, y dice si hay una nueva; guardarla es del puerto.
 */
import type { EventSchemaVersion, SchemaField } from '@ia-flow/shared'
import { inferSchema } from './inferSchema.js'

export interface SchemaVersions {
  latest(type: string): EventSchemaVersion | undefined
  append(type: string, version: EventSchemaVersion): void
}

/** La versión que sigue a `previous` con los campos `fields`, o `undefined` si las rutas son las
 *  mismas (un cambio de tipo, de valores o de «a veces» no abre versión: se ve en el esquema). */
export function nextSchemaVersion(
  previous: EventSchemaVersion | undefined,
  fields: readonly SchemaField[],
  since: string,
): EventSchemaVersion | undefined {
  if (fields.length === 0) return undefined
  const before = new Set(previous?.fields.map((field) => field.path) ?? [])
  const now = new Set(fields.map((field) => field.path))
  const added = [...now].filter((path) => !before.has(path)).sort()
  const removed = [...before].filter((path) => !now.has(path)).sort()
  if (previous && added.length === 0 && removed.length === 0) return undefined
  return {
    version: (previous?.version ?? 0) + 1,
    since,
    added,
    removed,
    fields: [...fields],
  }
}

/** Anota en el registro la versión que abren los `fields` inferidos de las muestras de `type`, si
 *  abren una. Devuelve la nueva, para el log. */
export function observeSchema(
  versions: SchemaVersions,
  type: string,
  fields: readonly SchemaField[],
  at: string,
): EventSchemaVersion | undefined {
  const next = nextSchemaVersion(versions.latest(type), fields, at)
  if (next) versions.append(type, next)
  return next
}

/** Lo que llega como muestra: un evento con su payload. */
export interface SampledEvent {
  type: string
  id: string
  payload: Record<string, unknown>
  occurredAt: string
}

/** Dónde viven las muestras: se graban y se leen las últimas de un tipo. */
export interface SampleLog {
  record(sample: {
    type: string
    eventId: string
    payload: Record<string, unknown>
    recordedAt: string
  }): void
  list(type: string): { payload: Record<string, unknown> }[]
}

/** Graba la muestra y anota la versión que abre la unión de las últimas de su tipo, si abre una. */
export function recordSample(
  samples: SampleLog,
  versions: SchemaVersions,
  event: SampledEvent,
): EventSchemaVersion | undefined {
  samples.record({
    type: event.type,
    eventId: event.id,
    payload: event.payload,
    recordedAt: event.occurredAt,
  })
  const payloads = samples.list(event.type).map((stored) => stored.payload)
  return observeSchema(versions, event.type, inferSchema(payloads), event.occurredAt)
}

/** `v2 · +pais −region`, como la muestra la web; la primera, `v1`. */
export function versionText(
  version: Pick<EventSchemaVersion, 'version' | 'added' | 'removed'>,
): string {
  if (version.version === 1) return 'v1'
  const changes = [
    ...version.added.map((path) => `+${path}`),
    ...version.removed.map((path) => `−${path}`),
  ]
  return [`v${version.version}`, changes.join(' ')].filter(Boolean).join(' · ')
}
