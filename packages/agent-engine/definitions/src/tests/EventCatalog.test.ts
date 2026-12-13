import { describe, expect, it } from 'vitest'
import { EventCatalog, type EventSchema } from '../EventCatalog.js'

const statusChanged: EventSchema = {
  type: 'issue.status_changed',
  fields: [
    { path: 'to', type: 'string' },
    { path: 'item.labels', type: 'list' },
    { path: 'item.status', type: 'string' },
    { path: 'task.pr', type: 'object' },
    { path: 'builtDependents', type: 'list' },
  ],
}
const edited: EventSchema = {
  type: 'projects_v2_item.edited',
  fields: [
    { path: 'fieldName', type: 'string' },
    { path: 'item.status', type: 'string' },
  ],
}
const raw: EventSchema = { type: 'github.issues', fields: [], open: true }
const catalog = new EventCatalog([statusChanged, edited, raw])

const paths = (problems: { path: string }[]) => problems.map((p) => p.path)

describe('EventCatalog.unknownFields', () => {
  it('un campo declarado pasa; uno que no, no — y sugiere el parecido', () => {
    expect(catalog.unknownFields(['issue.status_changed'], ['to', 'item.labels'])).toEqual([])
    const [problem] = catalog.unknownFields(['issue.status_changed'], ['item.lables'])
    expect(problem?.path).toBe('item.lables')
    expect(problem?.reason).toContain('issue.status_changed')
    expect(problem?.reason).toContain('item.labels')
  })

  it('lo que cuelga de un object o una list pasa; de un string, no', () => {
    expect(
      catalog.unknownFields(['issue.status_changed'], ['task.pr.number', 'builtDependents.0']),
    ).toEqual([])
    expect(paths(catalog.unknownFields(['issue.status_changed'], ['to.x']))).toEqual(['to.x'])
  })

  it('con varios tipos en `on`, alcanza con que uno lo traiga', () => {
    const on = ['issue.status_changed', 'projects_v2_item.edited']
    expect(catalog.unknownFields(on, ['fieldName', 'to', 'item.status'])).toEqual([])
    expect(paths(catalog.unknownFields(on, ['nope']))).toEqual(['nope'])
  })

  it('un tipo que el catálogo no conoce, o uno abierto, no juzga nada', () => {
    expect(catalog.unknownFields(['issue.status_changed', 'custom.thing'], ['nope'])).toEqual([])
    expect(catalog.unknownFields(['github.issues'], ['issue.labels.0.name'])).toEqual([])
    expect(catalog.unknownFields([], ['nope'])).toEqual([])
  })

  it('steps.* e input.* no son del payload; event.payload.* es el payload mismo', () => {
    expect(
      catalog.unknownFields(
        ['issue.status_changed'],
        ['steps.children.open', 'input.comment', 'event.payload.to'],
      ),
    ).toEqual([])
    expect(paths(catalog.unknownFields(['issue.status_changed'], ['event.payload.nope']))).toEqual([
      'event.payload.nope',
    ])
  })

  it('with() suma esquemas y reemplaza el del mismo tipo', () => {
    const extended = catalog.with([
      { type: 'lead.created', fields: [{ path: 'lead.id', type: 'number' }] },
    ])
    expect(extended.has('lead.created')).toBe(true)
    expect(catalog.has('lead.created')).toBe(false)
    const replaced = extended.with([{ type: 'lead.created', fields: [] }])
    expect(paths(replaced.unknownFields(['lead.created'], ['lead.id']))).toEqual(['lead.id'])
  })
})
