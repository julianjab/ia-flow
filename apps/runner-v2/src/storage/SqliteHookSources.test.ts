import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SqliteHookSources } from './SqliteHookSources.js'
import { aesGcmBox, loadKey } from './secretBox.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ia-flow-hooks-'))
  dirs.push(dir)
  return dir
}

describe('loadKey', () => {
  it('creates a 32-byte key with 600 permissions, and reads the same one again', () => {
    const path = join(tmp(), 'home', 'hooks.key')
    const key = loadKey(path)
    expect(key).toHaveLength(32)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(loadKey(path).equals(key)).toBe(true)
  })

  it('tightens a key that others can read', () => {
    const path = join(tmp(), 'hooks.key')
    loadKey(path)
    chmodSync(path, 0o644)
    loadKey(path)
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })
})

describe('aesGcmBox', () => {
  it('opens what it sealed, and refuses another key or a touched seal', () => {
    const box = aesGcmBox(randomBytes(32))
    const sealed = box.seal('whsec_x')
    expect(sealed).not.toContain('whsec_x')
    expect(box.open(sealed)).toBe('whsec_x')
    expect(() => aesGcmBox(randomBytes(32)).open(sealed)).toThrow()
    expect(() => box.open(`${sealed.slice(0, -2)}AA`)).toThrow()
  })
})

describe('SqliteHookSources', () => {
  function sources() {
    const database = new Database(':memory:')
    const store = new SqliteHookSources(database, aesGcmBox(randomBytes(32)), () => new Date(0))
    return { database, store }
  }

  it('creates a source with a secret it only shows once, stored encrypted', () => {
    const { database, store } = sources()
    const { source, secret } = store.create({ name: 'acme', id_field: 'lead_id' })
    expect(secret).toMatch(/^whsec_[\w-]{43}$/)
    expect(source).toEqual({
      name: 'acme',
      id_field: 'lead_id',
      created_at: new Date(0).toISOString(),
      rotated_at: new Date(0).toISOString(),
    })
    expect(store.list()).toEqual([source])
    expect(store.secretOf('acme')).toBe(secret)
    const raw = database.query('SELECT secret FROM hook_source').get() as { secret: string }
    expect(raw.secret).not.toContain(secret)
    expect(() => store.create({ name: 'acme' })).toThrow('ya existe')
  })

  it('rotating changes the secret at once; removing forgets the source', () => {
    const { store } = sources()
    const { secret } = store.create({ name: 'acme' })
    const rotated = store.rotate('acme')
    expect(rotated?.secret).not.toBe(secret)
    expect(store.secretOf('acme')).toBe(rotated?.secret)
    expect(store.rotate('otra')).toBeUndefined()
    expect(store.remove('acme')).toBe(true)
    expect(store.secretOf('acme')).toBeUndefined()
    expect(store.remove('acme')).toBe(false)
  })
})
