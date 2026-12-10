import { describe, expect, it } from 'bun:test'
import { GithubAppAccess } from './GithubAppAccess.js'

type Handler = (url: string, init: RequestInit) => { status?: number; body: unknown }

function fakeFetch(handler: Handler): typeof fetch {
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const { status = 200, body } = handler(String(input), init)
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
}

const credentials = {
  appId: '1',
  clientId: 'client',
  clientSecret: 'secret',
  privateKey: 'unused',
}

describe('GithubAppAccess', () => {
  it('trades the code with the client secret and returns who logged in', async () => {
    const seen: string[] = []
    const access = new GithubAppAccess(
      credentials,
      fakeFetch((url, init) => {
        seen.push(url)
        if (url.endsWith('/login/oauth/access_token')) {
          expect(JSON.parse(String(init.body))).toMatchObject({
            client_id: 'client',
            client_secret: 'secret',
            code: 'abc',
          })
          return { body: { access_token: 'u', expires_in: 28800, refresh_token: 'r' } }
        }
        return { body: { login: 'ana' } }
      }),
    )
    expect(await access.exchange('abc', 'https://x/cb')).toEqual({
      access_token: 'u',
      expires_in: 28800,
      refresh_token: 'r',
      login: 'ana',
    })
    expect(seen.at(-1)).toBe('https://api.github.com/user')
  })

  it('rejects a code GitHub does not accept', async () => {
    const access = new GithubAppAccess(
      credentials,
      fakeFetch(() => ({ body: { error: 'bad_verification_code', error_description: 'vencido' } })),
    )
    await expect(access.exchange('abc', 'https://x/cb')).rejects.toThrow('vencido')
  })

  it('marks as admin only an org admin or the account itself', async () => {
    const access = new GithubAppAccess(
      credentials,
      fakeFetch((url) => {
        if (url.endsWith('/user')) return { body: { login: 'ana' } }
        if (url.includes('/user/installations')) {
          return {
            body: {
              installations: [
                { id: 1, account: { login: 'acme', type: 'Organization' } },
                { id: 2, account: { login: 'beta', type: 'Organization' } },
                { id: 3, account: { login: 'Ana', type: 'User' } },
              ],
            },
          }
        }
        if (url.includes('/orgs/acme')) return { body: { state: 'active', role: 'admin' } }
        return { body: { state: 'active', role: 'member' } }
      }),
    )
    const { installations } = await access.installations('u')
    expect(installations.map((i) => [i.account, i.can_admin])).toEqual([
      ['acme', true],
      ['beta', false],
      ['Ana', true],
    ])
  })
})
