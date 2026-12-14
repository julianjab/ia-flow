import { describe, expect, it } from 'vitest'
import { sourceDir, writeFiles, yamlSource } from './fixtures.js'

const catalogs = { functions: { noop: () => undefined } }

describe('conditions/: condiciones con nombre en YAML', () => {
  it('una pipeline usa con ref las de conditions/ y las de source.yaml', () => {
    const dir = sourceDir({
      'source.yaml': `
conditions:
  epic: { field: item.type, op: eq, value: functional }
`,
      'conditions/task.yaml': `
conditions:
  owned_task:
    description: Ni trabada ni tomada en local
    all:
      - { field: item.labels, op: notContains, value: blocked }
      - { field: item.labels, op: notContains, value: aiflow-local }
  technical: { not: { ref: epic } }
`,
      'pipelines/build.yaml': `
id: build
on: [issue.status_changed]
when: [ { ref: technical }, { ref: owned_task } ]
do: [ { function: noop } ]
`,
    })
    const [pipeline] = yamlSource({ dir, catalogs }).list()
    const matches = (item: unknown) =>
      pipeline?.matches({ type: 'issue.status_changed', payload: { item } } as never)

    expect(matches({ type: 'technical', labels: [] })).toBe(true)
    expect(matches({ type: 'technical', labels: ['aiflow-local'] })).toBe(false)
    expect(matches({ type: 'functional', labels: [] })).toBe(false)
  })

  it('un ref a una condición que no está rompe la carga', () => {
    const dir = sourceDir({
      'pipelines/build.yaml': `
id: build
on: [x]
when: [ { ref: nope } ]
do: [ { function: noop } ]
`,
    })

    expect(() => yamlSource({ dir, catalogs }).list()).toThrow(/condición "nope": no existe/)
  })

  it('cambiar un archivo de conditions/ recarga la fuente', () => {
    const dir = sourceDir({
      'conditions/task.yaml': 'conditions: { ready: { field: ready, op: eq, value: true } }\n',
      'pipelines/p.yaml': 'id: p\non: [x]\nwhen: [ { ref: ready } ]\ndo: [ { function: noop } ]\n',
    })
    const source = yamlSource({ dir, catalogs })
    const before = source.list()[0]?.matches({ type: 'x', payload: { ready: true } } as never)

    writeFiles(dir, {
      'conditions/task.yaml':
        'conditions: { ready: { field: ready, op: eq, value: false } }\n# v2\n',
    })

    expect(before).toBe(true)
    expect(source.list()[0]?.matches({ type: 'x', payload: { ready: true } } as never)).toBe(false)
  })
})
