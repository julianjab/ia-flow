import { describe, expect, it } from 'vitest'
import { sourceDir, yamlSource } from './fixtures.js'

const catalogs = { functions: { noop: () => undefined } }

describe('policies/: políticas con nombre en YAML', () => {
  it('una pipeline nombra en policy las de policies/, y lo suelto pisa', () => {
    const dir = sourceDir({
      'policies/lanes.yaml': `
policies:
  lane: { ifRunning: interrupt, ifQueued: keep }
`,
      'pipelines/build.yaml': `
id: build
on: [issue.status_changed]
policy: lane
ifQueued: replace
do: [ { function: noop } ]
`,
    })
    const [pipeline] = yamlSource({ dir, catalogs }).list()

    expect(pipeline?.ifRunning).toBe('interrupt')
    expect(pipeline?.ifQueued).toBe('replace')
  })

  it('un id repetido entre archivos rompe la carga', () => {
    const dir = sourceDir({
      'policies/a.yaml': 'policies:\n  lane: { ifRunning: wait }\n',
      'policies/b.yaml': 'policies:\n  lane: { ifRunning: skip }\n',
      'pipelines/build.yaml': 'id: build\non: [x]\npolicy: lane\ndo: [ { function: noop } ]\n',
    })
    expect(() => yamlSource({ dir, catalogs }).list()).toThrow(/la política "lane" ya está/)
  })
})
