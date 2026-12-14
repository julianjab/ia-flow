import { describe, expect, it } from 'bun:test'
import { BrokeredInstallationAuth } from './BrokeredInstallationAuth.js'
import { resolveGithubAuth } from './githubAuth.js'

const broker = { ownInstallation: 42, sharedRunnerUrl: 'https://shared.example.test' }
const secret = { IA_FLOW_APP_FORWARD_SECRET: 'reg-secret' }

describe('resolveGithubAuth with the token broker', () => {
  it('auto: an own runner with the three data uses the broker, as its installation', async () => {
    const resolved = await resolveGithubAuth(secret, { broker })
    expect(resolved.mode).toBe('auto→broker')
    expect(resolved.auth).toBeInstanceOf(BrokeredInstallationAuth)
    expect(resolved.installationId).toBe(42)
    expect(resolved.app).toBeUndefined()
  })

  it('auto: the broker wins over GITHUB_TOKEN, and without one of its data it is not used', async () => {
    expect((await resolveGithubAuth({ ...secret, GITHUB_TOKEN: 'pat' }, { broker })).mode).toBe(
      'auto→broker',
    )
    const incomplete = [
      [{ GITHUB_TOKEN: 'pat' }, { broker }],
      [{ ...secret, GITHUB_TOKEN: 'pat' }, { broker: { ownInstallation: 42 } }],
      [{ ...secret, GITHUB_TOKEN: 'pat' }, {}],
    ] as const
    for (const [env, options] of incomplete) {
      const resolved = await resolveGithubAuth({ ...env }, options)
      expect(resolved.mode).toBe('auto→static')
      expect(resolved.installationId).toBeUndefined()
    }
  })

  it('IA_FLOW_GITHUB_AUTH_MODE=broker forces it, and says what is missing', async () => {
    const forced = await resolveGithubAuth(
      { ...secret, IA_FLOW_GITHUB_AUTH_MODE: 'broker' },
      { broker },
    )
    expect(forced.mode).toBe('broker')
    await expect(
      resolveGithubAuth({ IA_FLOW_GITHUB_AUTH_MODE: 'broker' }, { broker }),
    ).rejects.toThrow('IA_FLOW_APP_FORWARD_SECRET')
    // Las otras siguen como estaban.
    expect(
      (
        await resolveGithubAuth(
          { ...secret, IA_FLOW_GITHUB_AUTH_MODE: 'static', GITHUB_TOKEN: 'pat' },
          { broker },
        )
      ).mode,
    ).toBe('static')
  })

  it('an http shared runner is refused unless it is loopback with the dev flag', async () => {
    const loopback = { ownInstallation: 42, sharedRunnerUrl: 'http://127.0.0.1:3001' }
    await expect(resolveGithubAuth(secret, { broker: loopback })).rejects.toThrow('sólo https')
    const dev = await resolveGithubAuth(
      { ...secret, IA_FLOW_APP_ALLOW_LOOPBACK_RUNNERS: '1' },
      { broker: loopback },
    )
    expect(dev.mode).toBe('auto→broker')
  })
})
