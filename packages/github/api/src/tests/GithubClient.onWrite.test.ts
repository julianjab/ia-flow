import type { GithubAuth } from '@ia-flow/github-auth'
import { describe, expect, it, vi } from 'vitest'
import { GithubClient } from '../GithubClient.js'
import type { GithubWrite } from '../index.js'

const auth = (): GithubAuth => ({ getToken: async () => 'ghs_x' })

function client(status: number, body = '{}') {
  const writes: GithubWrite[] = []
  const github = new GithubClient({
    auth: auth(),
    fetchImpl: (async () => new Response(body, { status })) as unknown as typeof fetch,
    retry: { maxRetries: 0 },
    onWrite: (write) => writes.push(write),
  })
  return { github, writes }
}

describe('GithubClient onWrite', () => {
  it('reports a REST write GitHub accepted, with its method and path', async () => {
    const { github, writes } = client(201)
    await github.requestJson('/repos/o/r/issues/2/comments', { method: 'POST', body: '{}' })
    expect(writes).toEqual([{ method: 'POST', path: '/repos/o/r/issues/2/comments' }])
  })

  it('reports a mutation with its variables; a query is a read and is not reported', async () => {
    const { github, writes } = client(200, JSON.stringify({ data: { ok: true } }))
    await github.graphql('query { viewer { login } }')
    await github.graphql('mutation($itemId: ID!) { x }', { itemId: 'PVTI_1' })
    expect(writes).toEqual([{ method: 'POST', path: '/graphql', variables: { itemId: 'PVTI_1' } }])
  })

  it('does not report reads or writes GitHub rejected', async () => {
    const ok = client(200)
    await ok.github.request('/repos/o/r/issues/2')
    expect(ok.writes).toEqual([])

    const rejected = client(422)
    await expect(
      rejected.github.requestJson('/repos/o/r/issues/2/labels', { method: 'POST', body: '{}' }),
    ).rejects.toThrow()
    expect(rejected.writes).toEqual([])
  })

  it('a listener that throws does not break the write', async () => {
    const github = new GithubClient({
      auth: auth(),
      fetchImpl: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
      onWrite: vi.fn(() => {
        throw new Error('registro roto')
      }),
    })
    await expect(
      github.requestJson('/repos/o/r/issues/2', { method: 'PATCH', body: '{}' }),
    ).resolves.toEqual({})
  })
})
