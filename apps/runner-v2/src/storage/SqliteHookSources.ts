/**
 * `HookSources` sobre la base del runner: una fila por fuente de webhook genérico, con su secreto
 * cifrado (`secretBox.ts`) y su configuración (de qué ruta salen el evento, el actor y el id).
 */

import type { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'
import { type HookSourceInput, HookSourceInputSchema } from '@ia-flow/shared'
import type { HookSources, StoredHookSource } from '../events/hooks/HookSources.js'
import type { SecretBox } from './secretBox.js'

const SCHEMA = `CREATE TABLE IF NOT EXISTS hook_source (
    name        TEXT PRIMARY KEY,
    created_at  TEXT NOT NULL,
    rotated_at  TEXT NOT NULL,
    secret      TEXT NOT NULL,
    config_json TEXT NOT NULL
  )`

interface Row {
  name: string
  created_at: string
  rotated_at: string
  secret: string
  config_json: string
}

const source = (row: Row): StoredHookSource => ({
  ...HookSourceInputSchema.omit({ name: true }).parse(JSON.parse(row.config_json)),
  name: row.name,
  created_at: row.created_at,
  rotated_at: row.rotated_at,
})

/** Un secreto nuevo: 32 bytes al azar, `whsec_` + base64url. */
const newSecret = () => `whsec_${randomBytes(32).toString('base64url')}`

export class SqliteHookSources implements HookSources {
  constructor(
    private readonly database: Database,
    private readonly box: SecretBox,
    private readonly now: () => Date = () => new Date(),
  ) {
    database.exec(SCHEMA)
  }

  private row(name: string): Row | undefined {
    return (
      this.database.query<Row, [string]>('SELECT * FROM hook_source WHERE name = ?').get(name) ??
      undefined
    )
  }

  list(): StoredHookSource[] {
    return this.database.query<Row, []>('SELECT * FROM hook_source ORDER BY name').all().map(source)
  }

  get(name: string): StoredHookSource | undefined {
    const row = this.row(name)
    return row ? source(row) : undefined
  }

  secretOf(name: string): string | undefined {
    const row = this.row(name)
    return row ? this.box.open(row.secret) : undefined
  }

  create(input: HookSourceInput & { name: string }) {
    const { name, ...config } = HookSourceInputSchema.parse(input)
    if (this.row(name)) throw new Error(`la fuente «${name}» ya existe`)
    const at = this.now().toISOString()
    const secret = newSecret()
    this.database
      .query(
        'INSERT INTO hook_source (name, created_at, rotated_at, secret, config_json) VALUES (?, ?, ?, ?, ?)',
      )
      .run(name, at, at, this.box.seal(secret), JSON.stringify(config))
    return { source: this.get(name) as StoredHookSource, secret }
  }

  rotate(name: string) {
    if (!this.row(name)) return undefined
    const secret = newSecret()
    this.database
      .query('UPDATE hook_source SET secret = ?, rotated_at = ? WHERE name = ?')
      .run(this.box.seal(secret), this.now().toISOString(), name)
    return { source: this.get(name) as StoredHookSource, secret }
  }

  remove(name: string): boolean {
    return this.database.query('DELETE FROM hook_source WHERE name = ?').run(name).changes > 0
  }
}
