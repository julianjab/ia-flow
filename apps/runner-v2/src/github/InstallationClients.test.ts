import { describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { GithubClient } from '@ia-flow/github-api'
import type { GithubAuth } from '@ia-flow/github-auth'
import { installationClients, installationServices, NotAnAppError } from './InstallationClients.js'

/** Una clave efímera: ningún PEM real. */
const privateKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
}).privateKey

/** GitHub de mentira: un token por instalación (`tok-<id>`) y qué token llega a cada request. */
function fakeGithub() {
  const tokenRequests: string[] = []
  const requests: Array<{ path: string; token: string }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const minted = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(url.pathname)
    if (minted && init?.method === 'POST') {
      tokenRequests.push(minted[1] as string)
      return Response.json({
        token: `tok-${minted[1]}`,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      })
    }
    const header = new Headers(init?.headers).get('authorization') ?? ''
    requests.push({ path: url.pathname, token: header.replace(/^(Bearer|token) /i, '') })
    return Response.json({})
  }) as unknown as typeof fetch
  return { fetchImpl, tokenRequests, requests }
}

function runnerIdentity(fetchImpl: typeof fetch) {
  const auth: GithubAuth = { getToken: async () => 'runner-token' }
  return { auth, client: new GithubClient({ auth, fetchImpl }) }
}

describe('InstallationClients', () => {
  it('with the App, each installation acts with its own token, minted once', async () => {
    const github = fakeGithub()
    const clients = installationClients({
      runner: { ...runnerIdentity(github.fetchImpl), installationId: 1 },
      app: { appId: '123', privateKey },
      fetchImpl: github.fetchImpl,
    })
    await clients.clientFor(42).requestJson('/repos/acme/a')
    await clients.clientFor(77).requestJson('/repos/acme/b')
    await clients.clientFor(42).requestJson('/repos/acme/a/issues')

    expect(github.requests).toEqual([
      { path: '/repos/acme/a', token: 'tok-42' },
      { path: '/repos/acme/b', token: 'tok-77' },
      { path: '/repos/acme/a/issues', token: 'tok-42' },
    ])
    // El segundo pedido de 42 reusa su token (y su cliente).
    expect(github.tokenRequests).toEqual(['42', '77'])
    expect(clients.clientFor(42)).toBe(clients.clientFor(42))
    expect(await clients.credentialFor(77)()).toBe('tok-77')
    expect(github.tokenRequests).toEqual(['42', '77'])
  })

  it("the runner's installation, or none, is the usual client", async () => {
    const github = fakeGithub()
    const runner = runnerIdentity(github.fetchImpl)
    const clients = installationClients({
      runner: { ...runner, installationId: 1 },
      app: { appId: '123', privateKey },
      fetchImpl: github.fetchImpl,
    })
    expect(clients.clientFor(1)).toBe(runner.client)
    expect(clients.clientFor()).toBe(runner.client)
    expect(await clients.credentialFor(1)()).toBe('runner-token')
    expect(await clients.credentialFor()()).toBe('runner-token')
    expect(github.tokenRequests).toEqual([])
  })

  it('without the App, another installation fails with a clear error; the runner one works', async () => {
    const github = fakeGithub()
    const runner = runnerIdentity(github.fetchImpl)
    const clients = installationClients({ runner, fetchImpl: github.fetchImpl })

    expect(clients.clientFor()).toBe(runner.client)
    await clients.clientFor().requestJson('/repos/acme/a')
    expect(github.requests).toEqual([{ path: '/repos/acme/a', token: 'runner-token' }])

    await expect(clients.clientFor(42).requestJson('/repos/acme/b')).rejects.toThrow(
      /no es una GitHub App.*instalación 42/,
    )
    await expect(clients.credentialFor(42)()).rejects.toThrow(/instalación 42/)
    expect(github.requests).toHaveLength(1)
    expect(github.tokenRequests).toEqual([])
  })

  it('tokenFor answers the token of the installation with its expires_at, cached while it lasts', async () => {
    const github = fakeGithub()
    const clients = installationClients({
      runner: { ...runnerIdentity(github.fetchImpl), installationId: 1 },
      app: { appId: '123', privateKey },
      fetchImpl: github.fetchImpl,
    })
    const first = await clients.tokenFor(42)
    expect(first.token).toBe('tok-42')
    expect(new Date(first.expiresAt).getTime()).toBeGreaterThan(Date.now() + 3_500_000)
    expect(await clients.tokenFor(42)).toEqual(first)
    // El mismo auth que el cliente de la 42: un solo canje para los dos.
    await clients.clientFor(42).requestJson('/repos/acme/a')
    expect(github.tokenRequests).toEqual(['42'])
  })

  it('tokenFor without the App is NotAnAppError', async () => {
    const github = fakeGithub()
    const clients = installationClients({ runner: runnerIdentity(github.fetchImpl) })
    await expect(clients.tokenFor(42)).rejects.toBeInstanceOf(NotAnAppError)
  })

  it('installationServices swaps github and gitCredential, and keeps the rest', async () => {
    const github = fakeGithub()
    const runner = runnerIdentity(github.fetchImpl)
    const clients = installationClients({
      runner: { ...runner, installationId: 1 },
      app: { appId: '123', privateKey },
      fetchImpl: github.fetchImpl,
    })
    const services = {
      github: runner.client,
      gitCredential: () => runner.auth.getToken(),
      log: () => undefined,
    }
    const of = installationServices(services, clients)

    expect(of()).toBe(services)
    expect(of(1)).toBe(services)
    const scoped = of(42)
    expect(scoped).toBe(of(42))
    expect(scoped.github).toBe(clients.clientFor(42))
    expect(scoped.log).toBe(services.log)
    expect(await scoped.gitCredential()).toBe('tok-42')
  })

  it('a scope keeps the credential of its installation whatever repo it is asked for (B2d)', async () => {
    const github = fakeGithub()
    const runner = runnerIdentity(github.fetchImpl)
    const clients = installationClients({
      runner: { ...runner, installationId: 1 },
      app: { appId: '123', privateKey },
      fetchImpl: github.fetchImpl,
    })
    const services = {
      github: runner.client,
      gitCredential: (_repo?: { owner: string; repo: string }) => runner.auth.getToken(),
    }
    const scoped = installationServices(services, clients)(42)
    expect(await scoped.gitCredential({ owner: 'acme', repo: 'other' })).toBe('tok-42')
    expect(await scoped.gitCredential()).toBe('tok-42')
  })
})
