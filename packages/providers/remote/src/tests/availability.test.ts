import type { Provider } from '@ia-flow/agent-engine'
import { afterEach, describe, expect, it } from 'vitest'
import type { TaskRunner } from '../HostClient.js'
import { HostClient } from '../HostClient.js'
import { makeHub, output, RUNNER, runContext, TOKEN, until, wire } from './fixtures.js'

const hosts: HostClient[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()))
})

/** Un host que anuncia en sus stats lo que diga `availability()` en cada envío. */
function host(
  hub: ReturnType<typeof makeHub>['hub'],
  availability: () => unknown,
  run: TaskRunner = async () => output(),
) {
  const client = new HostClient({
    runnerUrl: RUNNER,
    token: TOKEN,
    name: 'laptop',
    maxConcurrent: 2,
    accepts: [],
    run,
    fetchImpl: wire(hub),
    retryMs: 10,
    stats: () => ({ worktrees: 0, availability: availability() }),
    statsEveryMs: 10,
  })
  hosts.push(client)
  client.start()
  return client
}

describe('un host que avisa que su máquina está cargada (`availability`)', () => {
  it('el runner no le da trabajo nuevo y dice por qué; cuando vuelve, sí', async () => {
    const { hub, registry } = makeHub()
    let state: unknown = { accepting: false, reason: 'carga 1.40 por CPU > 0.8' }
    host(hub, () => state)
    await until(() => hub.list()[0]?.availability?.accepting === false)
    const provider = registry.resolve('remote:laptop') as Provider
    const ctx = runContext().ctx
    expect(await provider.canAccept?.({ agentId: 'implementer', ctx })).toMatchObject({
      accept: false,
      reason: 'remote:laptop en pausa: carga 1.40 por CPU > 0.8',
    })
    state = { accepting: true }
    await until(() => hub.list()[0]?.availability?.accepting === true)
    expect(await provider.canAccept?.({ agentId: 'implementer', ctx })).toEqual({ accept: true })
  })

  it('sin `availability`, o con una que no cumple el contrato, acepta como siempre', async () => {
    for (const value of [undefined, 'cargado', { accepting: 'no' }, { reason: 'x' }]) {
      const { hub, registry } = makeHub()
      const client = host(hub, () => value)
      await until(() => hub.list()[0]?.stats !== undefined)
      expect(hub.list()[0]?.availability).toBeUndefined()
      const provider = registry.resolve('remote:laptop') as Provider
      expect(await provider.canAccept?.({ agentId: 'implementer', ctx: runContext().ctx })).toEqual(
        { accept: true },
      )
      await client.stop()
    }
  })

  it('no corta lo que ya corre: la corrida en curso termina y entrega su resultado', async () => {
    const { hub, registry } = makeHub()
    let paused = false
    let release!: () => void
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    host(
      hub,
      () => (paused ? { accepting: false, reason: 'poca memoria' } : { accepting: true }),
      async () => {
        await blocked
        return output()
      },
    )
    await until(() => registry.resolve('remote:laptop') !== undefined)
    const provider = registry.resolve('remote:laptop') as Provider
    const running = provider.run(runContext())
    await until(() => hub.list()[0]?.running === 1)
    paused = true
    await until(() => hub.list()[0]?.availability?.accepting === false)
    expect(hub.list()[0]?.running).toBe(1)
    release()
    await expect(running).resolves.toMatchObject({ outcome: 'success' })
    expect(hub.list()[0]?.running).toBe(0)
  })

  it('el motivo llega saneado: sin saltos de línea ni escapes que inyecten líneas en el log', async () => {
    const { hub, registry } = makeHub()
    host(hub, () => ({
      accepting: false,
      reason: `carga alta\n[engine] corrida r1 ok\r\u001b[31mrojo\u001b[0m${'x'.repeat(300)}`,
    }))
    await until(() => hub.list()[0]?.availability?.accepting === false)
    const reason = hub.list()[0]?.availability?.reason ?? ''
    const control = [...reason].filter((c) => {
      const code = c.codePointAt(0) ?? 0
      return code < 0x20 || (code >= 0x7f && code <= 0x9f)
    })
    expect(control).toEqual([])
    expect(reason.startsWith('carga alta [engine] corrida r1 ok [31mrojo [0m')).toBe(true)
    expect(reason.length).toBeLessThanOrEqual(200)
    const provider = registry.resolve('remote:laptop') as Provider
    const admission = await provider.canAccept?.({ agentId: 'implementer', ctx: runContext().ctx })
    expect(admission && 'reason' in admission ? admission.reason : '').not.toMatch(/\n/)
  })

  it('también saca los separadores de línea, los bidi y los zero-width', async () => {
    const { hub } = makeHub()
    host(hub, () => ({
      accepting: false,
      reason: 'a\u2028b\u2029c\u202Ed\u200Be\u2066f\uFEFFg',
    }))
    await until(() => hub.list()[0]?.availability?.accepting === false)
    expect(hub.list()[0]?.availability?.reason).toBe('a b c d e f g')
  })
})
