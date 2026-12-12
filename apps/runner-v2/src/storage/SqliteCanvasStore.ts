/**
 * `CanvasStore` sobre la misma base que la actividad del runner (`activityStore.ts`): una fila por
 * pipeline del lienzo, con la pipeline entera como JSON. `canvas_rev` sube con cada escritura
 * (también al borrar): es la versión que mira el engine para recargar la fuente en caliente.
 * `canvas_settings` es una sola fila: los ajustes de la org, que el engine lee en cada despacho.
 * `canvas_condition`, las condiciones guardadas de la org (y lo editado de las sembradas): se
 * expanden al cargar, así que escribir una también sube `canvas_rev`. Lo mismo `canvas_composite`,
 * las acciones compuestas de la org.
 */
import type { Database } from 'bun:sqlite'
import {
  type CanvasPipeline,
  type CanvasPipelineInput,
  CanvasPipelineInputSchema,
  type CanvasSettings,
  CanvasSettingsSchema,
  type CompositeAction,
  type CompositeActionInput,
  CompositeActionInputSchema,
  type SavedConditionInput,
  SavedConditionInputSchema,
} from '@ia-flow/shared'
import type { CanvasStore } from '../flows/canvas/CanvasStore.js'

const SCHEMA = `CREATE TABLE IF NOT EXISTS canvas_pipeline (
    id         TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    body_json  TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS canvas_rev (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL);
  INSERT OR IGNORE INTO canvas_rev (id, rev) VALUES (1, 0);
  CREATE TABLE IF NOT EXISTS canvas_settings (
    id        INTEGER PRIMARY KEY CHECK (id = 1),
    body_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS canvas_condition (
    id         TEXT PRIMARY KEY,
    updated_at TEXT NOT NULL,
    body_json  TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS canvas_composite (
    id         TEXT PRIMARY KEY,
    updated_at TEXT NOT NULL,
    body_json  TEXT NOT NULL
  )`

interface Row {
  id: string
  created_at: string
  updated_at: string
  body_json: string
}

function pipeline(row: Row): CanvasPipeline {
  // Lo guardado ya pasó por el schema; parsearlo de nuevo deja afuera una fila escrita a mano.
  const body = CanvasPipelineInputSchema.parse(JSON.parse(row.body_json))
  return { ...body, id: row.id, created_at: row.created_at, updated_at: row.updated_at }
}

export class SqliteCanvasStore implements CanvasStore {
  constructor(
    private readonly database: Database,
    private readonly now: () => Date = () => new Date(),
  ) {
    database.exec(SCHEMA)
  }

  list(): CanvasPipeline[] {
    return this.database
      .query<Row, []>('SELECT * FROM canvas_pipeline ORDER BY created_at, id')
      .all()
      .map(pipeline)
  }

  get(id: string): CanvasPipeline | undefined {
    const row = this.database
      .query<Row, [string]>('SELECT * FROM canvas_pipeline WHERE id = ?')
      .get(id)
    return row ? pipeline(row) : undefined
  }

  create(input: CanvasPipelineInput): CanvasPipeline {
    const id = globalThis.crypto.randomUUID()
    const at = this.now().toISOString()
    this.database
      .query(
        'INSERT INTO canvas_pipeline (id, created_at, updated_at, body_json) VALUES (?, ?, ?, ?)',
      )
      .run(id, at, at, JSON.stringify(CanvasPipelineInputSchema.parse(input)))
    this.bump()
    return this.get(id) as CanvasPipeline
  }

  update(id: string, input: CanvasPipelineInput): CanvasPipeline | undefined {
    const result = this.database
      .query('UPDATE canvas_pipeline SET updated_at = ?, body_json = ? WHERE id = ?')
      .run(this.now().toISOString(), JSON.stringify(CanvasPipelineInputSchema.parse(input)), id)
    if (!result.changes) return undefined
    this.bump()
    return this.get(id)
  }

  remove(id: string): boolean {
    const removed =
      this.database.query('DELETE FROM canvas_pipeline WHERE id = ?').run(id).changes > 0
    if (removed) this.bump()
    return removed
  }

  settings(): CanvasSettings {
    const row = this.database
      .query<{ body_json: string }, []>('SELECT body_json FROM canvas_settings WHERE id = 1')
      .get()
    return CanvasSettingsSchema.parse(row ? JSON.parse(row.body_json) : {})
  }

  saveSettings(settings: CanvasSettings): CanvasSettings {
    const body = CanvasSettingsSchema.parse(settings)
    this.database
      .query(
        `INSERT INTO canvas_settings (id, body_json) VALUES (1, ?)
         ON CONFLICT (id) DO UPDATE SET body_json = excluded.body_json`,
      )
      .run(JSON.stringify(body))
    return body
  }

  conditions(): SavedConditionInput[] {
    return this.database
      .query<{ body_json: string }, []>('SELECT body_json FROM canvas_condition ORDER BY id')
      .all()
      .map((row) => SavedConditionInputSchema.parse(JSON.parse(row.body_json)))
  }

  saveCondition(input: SavedConditionInput): SavedConditionInput {
    const body = SavedConditionInputSchema.parse(input)
    this.database
      .query(
        `INSERT INTO canvas_condition (id, updated_at, body_json) VALUES (?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at, body_json = excluded.body_json`,
      )
      .run(body.id, this.now().toISOString(), JSON.stringify(body))
    this.bump()
    return body
  }

  removeCondition(id: string): boolean {
    const removed =
      this.database.query('DELETE FROM canvas_condition WHERE id = ?').run(id).changes > 0
    if (removed) this.bump()
    return removed
  }

  composites(): CompositeAction[] {
    return this.database
      .query<{ body_json: string }, []>('SELECT body_json FROM canvas_composite ORDER BY id')
      .all()
      .map((row) => CompositeActionInputSchema.parse(JSON.parse(row.body_json)))
  }

  saveComposite(input: CompositeActionInput): CompositeAction {
    const body = CompositeActionInputSchema.parse(input)
    this.database
      .query(
        `INSERT INTO canvas_composite (id, updated_at, body_json) VALUES (?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at, body_json = excluded.body_json`,
      )
      .run(body.id, this.now().toISOString(), JSON.stringify(body))
    this.bump()
    return body
  }

  removeComposite(id: string): boolean {
    const removed =
      this.database.query('DELETE FROM canvas_composite WHERE id = ?').run(id).changes > 0
    if (removed) this.bump()
    return removed
  }

  version(): string {
    const row = this.database.query<{ rev: number }, []>('SELECT rev FROM canvas_rev').get()
    return String(row?.rev ?? 0)
  }

  private bump(): void {
    this.database.query('UPDATE canvas_rev SET rev = rev + 1 WHERE id = 1').run()
  }
}
