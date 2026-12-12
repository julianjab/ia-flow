import { describe, expect, it } from 'bun:test'
import type { EventSchemaVersion } from '@ia-flow/shared'
import { inferSchema } from './inferSchema.js'
import {
  nextSchemaVersion,
  observeSchema,
  recordSample,
  type SchemaVersions,
  versionText,
} from './schemaVersions.js'

const lead = (pais: string, extra: Record<string, unknown> = {}) => ({
  lead_id: `l-${pais}`,
  pais,
  ...extra,
})

function memory(): SchemaVersions & { all: EventSchemaVersion[] } {
  const all: EventSchemaVersion[] = []
  return {
    all,
    latest: () => all.at(-1),
    append: (_type, version) => void all.push(version),
  }
}

describe('nextSchemaVersion', () => {
  it('la primera muestra abre la v1 con todas sus rutas', () => {
    const v1 = nextSchemaVersion(undefined, inferSchema([lead('CO')]), 't1')
    expect(v1).toMatchObject({ version: 1, since: 't1', added: ['lead_id', 'pais'], removed: [] })
  })

  it('sin muestras no hay versión', () => {
    expect(nextSchemaVersion(undefined, [], 't1')).toBeUndefined()
  })

  it('las mismas rutas no abren versión, aunque cambien los valores o un campo sea «a veces»', () => {
    const v1 = nextSchemaVersion(undefined, inferSchema([lead('CO')]), 't1')
    const window = inferSchema([lead('CO'), lead('MX'), { lead_id: 'l-x' }])
    expect(window.find((field) => field.path === 'pais')?.optional).toBe(true)
    expect(nextSchemaVersion(v1, window, 't2')).toBeUndefined()
  })

  it('un campo nuevo abre versión; uno que no viene en ninguna muestra, también', () => {
    const v1 = nextSchemaVersion(undefined, inferSchema([lead('CO', { region: 'norte' })]), 't1')
    const v2 = nextSchemaVersion(v1, inferSchema([lead('MX', { ciudad: 'CDMX' })]), 't2')
    expect(v2).toMatchObject({ version: 2, added: ['ciudad'], removed: ['region'] })
  })
})

describe('observeSchema', () => {
  it('anota sólo cuando cambia, y devuelve la nueva', () => {
    const versions = memory()
    const samples: Record<string, unknown>[] = []
    const observe = (payload: Record<string, unknown>, at: string) => {
      samples.unshift(payload)
      return observeSchema(versions, 'acme.lead_created', inferSchema(samples.slice(0, 20)), at)
    }
    expect(observe(lead('CO'), 't1')?.version).toBe(1)
    expect(observe(lead('MX'), 't2')).toBeUndefined()
    expect(observe(lead('AR', { score: 3 }), 't3')?.added).toEqual(['score'])
    expect(versions.all.map((v) => v.version)).toEqual([1, 2])
  })

  it('un campo se da de baja recién cuando sale de toda la ventana', () => {
    const versions = memory()
    const samples: Record<string, unknown>[] = []
    const observe = (payload: Record<string, unknown>) => {
      samples.unshift(payload)
      return observeSchema(versions, 't', inferSchema(samples.slice(0, 2)), 'at')
    }
    observe(lead('CO', { region: 'norte' }))
    expect(observe(lead('MX'))).toBeUndefined()
    expect(observe(lead('AR'))?.removed).toEqual(['region'])
  })
})

describe('recordSample', () => {
  it('graba la muestra y versiona con la unión de las últimas de su tipo', () => {
    const stored: { type: string; payload: Record<string, unknown> }[] = []
    const samples = {
      record: (sample: { type: string; payload: Record<string, unknown> }) =>
        void stored.unshift(sample),
      list: (type: string) => stored.filter((sample) => sample.type === type),
    }
    const versions = memory()
    const event = (id: string, payload: Record<string, unknown>) => ({
      type: 'acme.lead_created',
      id,
      payload,
      occurredAt: id,
    })
    expect(recordSample(samples, versions, event('t1', lead('CO')))?.version).toBe(1)
    expect(recordSample(samples, versions, event('t2', lead('MX')))).toBeUndefined()
    expect(stored).toHaveLength(2)
    expect(recordSample(samples, versions, event('t3', lead('AR', { score: 1 })))).toMatchObject({
      version: 2,
      since: 't3',
      added: ['score'],
    })
  })
})

describe('versionText', () => {
  it('v1 sola; después, lo que entró y salió', () => {
    expect(versionText({ version: 1, added: ['a'], removed: [] })).toBe('v1')
    expect(versionText({ version: 2, added: ['pais'], removed: ['region'] })).toBe(
      'v2 · +pais −region',
    )
  })
})
