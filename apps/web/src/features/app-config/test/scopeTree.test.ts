import type { AppRepo, AppScopeSummary } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import { projectName, scopeTree } from '../model/scopeTree'

const project = (number: number, repos: string[]): AppScopeSummary => ({
  kind: 'project',
  id: String(number),
  template: 'desarrollo',
  source_id: `app-1-project-${number}`,
  board: { owner_kind: 'orgs', owner: 'acme', number },
  repos,
  paused: false,
})

const repoScope = (id: number, fullName: string, separated?: string): AppScopeSummary => {
  const [owner = '', repo = ''] = fullName.split('/')
  return {
    kind: 'repo',
    id: String(id),
    template: 'desarrollo',
    source_id: `app-1-repo-${id}`,
    board: { owner, repo },
    repos: [fullName],
    ...(separated ? { separated_from: { kind: 'project' as const, id: separated } } : {}),
    paused: false,
  }
}

const repo = (id: number, fullName: string, flow = false): AppRepo => ({
  id,
  full_name: fullName,
  flow,
})

describe('scopeTree', () => {
  it('cuelga los repos de su proyecto: propio si se separó, si no, sigue al proyecto', () => {
    const web = project(2, ['acme/tienda-web', 'acme/app-movil'])
    const own = repoScope(10, 'acme/tienda-web', '2')
    const tree = scopeTree(
      [web, own],
      [repo(10, 'acme/tienda-web', true), repo(11, 'acme/app-movil', true)],
    )
    expect(tree.projects).toEqual([
      {
        scope: web,
        repos: [
          { fullName: 'acme/tienda-web', scope: own },
          { fullName: 'acme/app-movil', follows: web },
        ],
      },
    ])
    expect(tree.repos).toEqual([])
    expect(tree.idle).toEqual([])
  })

  it('aparte, los repos con flujo propio fuera de un proyecto y los que no tienen flujo', () => {
    const solo = repoScope(20, 'acme/api')
    const tree = scopeTree([solo], [repo(20, 'Acme/API', true), repo(21, 'acme/docs')])
    expect(tree.projects).toEqual([])
    expect(tree.repos).toEqual([{ fullName: 'acme/api', scope: solo }])
    expect(tree.idle).toEqual([repo(21, 'acme/docs')])
  })

  it('nombra el proyecto por su cuenta y número', () => {
    expect(projectName(project(2, []))).toBe('acme #2')
  })
})
