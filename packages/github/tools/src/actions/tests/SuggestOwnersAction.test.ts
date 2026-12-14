import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { GithubClient } from '@ia-flow/github-api'
import { GithubTokenAuth } from '@ia-flow/github-auth'
import { describe, expect, it, vi } from 'vitest'
import { SuggestOwnersAction } from '../index.js'

const ctx: PipelineExecutionContext = {
  event: createEvent('slack.request', {}),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'intake',
}

const project = (client: GithubClient) => ({
  client,
  board: { owner: 'acme', number: 1 },
  repos: [{ name: 'tienda-web' }],
})

interface Fake {
  /** El CODEOWNERS por ubicación; las que no están responden 404. */
  codeowners?: Record<string, string>
  /** Los rangos de blame por archivo; una ruta sin entrada responde un `errors` de GraphQL. */
  blame?: Record<string, Array<[number, number, string | null]>>
  commits?: Record<string, Array<{ login: string; type?: string } | null>>
  graphqlStatus?: number
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })

/** Lo que responde GraphQL al blame de `path`: los rangos de `fake.blame` o un `errors`. */
function blameResponse(fake: Fake, path: string) {
  const ranges = fake.blame?.[path]
  if (!ranges) return { errors: [{ message: 'Could not resolve to a Blob' }] }
  const blame = {
    ranges: ranges.map(([startingLine, endingLine, login]) => ({
      startingLine,
      endingLine,
      commit: { author: { user: login ? { login } : null } },
    })),
  }
  return { data: { repository: { defaultBranchRef: { target: { blame } } } } }
}

function fakeGithub(fake: Fake) {
  const urls: string[] = []
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    urls.push(url)
    const { pathname, searchParams } = new URL(url)
    if (pathname === '/graphql') {
      if (fake.graphqlStatus) return new Response('boom', { status: fake.graphqlStatus })
      return json(blameResponse(fake, JSON.parse(init.body as string).variables.path))
    }
    const contents = pathname.match(/^\/repos\/acme\/tienda-web\/contents\/(.+)$/)
    if (contents) {
      const text = fake.codeowners?.[contents[1] as string]
      return text === undefined ? new Response('{}', { status: 404 }) : new Response(text)
    }
    if (pathname === '/repos/acme/tienda-web/commits') {
      const list = fake.commits?.[searchParams.get('path') ?? ''] ?? []
      return json(list.map((author) => ({ author })))
    }
    return new Response('{}', { status: 500 })
  })
  const client = new GithubClient({
    auth: new GithubTokenAuth('t'),
    fetchImpl: fetchImpl as unknown as typeof fetch,
    retry: { maxRetries: 0 },
  })
  return { client, urls }
}

const run = async (client: GithubClient, input: Record<string, unknown>) =>
  JSON.parse(String(await new SuggestOwnersAction(project(client)).run(ctx, input)))

describe('SuggestOwnersAction', () => {
  it('ranks CODEOWNERS by the rule that wins, with blame and recent commits behind', async () => {
    const { client, urls } = fakeGithub({
      codeowners: {
        CODEOWNERS: '* @acme/core\nsrc/checkout/ @ana @acme/pagos\n',
      },
      blame: {
        'src/checkout/Cart.vue': [
          [1, 30, 'beto'],
          [31, 40, 'ana'],
          [41, 50, null],
        ],
      },
      commits: {
        'src/checkout/steps': [{ login: 'carla' }, { login: 'carla' }, { login: 'renovate[bot]' }],
      },
    })

    const out = await run(client, {
      repo: 'tienda-web',
      paths: ['/src/checkout/Cart.vue', 'src/checkout/steps/'],
    })

    expect(out.repo).toBe('acme/tienda-web')
    expect(out.codeowners).toBe(true)
    expect(out.owners.map((o: { login: string }) => o.login)).toEqual([
      'ana',
      'acme/pagos',
      'carla',
      'beto',
    ])
    expect(out.owners[0].why).toEqual([
      'CODEOWNERS (src/checkout/): 2 de 2 rutas',
      'blame: 25% de src/checkout/Cart.vue',
    ])
    expect(out.owners[2].why).toEqual(['commits recientes: 100% de src/checkout/steps'])
    // `.github/CODEOWNERS` se busca primero; la carpeta cae a los commits tras el error de blame.
    expect(urls[0]).toContain('/contents/.github/CODEOWNERS')
    expect(
      urls.some((url) => url.includes('commits?path=src%2Fcheckout%2Fsteps&per_page=30')),
    ).toBe(true)
  })

  it('suggests authors alone when the repo has no CODEOWNERS', async () => {
    const { client } = fakeGithub({ blame: { 'README.md': [[1, 10, 'dani']] } })

    const out = await run(client, { repo: 'tienda-web', paths: ['README.md'], limit: 2 })

    expect(out.codeowners).toBe(false)
    expect(out.owners).toEqual([{ login: 'dani', kind: 'user', why: ['blame: 100% de README.md'] }])
  })

  it('only works on repos of the project catalog', async () => {
    const { client } = fakeGithub({})
    await expect(run(client, { repo: 'otro', paths: ['a.ts'] })).rejects.toThrow(
      /no está en el catálogo/,
    )
  })

  it('rejects paths that climb out of the repo', async () => {
    const { client } = fakeGithub({})
    await expect(run(client, { repo: 'tienda-web', paths: ['src/../../x'] })).rejects.toThrow(
      /\.\./,
    )
  })

  it('does not hide a GitHub API failure behind the commits fallback', async () => {
    const { client } = fakeGithub({ graphqlStatus: 502 })
    await expect(run(client, { repo: 'tienda-web', paths: ['a.ts'] })).rejects.toThrow(/502/)
  })
})
