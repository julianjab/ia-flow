/**
 * `OwnRunnerStore` sobre la base del runner: una fila por instalación con runner propio
 * (`app_runners`). El secreto de registro no puede ser un hash —el compartido FIRMA con él cada
 * reenvío y verifica los pedidos de token—, así que va cifrado (T220, `secretSealer.ts`) con una
 * clave que no vive en la base. Al abrir, lo que está en claro o con la clave anterior se
 * (re)cifra con la actual, en una transacción. Sin clave, no se guarda ningún secreto, y una base
 * que ya tiene alguno no abre: nunca uno en claro.
 */
import type { Database } from 'bun:sqlite'
import type { OwnRunner, OwnRunnerStore } from '../app/OwnRunners.js'
import type { SecretSealer } from './secretSealer.js'

/** Lo que nombra el error cuando falta la clave. */
export const SECRETS_KEY_ENV = 'IA_FLOW_APP_SECRETS_KEY'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_runners (
    installation_id    INTEGER PRIMARY KEY,
    url                TEXT NOT NULL,
    secret             TEXT NOT NULL,
    created_at         TEXT NOT NULL,
    rotated_at         TEXT NOT NULL,
    last_forward_at    TEXT,
    last_forward_error TEXT
  )`

interface Row {
  installation_id: number
  url: string
  secret: string
  created_at: string
  rotated_at: string
  last_forward_at: string | null
  last_forward_error: string | null
}

/** El AAD de la fila: el secreto de una instalación no descifra en la fila de otra. */
const aadOf = (installationId: number) => `app_runners:${installationId}`

function fromRow(row: Row, secret: string): OwnRunner {
  return {
    installationId: row.installation_id,
    url: row.url,
    secret,
    createdAt: row.created_at,
    rotatedAt: row.rotated_at,
    ...(row.last_forward_at ? { lastForwardAt: row.last_forward_at } : {}),
    ...(row.last_forward_error ? { lastForwardError: row.last_forward_error } : {}),
  }
}

/** Lo que hizo la apertura con los secretos guardados (`main.ts` lo cuenta al arrancar). */
export interface SealReport {
  /** Estaban en claro y quedaron cifrados. */
  sealed: number
  /** Estaban cifrados con la clave anterior y quedaron con la actual. */
  rewrapped: number
}

export class SqliteAppRunners implements OwnRunnerStore {
  readonly sealReport: SealReport

  constructor(
    private readonly database: Database,
    private readonly sealer?: SecretSealer,
  ) {
    database.exec(SCHEMA)
    this.sealReport = this.sealStored()
  }

  canStoreSecrets(): boolean {
    return this.sealer !== undefined
  }

  get(installationId: number): OwnRunner | undefined {
    const row = this.database
      .query<Row, [number]>('SELECT * FROM app_runners WHERE installation_id = ?')
      .get(installationId)
    return row
      ? fromRow(row, this.requireSealer().open(row.secret, aadOf(installationId)))
      : undefined
  }

  /** Registra o rota: conserva `created_at`, pisa la URL y el secreto, y limpia el último fallo. */
  save(installationId: number, url: string, secret: string, at: string): void {
    const sealed = this.requireSealer().seal(secret, aadOf(installationId))
    this.database
      .query(
        `INSERT INTO app_runners (installation_id, url, secret, created_at, rotated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (installation_id) DO UPDATE SET
           url = excluded.url, secret = excluded.secret, rotated_at = excluded.rotated_at,
           last_forward_at = NULL, last_forward_error = NULL`,
      )
      .run(installationId, url, sealed, at, at)
  }

  remove(installationId: number): boolean {
    return (
      this.database.query('DELETE FROM app_runners WHERE installation_id = ?').run(installationId)
        .changes > 0
    )
  }

  /** Cifra lo que está en claro y recifra lo de la clave anterior, todo o nada. */
  private sealStored(): SealReport {
    const rows = this.database
      .query<Pick<Row, 'installation_id' | 'secret'>, []>(
        'SELECT installation_id, secret FROM app_runners',
      )
      .all()
    const report: SealReport = { sealed: 0, rewrapped: 0 }
    if (rows.length === 0) return report
    const sealer = this.requireSealer(rows.length)
    const stale = rows.filter((row) => sealer.stale(row.secret))
    const update = this.database.query(
      'UPDATE app_runners SET secret = ? WHERE installation_id = ?',
    )
    this.database.transaction(() => {
      for (const row of stale) {
        const aad = aadOf(row.installation_id)
        const plain = row.secret.startsWith('v1:') ? sealer.open(row.secret, aad) : row.secret
        update.run(sealer.seal(plain, aad), row.installation_id)
        if (plain === row.secret) report.sealed++
        else report.rewrapped++
      }
    })()
    return report
  }

  private requireSealer(stored?: number): SecretSealer {
    if (this.sealer) return this.sealer
    throw new Error(
      stored === undefined
        ? `sin ${SECRETS_KEY_ENV} no se guardan secretos de runners propios`
        : `app_runners tiene ${stored} secreto(s) de runners propios y falta ${SECRETS_KEY_ENV} para descifrarlos`,
    )
  }

  noteForward(installationId: number, at: string, error: string | undefined): void {
    this.database
      .query(
        'UPDATE app_runners SET last_forward_at = ?, last_forward_error = ? WHERE installation_id = ?',
      )
      .run(at, error ?? null, installationId)
  }
}
