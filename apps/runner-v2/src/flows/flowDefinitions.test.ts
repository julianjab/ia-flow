import { describe, expect, it } from 'bun:test'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { FlowInput } from '@ia-flow/shared'
import { readCards } from './cards/readCards.js'
import { buildFlowCatalog } from './flowCatalog.js'
import { flowDefinitions, flowProblems, writesOf } from './flowDefinitions.js'
import { ANY_ACTION_CATALOGS, type Definitions } from './loadDefinitions.js'

const catalog = buildFlowCatalog({ repos: ['o/api'], projects: [] })

const dev: AgentDoc = {
  id: 'dev',
  provider: 'anthropic-api',
  prompt: 'Construí.',
  routes: { done: { to: { action: 'update_issue', with: { status: 'Review' } } } },
}
const build: PipelineDoc = {
  id: 'build',
  on: ['issue.status_changed'],
  when: [{ field: 'item.status', op: 'eq', value: 'Build' }],
  do: [{ agent: 'dev' }],
}
/** Una pieza que no entra como tarjeta: corre una acción. */
const sweep: PipelineDoc = {
  id: 'sweep',
  on: ['issue.status_changed'],
  do: [{ action: 'post_comment', with: { body: 'hola' } }, { agent: 'dev' }],
}

const base: Definitions = {
  agents: [{ path: '/cfg/agents/dev.yaml', doc: dev }],
  pipelines: [
    { path: '/cfg/pipelines/build.yaml', doc: build },
    { path: '/cfg/pipelines/sweep.yaml', doc: sweep },
  ],
}

const flow = (): FlowInput => ({
  name: 'Config',
  paused: false,
  repos: ['o/api'],
  source: { kind: 'project', owner: 'o', number: 1 },
  template: 'basic',
  board: readCards([dev], [build, sweep], writesOf(catalog)),
})

describe('flowDefinitions', () => {
  it('writes the cards compiled and keeps what was left by hand as it is in the config', () => {
    const input = flow()
    expect(input.board.manual.map((piece) => piece.id)).toEqual(['sweep'])
    const definitions = flowDefinitions(input, base, writesOf(catalog))
    // Lo compilado vuelve al archivo de donde se leyó.
    expect(definitions.pipelines.map((located) => located.path)).toEqual([
      '/cfg/pipelines/build.yaml',
      '/cfg/pipelines/sweep.yaml',
    ])
    expect(definitions.pipelines[1]?.doc).toBe(sweep)
    expect(flowProblems(input, { base, catalog, catalogs: ANY_ACTION_CATALOGS })).toEqual([])
  })

  it('says when a piece left by hand is no longer in the config', () => {
    const problems = flowProblems(flow(), {
      base: { ...base, pipelines: base.pipelines.slice(0, 1) },
      catalog,
      catalogs: ANY_ACTION_CATALOGS,
    })
    expect(problems).toEqual(['Lo hecho a mano (pipeline sweep) ya no está en la config'])
  })

  it('says why the runner would not load it', () => {
    const input = flow()
    const [agent] = input.board.agents
    input.board.agents = [{ ...agent, where: {} } as (typeof input.board.agents)[number]]
    const problems = flowProblems(input, { base, catalog, catalogs: ANY_ACTION_CATALOGS })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('El runner no la cargaría')
    expect(problems[0]).toContain('provider')
    expect(
      flowProblems(
        { ...input, provider: 'anthropic-api' },
        { base, catalog, catalogs: ANY_ACTION_CATALOGS },
      ),
    ).toEqual([])
  })
})
