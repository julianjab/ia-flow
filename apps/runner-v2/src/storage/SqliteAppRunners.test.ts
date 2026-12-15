import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { SqliteAppRunners } from './SqliteAppRunners.js'
import { aesGcmSealer, keyIdOf } from './secretSealer.js'

const AT = '2026-12-15T00:00:00.000Z'
/** La columna tal como está en la base. */
const stored = (database: Database, installationId: number) =>
  database
    .query<{ secret: string }, [number]>('SELECT secret FROM app_runners WHERE installation_id = ?')
    .get(installationId)?.secret

describe('SqliteAppRunners: the registration secret at rest (T220)', () => {
  it('saves it sealed with the current key and reads it back in clear', () => {
    const database = new Database(':memory:')
    const current = randomBytes(32)
    const store = new SqliteAppRunners(database, aesGcmSealer({ current }))
    store.save(42, 'https://own.example.test', 'el-secreto', AT)
    expect(stored(database, 42)?.startsWith(`v1:${keyIdOf(current)}:`)).toBe(true)
    expect(stored(database, 42)).not.toContain('el-secreto')
    expect(store.get(42)?.secret).toBe('el-secreto')
  })

  it('on open, a plain row (from before T220) gets sealed, in one go', () => {
    const database = new Database(':memory:')
    new SqliteAppRunners(database, aesGcmSealer({ current: randomBytes(32) }))
    database
      .query(
        'INSERT INTO app_runners (installation_id, url, secret, created_at, rotated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(7, 'https://own.example.test', 'viejo-en-claro', AT, AT)
    const store = new SqliteAppRunners(database, aesGcmSealer({ current: randomBytes(32) }))
    expect(store.sealReport).toEqual({ sealed: 1, rewrapped: 0 })
    expect(stored(database, 7)?.startsWith('v1:')).toBe(true)
    expect(store.get(7)?.secret).toBe('viejo-en-claro')
  })

  it('rotation: started with the new key and the previous one, every row moves to the new key', () => {
    const database = new Database(':memory:')
    const old = randomBytes(32)
    const before = new SqliteAppRunners(database, aesGcmSealer({ current: old }))
    before.save(42, 'https://a.example.test', 'secreto-42', AT)
    before.save(77, 'https://b.example.test', 'secreto-77', AT)

    const fresh = randomBytes(32)
    const rotating = new SqliteAppRunners(database, aesGcmSealer({ current: fresh, previous: old }))
    expect(rotating.sealReport).toEqual({ sealed: 0, rewrapped: 2 })
    for (const id of [42, 77]) expect(stored(database, id)?.split(':')[1]).toBe(keyIdOf(fresh))

    // Ya sin la anterior: abre con la nueva sola, y la vieja sola ya no sirve.
    const after = new SqliteAppRunners(database, aesGcmSealer({ current: fresh }))
    expect(after.sealReport).toEqual({ sealed: 0, rewrapped: 0 })
    expect([after.get(42)?.secret, after.get(77)?.secret]).toEqual(['secreto-42', 'secreto-77'])
    expect(() => new SqliteAppRunners(database, aesGcmSealer({ current: old }))).toThrow(
      'una clave que no está',
    )
  })

  it('without a key: no rows opens but saves nothing; with rows it does not open', () => {
    const empty = new SqliteAppRunners(new Database(':memory:'))
    expect(empty.canStoreSecrets()).toBe(false)
    expect(() => empty.save(42, 'https://own.example.test', 's', AT)).toThrow(
      'IA_FLOW_APP_SECRETS_KEY',
    )

    const database = new Database(':memory:')
    new SqliteAppRunners(database, aesGcmSealer({ current: randomBytes(32) })).save(
      42,
      'https://own.example.test',
      's',
      AT,
    )
    expect(() => new SqliteAppRunners(database)).toThrow(
      'app_runners tiene 1 secreto(s) de runners propios y falta IA_FLOW_APP_SECRETS_KEY',
    )
  })
})
