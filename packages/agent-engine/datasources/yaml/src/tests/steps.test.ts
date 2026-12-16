import { describe, expect, it } from 'vitest'
import { YamlDefinitionSource } from '../YamlDefinitionSource.js'
import { sourceDir, yamlSource } from './fixtures.js'

const catalogs = { functions: { noop: () => undefined } }

describe('steps/: pasos guardados con nombre en YAML (T254)', () => {
  it('se leen a SourceDocs.steps, uno por archivo, y las pipelines arman sin ellos', () => {
    const dir = sourceDir({
      'steps/ask-owner.yaml': `
id: ask-owner
name: Pedir decisión
steps:
  - { action: comment, with: { body: '@{{task.owner}} ¿seguimos?' } }
`,
      'pipelines/build.yaml': `
id: build
on: [issue.status_changed]
do: [ { function: noop } ]
`,
    })
    const docs = new YamlDefinitionSource({ dir }).read()
    expect(docs.steps?.map(({ doc }) => doc)).toEqual([
      {
        id: 'ask-owner',
        name: 'Pedir decisión',
        steps: [{ action: 'comment', with: { body: '@{{task.owner}} ¿seguimos?' } }],
      },
    ])
    expect(
      yamlSource({ dir, catalogs })
        .list()
        .map((p) => p.id),
    ).toEqual(['build'])
  })

  it('un juego sin pasos no carga, y dice qué archivo', () => {
    const dir = sourceDir({ 'steps/empty.yaml': 'id: empty\nsteps: []\n' })
    expect(() => new YamlDefinitionSource({ dir }).read()).toThrow(/steps\/empty\.yaml/)
  })

  it('sin steps/, la fuente no trae steps', () => {
    const dir = sourceDir({
      'pipelines/build.yaml': 'id: build\non: [x]\ndo: [ { function: noop } ]\n',
    })
    expect(new YamlDefinitionSource({ dir }).read().steps).toBeUndefined()
  })
})
