import { GithubClient } from '@ia-flow/github-api'
import { GithubTokenAuth } from '@ia-flow/github-auth'
import { describe, expect, it, vi } from 'vitest'
import { GithubTaskReader, type GithubTaskReaderOptions } from '../GithubTaskReader.js'
import { REVIEW_THREADS } from '../queries.js'
import { stackBlockers } from '../stack.js'

/** El repo de la task, como lo devuelve GitHub (mayúsculas incluidas). */
const REPO = { nameWithOwner: 'O/R' }

/** Un GitHub que responde a cualquier GraphQL con `issue`. */
function readerWith(issue: Record<string, unknown>) {
  const fetchImpl = vi.fn(
    async () => new Response(JSON.stringify({ data: { repository: { issue } } }), { status: 200 }),
  )
  const client = new GithubClient({
    auth: new GithubTokenAuth('t'),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return new GithubTaskReader(client)
}

describe('GithubTaskReader.linkedBranches', () => {
  it('the heads of the open PRs that close the issue first, oldest first, then the linked branches', async () => {
    const reader = readerWith({
      linkedBranches: { nodes: [{ ref: { name: 'feat/linked' } }, { ref: null }] },
      closedByPullRequestsReferences: {
        nodes: [
          {
            number: 3534,
            headRefName: 'feat/crm-fields-in-profiling-prompt',
            createdAt: '2026-10-19T15:56:00Z',
            repository: REPO,
          },
          {
            number: 3522,
            headRefName: 'feat/add-crm-fields-to-profiling-prompt',
            createdAt: '2026-10-16T19:06:00Z',
            repository: REPO,
          },
        ],
      },
    })

    expect(await reader.linkedBranches('o', 'r', 1)).toEqual([
      'feat/add-crm-fields-to-profiling-prompt',
      'feat/crm-fields-in-profiling-prompt',
      'feat/linked',
    ])
  })

  it('an open PR beats the empty branches link_branch linked on earlier re-entries (subscriptions#1775)', async () => {
    const reader = readerWith({
      linkedBranches: {
        nodes: [
          { ref: { name: 'feat/resolve-assignable-stages-weights-pipeline' } },
          { ref: { name: 'feat/resolve-assignable-stages-against-pipeline' } },
        ],
      },
      closedByPullRequestsReferences: {
        nodes: [
          {
            number: 1778,
            state: 'OPEN',
            headRefName: 'feat/core-assignment-motor-resolve-assignable-stages',
            createdAt: '2026-10-06T22:00:00Z',
            repository: REPO,
          },
        ],
      },
    })

    const [branch] = await reader.linkedBranches('o', 'r', 1)
    expect(branch).toBe('feat/core-assignment-motor-resolve-assignable-stages')
  })

  it('a merged PR does not give the task its branch', async () => {
    const reader = readerWith({
      linkedBranches: { nodes: [{ ref: { name: 'feat/linked' } }] },
      closedByPullRequestsReferences: {
        nodes: [{ number: 5, state: 'MERGED', headRefName: 'feat/old', repository: REPO }],
      },
    })

    expect(await reader.linkedBranches('o', 'r', 1)).toEqual(['feat/linked'])
  })

  it('a branch the agent pushed without linking is found through its PR, never from another repo or a fork', async () => {
    const reader = readerWith({
      linkedBranches: { nodes: [] },
      closedByPullRequestsReferences: {
        nodes: [
          { number: 9, headRefName: 'feat/from-a-fork', isCrossRepository: true, repository: REPO },
          { number: 8, headRefName: 'feat/other-repo', repository: { nameWithOwner: 'o/other' } },
          {
            number: 3522,
            headRefName: 'feat/add-crm-fields-to-profiling-prompt',
            repository: REPO,
          },
        ],
      },
    })

    expect(await reader.linkedBranches('o', 'r', 1)).toEqual([
      'feat/add-crm-fields-to-profiling-prompt',
    ])
  })

  it('does not repeat a branch that is linked and also has the PR', async () => {
    const reader = readerWith({
      linkedBranches: { nodes: [{ ref: { name: 'feat/x' } }] },
      closedByPullRequestsReferences: {
        nodes: [{ number: 1, headRefName: 'feat/x', repository: REPO }],
      },
    })

    expect(await reader.linkedBranches('o', 'r', 1)).toEqual(['feat/x'])
  })
})

/** Un GitHub que contesta por ruta: GraphQL con el `repository.issue` de cada número, REST por URL. */
function routedReader(
  closingPr: Record<number, number | undefined>,
  rest: Record<string, unknown>,
) {
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname
    if (path === '/graphql') {
      const { variables } = JSON.parse(String(init?.body)) as { variables: { number: number } }
      const pr = closingPr[variables.number]
      const nodes = pr === undefined ? [] : [{ number: pr, state: 'OPEN' }]
      return new Response(
        JSON.stringify({
          data: { repository: { issue: { closedByPullRequestsReferences: { nodes } } } },
        }),
      )
    }
    const body = rest[path]
    return body === undefined
      ? new Response('{}', { status: 404 })
      : new Response(JSON.stringify(body), { status: 200 })
  })
  const client = new GithubClient({
    auth: new GithubTokenAuth('t'),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return new GithubTaskReader(client)
}

describe('stackBlockers (con GithubTaskReader)', () => {
  it('los blockers abiertos con su PR abierto; los cerrados no cuentan', async () => {
    const reader = routedReader(
      { 1: 10, 2: undefined },
      {
        '/repos/acme/api/pulls/10': {
          number: 10,
          state: 'open',
          html_url: 'https://github.com/acme/api/pull/10',
          head: { ref: 'feat/a', sha: 'abc' },
          base: { ref: 'main' },
        },
      },
    )

    expect(
      await stackBlockers(reader, [
        { state: 'open', html_url: 'https://github.com/acme/api/issues/1' },
        { state: 'open', html_url: 'https://github.com/acme/web/issues/2' },
        { state: 'closed', html_url: 'https://github.com/acme/api/issues/3' },
      ]),
    ).toEqual([
      {
        owner: 'acme',
        repo: 'api',
        number: 1,
        pr: { number: 10, headRef: 'feat/a', baseRef: 'main' },
      },
      { owner: 'acme', repo: 'web', number: 2 },
    ])
  })
})

describe('GithubTaskReader.firstCommit', () => {
  it('el primer commit del PR', async () => {
    const reader = routedReader({}, { '/repos/o/r/pulls/10/commits': [{ sha: 'first' }] })
    expect(await reader.firstCommit('o', 'r', 10)).toBe('first')
  })
})

describe('GithubTaskReader.contains', () => {
  it('ahead o identical: la rama ya trae el commit', async () => {
    const reader = routedReader(
      {},
      {
        '/repos/o/r/compare/abc...feat%2Fb': { status: 'ahead' },
        '/repos/o/r/compare/abc...feat%2Fc': { status: 'diverged' },
      },
    )

    expect(await reader.contains('o', 'r', 'abc', 'feat/b')).toBe(true)
    expect(await reader.contains('o', 'r', 'abc', 'feat/c')).toBe(false)
  })
})

/** Un GitHub cuyo GraphQL contesta `data` y cuyo REST contesta por ruta. */
function graphqlReader(
  data: Record<string, unknown>,
  rest: Record<string, unknown> = {},
  options: GithubTaskReaderOptions = { stacking: true },
) {
  const fetchImpl = vi.fn(async (url: string | URL) => {
    const path = new URL(String(url)).pathname
    if (path === '/graphql') return new Response(JSON.stringify({ data }))
    return new Response(JSON.stringify(rest[path] ?? {}))
  })
  const client = new GithubClient({
    auth: new GithubTokenAuth('t'),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return new GithubTaskReader(client, options)
}

describe('GithubTaskReader.closingIssues — PR apilado', () => {
  const pr = (baseRefName: string, merged = false) => ({
    repository: {
      defaultBranchRef: { name: 'main' },
      pullRequest: {
        body: 'Closes #5',
        baseRefName,
        merged,
        closingIssuesReferences: { nodes: [] },
      },
    },
  })

  it('un PR que no apunta a la default: sus issues salen del Closes del body', async () => {
    expect(await graphqlReader(pr('feat/a')).closingIssues('o', 'r', 20)).toEqual([
      { owner: 'o', repo: 'r', number: 5 },
    ])
  })

  it('un PR apilado ya mergeado en la rama de su base no cerró nada', async () => {
    expect(await graphqlReader(pr('feat/a', true)).closingIssues('o', 'r', 20)).toEqual([])
  })

  it('un PR contra la default sin vínculo no se inventa uno', async () => {
    expect(await graphqlReader(pr('main')).closingIssues('o', 'r', 20)).toEqual([])
  })

  it('sin `stacking` no lee el body: sólo vale lo que GitHub vincula', async () => {
    expect(await graphqlReader(pr('feat/a'), {}, {}).closingIssues('o', 'r', 20)).toEqual([])
  })
})

describe('GithubTaskReader.openPullRequest — PR apilado', () => {
  it('sin PR que cierre el issue, el abierto desde una rama vinculada', async () => {
    const reader = graphqlReader(
      {
        repository: {
          issue: {
            closedByPullRequestsReferences: { nodes: [] },
            linkedBranches: {
              nodes: [
                { ref: { associatedPullRequests: { nodes: [] } } },
                { ref: { associatedPullRequests: { nodes: [{ number: 20 }] } } },
              ],
            },
          },
        },
      },
      {
        '/repos/o/r/pulls/20': {
          number: 20,
          state: 'open',
          html_url: 'https://github.com/o/r/pull/20',
          head: { ref: 'feat/b', sha: 'def' },
          base: { ref: 'feat/a' },
        },
      },
    )

    expect(await reader.openPullRequest({ owner: 'o', repo: 'r', number: 5 })).toMatchObject({
      number: 20,
      headRef: 'feat/b',
      baseRef: 'feat/a',
    })
  })

  it('sin `stacking` la rama vinculada no cuenta: sin PR que cierre el issue, no hay PR', async () => {
    const reader = graphqlReader(
      {
        repository: {
          issue: {
            closedByPullRequestsReferences: { nodes: [] },
            linkedBranches: {
              nodes: [{ ref: { associatedPullRequests: { nodes: [{ number: 20 }] } } }],
            },
          },
        },
      },
      {},
      {},
    )
    expect(await reader.openPullRequest({ owner: 'o', repo: 'r', number: 5 })).toBeUndefined()
  })
})

/** Un GitHub REST que contesta según la URL. */
function restReader(route: (url: string) => unknown) {
  const urls: string[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    return new Response(JSON.stringify(route(url)), { status: 200 })
  })
  const client = new GithubClient({
    auth: new GithubTokenAuth('t'),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return { reader: new GithubTaskReader(client), urls }
}

describe('GithubTaskReader.pullFiles', () => {
  it('pagina de a 100 y para en la primera página incompleta', async () => {
    const page = (n: number, size: number) =>
      Array.from({ length: size }, (_, i) => ({ filename: `p${n}/f${i}.ts` }))
    const { reader, urls } = restReader((url) =>
      new URL(url).searchParams.get('page') === '1' ? page(1, 100) : page(2, 3),
    )
    const files = await reader.pullFiles('o', 'r', 7)
    expect(files).toHaveLength(103)
    expect(files[100]).toBe('p2/f0.ts')
    expect(urls.map((u) => new URL(u).search)).toEqual([
      '?per_page=100&page=1',
      '?per_page=100&page=2',
    ])
  })
})

describe('GithubTaskReader.issueBody', () => {
  it('trae el body, y vacío si GitHub manda null', async () => {
    expect(await restReader(() => ({ body: 'prd' })).reader.issueBody('o', 'r', 7)).toBe('prd')
    expect(await restReader(() => ({ body: null })).reader.issueBody('o', 'r', 7)).toBe('')
  })
})

describe('GithubTaskReader.canWrite (T229)', () => {
  /** GitHub con el permiso de cada login en o/r; uno que no está, 404 (no es colaborador). */
  function readerWithPermissions(permissions: Record<string, string>, failWith?: number) {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      if (failWith) return new Response('{}', { status: failWith })
      const login = /\/repos\/o\/r\/collaborators\/([^/]+)\/permission$/.exec(
        new URL(String(input)).pathname,
      )?.[1]
      const permission = login === undefined ? undefined : permissions[decodeURIComponent(login)]
      return permission === undefined
        ? new Response('{}', { status: 404 })
        : new Response(JSON.stringify({ permission }), { status: 200 })
    })
    const client = new GithubClient({
      auth: new GithubTokenAuth('t'),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    return new GithubTaskReader(client)
  }

  it('write, maintain and admin can write; read and triage cannot; a stranger (404) cannot', async () => {
    const reader = readerWithPermissions({
      admin: 'admin',
      maintainer: 'maintain',
      dev: 'write',
      triager: 'triage',
      viewer: 'read',
    })
    const can = async (login: string) => reader.canWrite('o', 'r', login)
    expect(await Promise.all(['admin', 'maintainer', 'dev'].map(can))).toEqual([true, true, true])
    expect(await Promise.all(['triager', 'viewer', 'stranger'].map(can))).toEqual([
      false,
      false,
      false,
    ])
  })

  it('another error is not a no: it propagates', async () => {
    await expect(readerWithPermissions({}, 500).canWrite('o', 'r', 'dev')).rejects.toThrow()
  })
})

describe('GithubTaskReader.context · checks requeridos por la protección de la rama', () => {
  const route = (protection: () => unknown) => (url: string) => {
    if (url.endsWith('/graphql')) return { data: {} }
    if (url.includes('/protection/required_status_checks')) return protection()
    if (/\/pulls\/9$/.test(url)) {
      return {
        number: 9,
        state: 'open',
        html_url: 'u',
        head: { sha: 'abc', ref: 'feat' },
        base: { ref: 'trunk' },
      }
    }
    if (url.includes('/check-runs')) return { check_runs: [] }
    if (url.endsWith('/status')) return { statuses: [] }
    if (url.includes('/actions/runs')) return { workflow_runs: [] }
    if (/\/issues\/7$/.test(url)) return { title: 't', html_url: 'u', labels: [] }
    return []
  }
  const task = { owner: 'o', repo: 'r', number: 7, pr: 9 }

  it('lee los contextos de la base del PR, y con un solo GET por rama (cache)', async () => {
    const { reader, urls } = restReader(
      route(() => ({ contexts: ['ci'], checks: [{ context: 'lint' }, { context: 'ci' }] })),
    )
    expect((await reader.context(task)).requiredChecks).toEqual(['ci', 'lint'])
    expect((await reader.context(task)).requiredChecks).toEqual(['ci', 'lint'])
    expect(urls.filter((url) => url.includes('/protection/'))).toEqual([
      'https://api.github.com/repos/o/r/branches/trunk/protection/required_status_checks',
    ])
  })

  it('los hilos del PR: el total que dice GitHub y el tipo de cuenta de cada autor', async () => {
    const node = {
      id: 'T1',
      isResolved: false,
      path: 'a.ts',
      line: 1,
      comments: {
        nodes: [
          {
            body: 'b',
            createdAt: '2026-12-01T00:00:00Z',
            author: { login: 'ci-app', type: 'Bot' },
            pullRequestReview: { databaseId: 501 },
          },
        ],
      },
    }
    const threads = {
      data: { repository: { pullRequest: { reviewThreads: { totalCount: 42, nodes: [node] } } } },
    }
    const base = route(() => ({}))
    const { reader } = restReader((url) => (url.endsWith('/graphql') ? threads : base(url)))
    const context = await reader.context(task)
    expect(context.threadsTotal).toBe(42)
    expect(context.threads?.[0]?.comments?.nodes?.[0]).toMatchObject({
      author: { login: 'ci-app', type: 'Bot' },
      pullRequestReview: { databaseId: 501 },
    })
    // Lo que el query pide para eso: el total, el tipo de cuenta y el review de cada comentario.
    for (const part of ['totalCount', 'type: __typename', 'pullRequestReview { databaseId }']) {
      expect(REVIEW_THREADS).toContain(part)
    }
  })

  it('sin totalCount, threadsTotal no viaja', async () => {
    const { reader } = restReader(route(() => ({})))
    expect(await reader.context(task)).not.toHaveProperty('threadsTotal')
  })

  it('sin protección o sin permiso es [] y no rompe la lectura', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/protection/')) return new Response('{}', { status: 404 })
      return new Response(JSON.stringify(route(() => ({}))(url)), { status: 200 })
    })
    const client = new GithubClient({
      auth: new GithubTokenAuth('t'),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect((await new GithubTaskReader(client).context(task)).requiredChecks).toEqual([])
  })
})
