import { describe, expect, it } from 'bun:test'
import type { GithubClient } from '@ia-flow/github-api'
import { ProjectRegistry } from '../config/ProjectRegistry.js'
import type { ProjectConfig } from '../config/RunnerConfig.js'
import { createBoards } from './createBoards.js'

const github = {} as GithubClient

describe('createBoards', () => {
  it('builds each project its own kind of board', () => {
    const projects = [
      {
        id: 'org',
        boardKind: 'projects-v2',
        board: { owner: 'acme', number: 119, ownerKind: 'orgs' },
        repos: [],
      },
      {
        id: 'repo',
        boardKind: 'issues',
        board: { owner: 'julianjab', number: 0 },
        issuesBoard: { statuses: ['Todo', 'Build'] },
        repos: [{ name: 'ia-flow', githubOwner: 'julianjab', githubRepo: 'ia-flow' }],
      },
      {
        id: 'native',
        boardKind: 'issue-status',
        board: { owner: 'acme', number: 0 },
        issuesBoard: { statuses: ['Todo', 'Done'], statusMap: { Todo: 'Todo', Done: 'Done' } },
        repos: [{ name: 'app', githubOwner: 'acme', githubRepo: 'app' }],
      },
    ] as unknown as ProjectConfig[]
    const boards = createBoards(new ProjectRegistry(projects), github)
    expect(boards.of('org').kind).toBe('projects-v2')
    expect(boards.of('repo').kind).toBe('issues')
    expect(boards.of('native').kind).toBe('issue-status')
    // Sólo el de issues trae su propio intake: el de un Project v2 es el default del intake.
    expect(boards.of('org').intake).toBeUndefined()
    expect(boards.of('repo').intake).toBeDefined()
  })

  it('sigue al registro: un proyecto que entra tiene board y uno que sale lo pierde', () => {
    const project = (id: string) =>
      ({
        id,
        boardKind: 'projects-v2',
        board: { owner: 'acme', number: 1, ownerKind: 'orgs' },
        repos: [],
      }) as unknown as ProjectConfig
    const registry = new ProjectRegistry([project('a')])
    const boards = createBoards(registry, github)
    registry.add(project('b'))
    expect(boards.of('b').kind).toBe('projects-v2')
    expect(registry.remove('a')).toBe(true)
    expect(() => boards.of('a')).toThrow('no tiene board')
    expect(boards.all().map((board) => board.projectId)).toEqual(['b'])
  })
})
