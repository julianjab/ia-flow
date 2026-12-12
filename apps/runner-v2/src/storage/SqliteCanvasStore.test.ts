import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import { SqliteCanvasStore } from './SqliteCanvasStore.js'

describe('SqliteCanvasStore settings', () => {
  it('starts with empty settings: no limits', () => {
    expect(new SqliteCanvasStore(new Database(':memory:')).settings()).toEqual({ limits: {} })
  })

  it('saves and reads the settings back, replacing the previous ones', () => {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    store.saveSettings({ limits: { max_depth: 2, max_cost_per_origin: 5 } })
    store.saveSettings({ limits: { max_depth: 0 } })
    expect(store.settings()).toEqual({ limits: { max_depth: 0 } })
  })

  it('survives reopening the same database', () => {
    const database = new Database(':memory:')
    new SqliteCanvasStore(database).saveSettings({ limits: { max_cost_per_origin: 1 } })
    expect(new SqliteCanvasStore(database).settings()).toEqual({
      limits: { max_cost_per_origin: 1 },
    })
  })

  it('rejects invalid settings without storing them', () => {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    expect(() => store.saveSettings({ limits: { max_depth: -1 } })).toThrow()
    expect(store.settings()).toEqual({ limits: {} })
  })

  it('does not bump the pipelines version: settings are read live, not reloaded', () => {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    const before = store.version()
    store.saveSettings({ limits: { max_depth: 1 } })
    expect(store.version()).toBe(before)
  })
})

describe('SqliteCanvasStore conditions', () => {
  const PAIS_EN = {
    id: 'pais-en',
    name: 'País en',
    description: '',
    when: [{ field: 'pais', op: 'in' as const, value: '{{params.paises}}' }],
    params: [{ name: 'paises', label: 'Países', type: 'list' as const, default: ['CO'] }],
  }

  it('saves, replaces and removes a condition; each write bumps the version the source watches', () => {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    const v0 = store.version()
    store.saveCondition(PAIS_EN)
    const v1 = store.version()
    store.saveCondition({ ...PAIS_EN, name: 'País' })
    expect(store.conditions()).toEqual([{ ...PAIS_EN, name: 'País' }])
    expect(store.removeCondition('pais-en')).toBe(true)
    expect(store.removeCondition('pais-en')).toBe(false)
    expect(store.conditions()).toEqual([])
    expect(new Set([v0, v1, store.version()]).size).toBe(3)
  })
})

describe('SqliteCanvasStore composite actions', () => {
  const AVISAR = {
    id: 'avisar-y-anotar',
    name: 'Avisar y anotar',
    description: '',
    params: [{ name: 'texto', label: 'Texto', type: 'text' as const }],
    steps: [{ kind: 'log' as const, text: '{{params.texto}}' }],
  }

  it('saves, replaces and removes one; each write bumps the version the source watches', () => {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    const v0 = store.version()
    store.saveComposite(AVISAR)
    const v1 = store.version()
    store.saveComposite({ ...AVISAR, name: 'Avisar' })
    expect(store.composites()).toEqual([{ ...AVISAR, name: 'Avisar' }])
    const v2 = store.version()
    expect(store.removeComposite('avisar-y-anotar')).toBe(true)
    expect(store.removeComposite('avisar-y-anotar')).toBe(false)
    expect(store.composites()).toEqual([])
    expect(new Set([v0, v1, v2, store.version()]).size).toBe(4)
  })

  it('survives reopening the same database', () => {
    const database = new Database(':memory:')
    new SqliteCanvasStore(database).saveComposite(AVISAR)
    expect(new SqliteCanvasStore(database).composites()).toEqual([AVISAR])
  })

  it('rejects a composite without steps', () => {
    const store = new SqliteCanvasStore(new Database(':memory:'))
    expect(() => store.saveComposite({ ...AVISAR, steps: [] })).toThrow()
    expect(store.composites()).toEqual([])
  })
})
