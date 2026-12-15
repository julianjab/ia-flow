import { describe, expect, it } from 'bun:test'
import { SourceBuilder } from '@ia-flow/agent-engine-definitions'
import { openAppStore } from '../storage/SqliteAppScopes.js'
import { writeScope } from './seedScope.js'

describe('writeScope (T186)', () => {
  it('seeds the named conditions and policies of the files of a source, one per row', () => {
    const app = openAppStore(':memory:')
    try {
      writeScope(app.definitions, {
        id: 'app-42-repo-1',
        source: { path: 'source.yaml', doc: {} },
        agents: [],
        pipelines: [
          {
            path: 'pipelines/refine.yaml',
            doc: {
              id: 'refine',
              on: ['x'],
              when: [{ not: { ref: 'epic' } }],
              policy: 'calm',
              do: [{ function: 'noop' }],
            },
          },
        ],
        conditions: [
          {
            path: 'conditions/task.yaml',
            doc: { conditions: { epic: { field: 'item.type', op: 'eq', value: 'functional' } } },
          },
        ],
        policies: [{ path: 'policies.yaml', doc: { policies: { calm: { ifRunning: 'wait' } } } }],
      })
      const docs = app.definitions.source('app-42-repo-1').read()
      expect(docs.conditions?.map(({ path }) => path)).toEqual([
        'sqlite:app-42-repo-1/condition/epic',
      ])
      expect(docs.policies?.map(({ path }) => path)).toEqual(['sqlite:app-42-repo-1/policy/calm'])
      const [built] = new SourceBuilder({ functions: { noop: () => undefined } }).build(docs).list()
      expect(built?.ifRunning).toBe('wait')
    } finally {
      app.close()
    }
  })
})
