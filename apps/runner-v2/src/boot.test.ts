import { describe, expect, it } from 'bun:test'
import { routesDeprecation } from './boot.js'

describe('routesDeprecation', () => {
  it('one line for the whole config: how many places, the first three relative to its folder', () => {
    const line = routesDeprecation(
      [
        '/conf/projects/p/agents/a.yaml: routes',
        '/conf/projects/p/agents/b.yaml: routes',
        '/conf/projects/p/agents/c.yaml: routes',
        '/conf/projects/p/pipelines/x.yaml: routes.a.routes.done (en v3, outcomes.a.done)',
      ],
      '/conf',
    )
    expect(line).toBe(
      'la config usa la forma vieja routes en 4 lugar(es) (projects/p/agents/a.yaml: routes; projects/p/agents/b.yaml: routes; projects/p/agents/c.yaml: routes; y 1 más) — las salidas van en exits y la pipeline las reclama en outcomes',
    )
  })

  it('a config already in exits gets no line', () => {
    expect(routesDeprecation([], '/conf')).toBeUndefined()
  })
})
