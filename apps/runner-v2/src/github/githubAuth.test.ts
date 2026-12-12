import { describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { GithubAppAuth, GithubTokenAuth } from '@ia-flow/github-auth'
import { runnerLogin } from './githubAuth.js'

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})

const app = (fetchImpl: typeof fetch) =>
  new GithubAppAuth({ appId: '1', installationId: '2', privateKey, fetchImpl })

describe('runnerLogin', () => {
  it('con la App, <slug>[bot]', async () => {
    const auth = app((async () => Response.json({ slug: 'ia-flow' })) as unknown as typeof fetch)
    expect(await runnerLogin(auth, async () => ({}))).toBe('ia-flow[bot]')
  })

  it('con un token, el login de GET /user', async () => {
    expect(await runnerLogin(new GithubTokenAuth('t'), async () => ({ login: 'julianjab' }))).toBe(
      'julianjab',
    )
  })

  it('si GitHub no responde, undefined', async () => {
    const auth = app((async () => new Response('no', { status: 500 })) as unknown as typeof fetch)
    expect(await runnerLogin(auth, async () => ({}))).toBeUndefined()
    expect(
      await runnerLogin(new GithubTokenAuth('t'), async () => {
        throw new Error('401')
      }),
    ).toBeUndefined()
  })
})
