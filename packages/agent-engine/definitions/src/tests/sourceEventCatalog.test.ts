import { describe, expect, it } from 'vitest'
import { EventCatalog } from '../EventCatalog.js'
import { sourceEventCatalog } from '../sourceEvents.js'

const agents = [
  { path: 'mem:agents/reviewer', doc: { id: 'reviewer', prompt: 'p', exits: { approved: {} } } },
] as never

describe('sourceEventCatalog', () => {
  it('suma al de la app los del engine y los de la fuente, con extends y open', () => {
    const catalog = sourceEventCatalog(
      {
        agents,
        pipelines: [],
        events: [
          {
            path: 'mem:events/deploy',
            doc: { id: 'deploy', extends: 'build', fields: { env: 'string' } },
          },
          { path: 'mem:events/raw', doc: { id: 'raw', open: true } },
        ],
      },
      { events: new EventCatalog([{ type: 'build', fields: [{ path: 'sha', type: 'string' }] }]) },
    )
    expect(catalog?.types().sort()).toEqual(
      [
        'agent.reviewer.approved',
        'agent.reviewer.failed',
        'agent.reviewer.interrupted',
        'build',
        'deploy',
        'raw',
      ].sort(),
    )
    expect(catalog?.get('deploy')?.fields.map((f) => f.path)).toEqual(['sha', 'env'])
    expect(catalog?.get('raw')?.open).toBe(true)
  })

  it('sin catálogo de la app ni eventos propios, no hay catálogo', () => {
    expect(sourceEventCatalog({ agents, pipelines: [] })).toBeUndefined()
  })

  it('un extends a un evento que no está tira', () => {
    expect(() =>
      sourceEventCatalog({
        agents,
        pipelines: [],
        events: [{ path: 'mem:events/x', doc: { id: 'x', extends: 'nope' } }],
      }),
    ).toThrow(/extiende "nope"/)
  })
})
