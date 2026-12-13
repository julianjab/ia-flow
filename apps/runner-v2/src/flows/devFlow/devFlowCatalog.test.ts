import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import type { ProjectConfig } from '../../config/RunnerConfig.js'
import { SqliteDevFlow } from '../../storage/SqliteDevFlow.js'
import { bindDevFlowCatalog, devFlowRepos } from './devFlowCatalog.js'

const store = () => new SqliteDevFlow(new Database(':memory:'))
const project = (id: string, catalog?: 'dev-flow') =>
  ({ id, repos: [], ...(catalog ? { catalog } : {}) }) as unknown as ProjectConfig

describe('devFlowRepos', () => {
  it('lists the repos turned on, with their notes as the prompt', () => {
    const flow = store()
    flow.set(1, 'acme/api', { enabled: true, notes: '  make test \n' })
    flow.set(1, 'acme/web', { enabled: true })
    flow.set(1, 'acme/docs', { enabled: false, notes: 'nada' })
    flow.set(2, 'otra/api', { enabled: true })
    expect(devFlowRepos(flow, 1, 'desarrollo')).toEqual([
      {
        name: 'api',
        githubOwner: 'acme',
        githubRepo: 'api',
        prompt: 'make test',
        projectId: 'desarrollo',
      },
      { name: 'web', githubOwner: 'acme', githubRepo: 'web', projectId: 'desarrollo' },
    ])
  })

  it('lists none while everything is paused', () => {
    const flow = store()
    flow.set(1, 'acme/api', { enabled: true })
    flow.setPaused(1, true)
    expect(devFlowRepos(flow, 1, 'desarrollo')).toEqual([])
  })
})

describe('bindDevFlowCatalog', () => {
  it('makes the repos of a dev-flow project follow the table, and leaves the others alone', () => {
    const flow = store()
    const dev = project('desarrollo', 'dev-flow')
    const fixed = project('fijo')
    expect(bindDevFlowCatalog([dev, fixed], flow, 1)).toEqual([dev])
    expect(dev.repos).toEqual([])

    flow.set(1, 'acme/api', { enabled: true })
    expect(dev.repos.map((repo) => `${repo.githubOwner}/${repo.githubRepo}`)).toEqual(['acme/api'])
    flow.set(1, 'acme/api', { enabled: false })
    expect(dev.repos).toEqual([])
    expect(fixed.repos).toEqual([])
  })
})
