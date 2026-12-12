import { describe, expect, it } from 'bun:test'
import { type EmittedType, eventSchema, eventTypes } from './eventTypes.js'

const QUALIFIED: EmittedType = {
  type: 'acme.lead.qualified',
  by: 'clasificar-lead',
  fields: [{ path: 'id', type: 'number' }],
}

describe('tipos que emite una pipeline del lienzo', () => {
  it('entran al catálogo como declarados antes de su primera muestra, con quién los emite', () => {
    const entry = eventTypes(new Map(), [QUALIFIED]).find((t) => t.type === QUALIFIED.type)
    expect(entry).toEqual({
      type: 'acme.lead.qualified',
      origins: ['declared'],
      samples: 0,
      label: 'lo emite «clasificar-lead»',
    })
  })

  it('su esquema es el declarado, y lo inferido suma lo que no declara', () => {
    const schema = eventSchema(QUALIFIED.type, [{ id: 1, nota: 'x' }], undefined, [QUALIFIED])
    expect(schema.source).toBe('declared')
    expect(schema.fields.map((field) => field.path)).toEqual(['id', 'nota'])
  })

  it('sin campos declarados, el inferido (o ninguno)', () => {
    const bare = { ...QUALIFIED, fields: [] }
    expect(eventSchema(QUALIFIED.type, [], undefined, [bare]).source).toBe('none')
    expect(eventSchema(QUALIFIED.type, [{ id: 1 }], undefined, [bare]).source).toBe('inferred')
  })
})
