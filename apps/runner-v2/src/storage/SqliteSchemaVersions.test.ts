import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import type { EventSchemaVersion } from '@ia-flow/shared'
import { SqliteSchemaVersions } from './SqliteSchemaVersions.js'

const version = (n: number, paths: string[]): EventSchemaVersion => ({
  version: n,
  since: `t${n}`,
  added: paths,
  removed: [],
  fields: paths.map((path) => ({ path, type: 'string', values: ['CO'] })),
})

describe('SqliteSchemaVersions', () => {
  it('guarda cada versión con sus campos y valores; latest es la última de su tipo', () => {
    const store = new SqliteSchemaVersions(new Database(':memory:'))
    expect(store.latest('acme.lead_created')).toBeUndefined()
    store.append('acme.lead_created', version(1, ['pais']))
    store.append('acme.lead_created', version(2, ['pais', 'score']))
    store.append('otro', version(1, ['x']))
    expect(store.latest('acme.lead_created')).toEqual(version(2, ['pais', 'score']))
  })

  it('sobrevive a abrir la base otra vez, y no pisa una versión ya escrita', () => {
    const database = new Database(':memory:')
    new SqliteSchemaVersions(database).append('t', version(1, ['a']))
    const again = new SqliteSchemaVersions(database)
    again.append('t', version(1, ['b']))
    expect(again.latest('t')?.fields.map((f) => f.path)).toEqual(['a'])
  })
})
