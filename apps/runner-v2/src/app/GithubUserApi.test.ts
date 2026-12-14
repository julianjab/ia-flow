import { describe, expect, it } from 'bun:test'
import {
  CodeRejectedError,
  GithubUserApi,
  isActiveAdmin,
  TokenRejectedError,
} from './GithubUserApi.js'

type Handler = (url: URL, init?: RequestInit) => Response

/** Un GitHub falso: anota cada request y responde con `handler`. */
function fakeFetch(handler: Handler) {
  const calls: Array<{ url: URL; init?: RequestInit }> = []
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    calls.push({ url, ...(init ? { init } : {}) })
    return handler(url, init)
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const LOGIN = { clientId: 'Iv1.app', clientSecret: 'shh' }

describe('GithubUserApi', () => {
  it('exchanges a code with the client id and secret, without the refresh token', async () => {
    const { calls, fetchImpl } = fakeFetch(() =>
      json({
        access_token: 'ghu_x',
        token_type: 'bearer',
        scope: '',
        refresh_token: 'ghr_y',
        expires_in: 28800,
      }),
    )
    const token = await new GithubUserApi({ login: LOGIN, fetchImpl }).exchangeCode('c0de')
    expect(token).toEqual({ accessToken: 'ghu_x', tokenType: 'bearer', scope: '' })
    expect(calls[0]?.url.href).toBe('https://github.com/login/oauth/access_token')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(new Headers(calls[0]?.init?.headers).get('accept')).toBe('application/json')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      client_id: 'Iv1.app',
      client_secret: 'shh',
      code: 'c0de',
    })
  })

  it('a rejected code is a CodeRejectedError', async () => {
    const { fetchImpl } = fakeFetch(() =>
      json({ error: 'bad_verification_code', error_description: 'The code is incorrect' }),
    )
    const api = new GithubUserApi({ login: LOGIN, fetchImpl })
    await expect(api.exchangeCode('viejo')).rejects.toBeInstanceOf(CodeRejectedError)
  })

  it('without login config it cannot exchange', async () => {
    const { calls, fetchImpl } = fakeFetch(() => json({}))
    await expect(new GithubUserApi({ fetchImpl }).exchangeCode('c')).rejects.toThrow(/login/)
    expect(calls).toEqual([])
  })

  it('reads the user, and a 401 is a TokenRejectedError', async () => {
    const { calls, fetchImpl } = fakeFetch((_url, init) =>
      new Headers(init?.headers).get('authorization') === 'Bearer ok'
        ? json({ login: 'someone' })
        : json({ message: 'Bad credentials' }, 401),
    )
    const api = new GithubUserApi({ fetchImpl })
    expect(await api.user('ok')).toEqual({ login: 'someone' })
    expect(calls[0]?.url.href).toBe('https://api.github.com/user')
    await expect(api.user('malo')).rejects.toBeInstanceOf(TokenRejectedError)
  })

  it('pages through the installations', async () => {
    const all = Array.from({ length: 130 }, (_, i) => ({
      id: i + 1,
      account: { login: `acme-${i}`, type: i === 0 ? 'User' : 'Organization' },
      app_slug: 'ia-flow',
    }))
    const { calls, fetchImpl } = fakeFetch((url) => {
      const page = Number(url.searchParams.get('page'))
      const per = Number(url.searchParams.get('per_page'))
      return json({
        total_count: all.length,
        installations: all.slice((page - 1) * per, page * per),
      })
    })
    const installations = await new GithubUserApi({ fetchImpl }).installations('t')
    expect(installations.length).toBe(130)
    expect(installations[0]).toEqual({
      id: 1,
      account: { login: 'acme-0', type: 'User' },
      appSlug: 'ia-flow',
    })
    expect(calls.map((call) => call.url.pathname + call.url.search)).toEqual([
      '/user/installations?per_page=100&page=1',
      '/user/installations?per_page=100&page=2',
    ])
  })

  it('pages through the repos of an installation', async () => {
    const { calls, fetchImpl } = fakeFetch(() =>
      json({ total_count: 1, repositories: [{ id: 1001, full_name: 'acme/demo' }] }),
    )
    expect(await new GithubUserApi({ fetchImpl }).repos('t', 42)).toEqual([
      { id: 1001, fullName: 'acme/demo' },
    ])
    expect(calls[0]?.url.pathname).toBe('/user/installations/42/repositories')
  })

  it('an org admin is an active admin membership; 403 and 404 are not', async () => {
    const memberships: Record<string, Response> = {
      admins: json({ role: 'admin', state: 'active' }),
      pending: json({ role: 'admin', state: 'pending' }),
      members: json({ role: 'member', state: 'active' }),
      hidden: json({ message: 'Forbidden' }, 403),
      none: json({ message: 'Not Found' }, 404),
    }
    const { calls, fetchImpl } = fakeFetch(
      (url) => memberships[url.pathname.split('/').pop() as string] as Response,
    )
    const api = new GithubUserApi({ fetchImpl })
    const admin = async (org: string) => api.isOrgAdmin('t', org, 'someone')
    expect(await admin('admins')).toBe(true)
    expect(await admin('pending')).toBe(false)
    expect(await admin('members')).toBe(false)
    expect(await admin('hidden')).toBe(false)
    expect(await admin('none')).toBe(false)
    expect(calls[0]?.url.pathname).toBe('/user/memberships/orgs/admins')
    expect(isActiveAdmin({ role: 'admin', state: 'active' })).toBe(true)
  })
})
