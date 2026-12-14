/**
 * Los eventos guardados en una COPIA de la base del runner (`event_log`), listos para reproducir, y
 * la traza de sus ejecuciones. Se abre sólo lectura: el replay nunca escribe, y nunca sobre la base
 * de producción ni la de un runner vivo — eso lo decide quien pasa la ruta.
 */
import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import {
  SqliteActivityReader,
  type StoredEvent,
  type StoredTraceRecord,
} from '@ia-flow/agent-engine-datasource-sqlite'

export interface StoredEventsOptions {
  /** Desde cuándo (ISO). Default: todo lo que haya. */
  since?: string
  /** Cuántos como máximo, de los más viejos a los más nuevos. Default 5000. */
  limit?: number
}

export interface StoredEvents {
  /** Los que traen payload (los derivados de una task): los reproducibles, en orden de ocurrencia. */
  events: StoredEvent[]
  /** Los que no guardan su payload (un webhook crudo): no se pueden reproducir. */
  withoutPayload: number
  trace(executionId: string): StoredTraceRecord[]
  close(): void
}

export function openStoredEvents(path: string, opts: StoredEventsOptions = {}): StoredEvents {
  if (!existsSync(path)) throw new Error(`${path}: no existe esa base`)
  const database = new Database(path, { readonly: true })
  const reader = new SqliteActivityReader(database)
  const logged = reader.recentEvents({
    ...(opts.since ? { since: opts.since } : {}),
    limit: opts.limit ?? 5_000,
  })
  const events: StoredEvent[] = []
  let withoutPayload = 0
  for (const entry of logged) {
    const stored = reader.event(entry.id)
    if (stored?.payload === undefined) withoutPayload++
    else events.push(stored)
  }
  events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
  return {
    events,
    withoutPayload,
    trace: (executionId) => reader.trace(executionId),
    close: () => database.close(),
  }
}
