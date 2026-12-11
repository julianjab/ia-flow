import { migrate } from './migrations.js'
import type { SqliteDatabase } from './SqliteDatabase.js'

/** Una muestra guardada: el payload tal cual llegó, con el evento que lo trajo. */
export interface EventSample {
  type: string
  eventId: string
  payload: Record<string, unknown>
  recordedAt: string
}

export interface SqliteEventSamplesOptions {
  database: SqliteDatabase
  /** Cuántas se guardan por tipo; las más viejas rotan. `0` apaga el guardado. Default 20. */
  perType?: number
}

export const DEFAULT_SAMPLES_PER_TYPE = 20

/**
 * Las últimas muestras de cada tipo de evento (tabla `event_samples`): el payload crudo, para
 * inferir el esquema de un tipo y probar un `when` en seco. Guarda a lo sumo `perType` por tipo y
 * borra las que sobran al escribir, así la tabla no crece con el tráfico.
 */
export class SqliteEventSamples {
  private readonly db: SqliteDatabase
  readonly perType: number

  constructor(options: SqliteEventSamplesOptions) {
    this.db = options.database
    this.perType = Math.max(0, options.perType ?? DEFAULT_SAMPLES_PER_TYPE)
    migrate(this.db)
  }

  record(sample: EventSample): void {
    if (this.perType === 0) return
    this.db
      .prepare(
        'INSERT INTO event_samples (type, event_id, payload_json, recorded_at) VALUES (?, ?, ?, ?)',
      )
      .run(sample.type, sample.eventId, JSON.stringify(sample.payload), sample.recordedAt)
    this.db
      .prepare(
        `DELETE FROM event_samples WHERE type = ? AND seq NOT IN (
           SELECT seq FROM event_samples WHERE type = ? ORDER BY seq DESC LIMIT ?
         )`,
      )
      .run(sample.type, sample.type, this.perType)
  }

  /** Las de `type`, de la más nueva a la más vieja. */
  list(type: string, limit = this.perType || DEFAULT_SAMPLES_PER_TYPE): EventSample[] {
    const rows = this.db
      .prepare(
        `SELECT type, event_id, payload_json, recorded_at FROM event_samples
         WHERE type = ? ORDER BY seq DESC LIMIT ?`,
      )
      .all(type, limit) as {
      type: string
      event_id: string
      payload_json: string
      recorded_at: string
    }[]
    return rows.map((row) => ({
      type: row.type,
      eventId: row.event_id,
      payload: JSON.parse(row.payload_json) as Record<string, unknown>,
      recordedAt: row.recorded_at,
    }))
  }

  /** Los tipos que tienen al menos una muestra. */
  types(): string[] {
    const rows = this.db.prepare('SELECT DISTINCT type FROM event_samples ORDER BY type').all() as {
      type: string
    }[]
    return rows.map((row) => row.type)
  }
}
