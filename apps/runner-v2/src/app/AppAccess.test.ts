import { describe, expect, it } from 'bun:test'
import type { ApiRequest } from '../http/ApiRouter.js'
import { AppAccess, canAdmin } from './AppAccess.js'
import type { GithubInstallation, GithubUserPort } from './GithubUserApi.js'
import { TokenRejectedError } from './GithubUserApi.js'

const USER = { login: 'someone', type: 'User' } as const
const ORG = { login: 'acme', type: 'Organization' } as const

/** Un GitHub falso a nivel del puerto, que cuenta las preguntas. */
function fakeGithub(installations: GithubInstallation[], admins: string[] = []) {
  const calls: string[] = []
  const github: GithubUserPort = {
    exchangeCode: async () => {
      throw new Error('no se usa')
    },
    user: async (token) => {
      calls.push('user')
      if (token !== 'ok') throw new TokenRejectedError('401')
      return { login: 'someone' }
    },
    installations: async () => {
      calls.push('installations')
      return installations
    },
    isOrgAdmin: async (_token, org) => {
      calls.push(`org:${org}`)
      return admins.includes(org)
    },
    repos: async () => [],
  }
  return { calls, github }
}

const request = (headers: Record<string, string>, operator = false): ApiRequest =>
  ({
    header: (name: string) => headers[name.toLowerCase()],
    operator,
  }) as unknown as ApiRequest

const statusOf = async (promise: Promise<unknown>) =>
  promise.then(
    () => 200,
    (error: { status?: number }) => error.status,
  )

describe('canAdmin', () => {
  it('a User installation is admin only for its own account', () => {
    expect(canAdmin(USER, 'someone', false)).toBe(true)
    expect(canAdmin(USER, 'SomeOne', false)).toBe(true)
    expect(canAdmin(USER, 'other', true)).toBe(false)
  })

  it('an Organization installation is admin when the person is an org admin', () => {
    expect(canAdmin(ORG, 'someone', true)).toBe(true)
    expect(canAdmin(ORG, 'someone', false)).toBe(false)
  })
})

describe('AppAccess', () => {
  it('computes can_admin per installation, asking once per org', async () => {
    const { calls, github } = fakeGithub(
      [
        { id: 1, account: USER },
        { id: 2, account: ORG },
        { id: 3, account: ORG },
        { id: 4, account: { login: 'beta', type: 'Organization' } },
      ],
      ['acme'],
    )
    const access = new AppAccess({ github })
    const { installations } = await access.session('ok')
    expect(installations.map((i) => [i.id, i.canAdmin])).toEqual([
      [1, true],
      [2, true],
      [3, true],
      [4, false],
    ])
    expect(calls.filter((call) => call.startsWith('org:')).sort()).toEqual(['org:acme', 'org:beta'])
  })

  it('with a slug, keeps only the installations of this App', async () => {
    const { github } = fakeGithub([
      { id: 1, account: USER, appSlug: 'ia-flow' },
      { id: 2, account: USER, appSlug: 'otra' },
    ])
    const access = new AppAccess({ github, slug: 'ia-flow' })
    expect((await access.session('ok')).installations.map((i) => i.id)).toEqual([1])
  })

  it('caches per token for the TTL, without timers', async () => {
    let now = 0
    const { calls, github } = fakeGithub([{ id: 1, account: USER }])
    const access = new AppAccess({ github, ttlMs: 60_000, now: () => now })
    await access.session('ok')
    await access.session('ok')
    expect(calls).toEqual(['user', 'installations'])
    now = 60_000
    await access.session('ok')
    expect(calls).toEqual(['user', 'installations', 'user', 'installations'])
  })

  it('a rejected token is 401 and is not cached', async () => {
    const { calls, github } = fakeGithub([])
    const access = new AppAccess({ github })
    expect(await statusOf(access.session('malo'))).toBe(401)
    expect(await statusOf(access.session('malo'))).toBe(401)
    expect(calls.filter((call) => call === 'user').length).toBe(2)
  })

  it('authorize: operator always, 401 without token, 404 not visible, 403 not admin', async () => {
    const { github } = fakeGithub([
      { id: 1, account: USER },
      { id: 2, account: ORG },
    ])
    const access = new AppAccess({ github })
    const person = request({ 'x-github-token': 'ok' })
    expect(await statusOf(access.authorize(request({}, true), 99, 'admin'))).toBe(200)
    expect(await statusOf(access.authorize(request({}), 1, 'read'))).toBe(401)
    expect(await statusOf(access.authorize(person, 99, 'read'))).toBe(404)
    expect(await statusOf(access.authorize(person, 2, 'read'))).toBe(200)
    expect(await statusOf(access.authorize(person, 2, 'admin'))).toBe(403)
    expect(await access.authorize(person, 1, 'admin')).toMatchObject({
      kind: 'person',
      user: { login: 'someone' },
      installation: { id: 1, canAdmin: true },
    })
  })
})
