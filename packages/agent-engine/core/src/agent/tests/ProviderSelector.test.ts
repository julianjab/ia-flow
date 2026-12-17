import { createLogger } from '@ia-flow/telemetry'
import { describe, expect, it } from 'vitest'
import { Condition } from '../../condition/Condition.js'
import { ConcurrencyLimits } from '../../engine/ConcurrencyLimits.js'
import { createEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import type { PipelineExecutionContext } from '../../pipeline/Runnable.js'
import { Agent } from '../Agent.js'
import type { Provider, ProviderRunContext } from '../Provider.js'
import { ProviderRegistry } from '../Provider.js'
import { ProviderCandidate } from '../ProviderCandidate.js'
import { ProviderSelector } from '../ProviderSelector.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Hasta que `done` dé true (o 1 s, y el test falla en su expect). */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !done(); i++) await sleep(10)
}

/** Una conversación que se retoma en `providerId`. */
function resumeIn(providerId: string) {
  return {
    step: 'implementer',
    branch: 'event' as const,
    event: createEvent('ci', {}),
    state: { provider: providerId, conversation: { sessionId: 's' } },
  }
}

/** Un provider que cierra con `submit_done` cuando el test lo suelta (o enseguida). */
function provider(id: string, extra: Partial<Provider> = {}, gate?: Promise<void>) {
  const runs: ProviderRunContext[] = []
  const p: Provider = {
    id,
    ...extra,
    run: async (ctx) => {
      runs.push(ctx)
      await gate
      await ctx.tools.find((tool) => tool.name === 'submit_done')?.handler({})
      return { outcome: 'success' }
    },
  }
  return { provider: p, runs }
}

const ctx = (
  limits = new ConcurrencyLimits(),
  payload: Record<string, unknown> = {},
): PipelineExecutionContext => ({
  event: createEvent('build', payload),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'build',
  limits,
})

function agent(registry: ProviderRegistry, providers: Agent['definition']['providers']) {
  return new Agent(
    { id: 'implementer', prompt: 'p', ...(providers ? { providers } : {}) },
    registry,
  )
}

describe('Agent with several provider candidates', () => {
  it('runs in the first one with room, each with its own config', async () => {
    let free!: () => void
    const tmux = provider('claude-tmux', { maxConcurrent: 1 }, new Promise((r) => (free = r)))
    const api = provider('anthropic-api')
    const registry = new ProviderRegistry().register(tmux.provider).register(api.provider)
    const implementer = agent(registry, [
      { id: 'claude-tmux', config: { model: 'opus' } },
      { id: 'anthropic-api', config: { maxTokens: 1 } },
    ])
    const limits = new ConcurrencyLimits()

    const first = implementer.run(ctx(limits))
    await tick()
    const second = await implementer.run(ctx(limits))

    expect(tmux.runs[0]?.providerConfig).toEqual({ model: 'opus' })
    expect(second.provider).toBe('anthropic-api')
    expect(api.runs[0]?.providerConfig).toEqual({ maxTokens: 1 })
    free()
    expect((await first).provider).toBe('claude-tmux')
  })

  it('a provider that declines (canAccept) is skipped for the next one', async () => {
    const remote = provider('remote', {
      canAccept: async () => ({ accept: false, reason: 'host lleno' }),
    })
    const api = provider('anthropic-api')
    const registry = new ProviderRegistry().register(remote.provider).register(api.provider)

    const result = await agent(registry, [{ id: 'remote' }, { id: 'anthropic-api' }]).run(ctx())

    expect(result.provider).toBe('anthropic-api')
    expect(remote.runs).toEqual([])
  })

  it('a candidate whose when does not match the event is not a candidate', async () => {
    const tmux = provider('claude-tmux')
    const api = provider('anthropic-api')
    const registry = new ProviderRegistry().register(tmux.provider).register(api.provider)
    const implementer = agent(registry, [
      {
        id: 'claude-tmux',
        when: Condition.fromRows([{ field: 'repo', op: 'eq', value: 'front' }]),
      },
      { id: 'anthropic-api' },
    ])

    expect((await implementer.run(ctx(undefined, { repo: 'back' }))).provider).toBe('anthropic-api')
    expect((await implementer.run(ctx(undefined, { repo: 'front' }))).provider).toBe('claude-tmux')
  })

  describe('the same provider named twice, each with its when and config', () => {
    const small = Condition.fromRows([
      { field: 'item.labels', op: 'contains', value: 'small-change' },
    ])
    const tiers = (registry: ProviderRegistry) =>
      agent(registry, [
        { id: 'anthropic-api', when: small, config: { model: 'sonnet' } },
        { id: 'anthropic-api', config: { model: 'opus' } },
      ])

    it('runs with the config of the first one whose when matches', async () => {
      const api = provider('anthropic-api')
      const implementer = tiers(new ProviderRegistry().register(api.provider))

      await implementer.run(ctx(undefined, { item: { labels: ['small-change'] } }))
      await implementer.run(ctx(undefined, { item: { labels: [] } }))

      expect(api.runs.map((run) => run.providerConfig)).toEqual([
        { model: 'sonnet' },
        { model: 'opus' },
      ])
    })

    it('with a wildcard, the host keeps its tier and the API is still the fallback', async () => {
      const host = provider('remote:a')
      const api = provider('anthropic-api')
      const registry = new ProviderRegistry().register(host.provider).register(api.provider)
      const implementer = agent(registry, [
        { id: 'remote:*', when: small, config: { model: 'sonnet' } },
        { id: 'anthropic-api', when: small, config: { model: 'sonnet' } },
        { id: 'remote:*', config: { model: 'opus' } },
        { id: 'anthropic-api', config: { model: 'opus' } },
      ])

      const result = await implementer.run(ctx(undefined, { item: { labels: [] } }))

      expect(result.provider).toBe('remote:a')
      expect(host.runs[0]?.providerConfig).toEqual({ model: 'opus' })
    })

    it('a resumed conversation stays in its provider, with the config of the tier that matches', async () => {
      const api = provider('anthropic-api')
      const implementer = tiers(new ProviderRegistry().register(api.provider))

      await implementer.run({
        ...ctx(undefined, { item: { labels: [] } }),
        resume: resumeIn('anthropic-api'),
      })

      expect(api.runs[0]?.providerConfig).toEqual({ model: 'opus' })
      expect(api.runs[0]?.resume?.conversation).toEqual({ sessionId: 's' })
    })
  })

  it('when every candidate is full, waits for the first slot that frees', async () => {
    let freeA!: () => void
    const a = provider('a', { maxConcurrent: 1 }, new Promise((r) => (freeA = r)))
    const b = provider('b', { maxConcurrent: 1 }, new Promise(() => {}))
    const registry = new ProviderRegistry().register(a.provider).register(b.provider)
    const implementer = agent(registry, [{ id: 'a' }, { id: 'b' }])
    const limits = new ConcurrencyLimits()

    void implementer.run(ctx(limits))
    void implementer.run(ctx(limits))
    await tick()
    let third: string | undefined
    void implementer.run(ctx(limits)).then((result) => {
      third = result.provider
    })
    await tick()
    expect(third).toBeUndefined()

    freeA()
    await tick()
    await tick()
    expect(third).toBe('a')
  })

  it('no eligible candidate is an error that says why', async () => {
    const registry = new ProviderRegistry().register(provider('a').provider)
    const implementer = agent(registry, [
      { id: 'a', when: Condition.fromRows([{ field: 'x', op: 'eq', value: 1 }]) },
    ])
    await expect(implementer.run(ctx())).rejects.toThrow(/ningún provider es elegible/)
  })

  it('declaring both provider and providers, or neither, is a definition error', () => {
    const registry = new ProviderRegistry()
    expect(
      () => new Agent({ id: 'x', prompt: 'p', provider: 'a', providers: [{ id: 'b' }] }, registry),
    ).toThrow(/no los dos/)
    expect(() => new Agent({ id: 'x', prompt: 'p' }, registry)).toThrow(/falta `provider`/)
  })

  it('a resumed conversation continues in the provider that built it', async () => {
    const tmux = provider('claude-tmux')
    const api = provider('anthropic-api')
    const registry = new ProviderRegistry().register(tmux.provider).register(api.provider)
    const implementer = agent(registry, [{ id: 'claude-tmux' }, { id: 'anthropic-api' }])

    await implementer.run({
      ...ctx(),
      resume: {
        step: 'implementer',
        branch: 'event',
        event: createEvent('ci', {}),
        state: { provider: 'anthropic-api', conversation: { sessionId: 's' } },
      },
    })

    expect(tmux.runs).toEqual([])
    expect(api.runs[0]?.resume?.conversation).toEqual({ sessionId: 's' })
  })

  describe('a wildcard (remote:*)', () => {
    it('expands to the registered providers it covers, in order, with its config; the next candidate is the fallback', async () => {
      const a = provider('remote:a', {
        canAccept: async () => ({ accept: false, reason: 'lleno', retryAfterMs: 5 }),
      })
      const b = provider('remote:b')
      const api = provider('anthropic-api')
      const registry = new ProviderRegistry()
        .register(a.provider)
        .register(api.provider)
        .register(b.provider)
      const implementer = agent(registry, [
        { id: 'remote:*', config: { model: 'opus' } },
        { id: 'anthropic-api' },
      ])

      const result = await implementer.run(ctx())

      expect(result.provider).toBe('remote:b')
      expect(b.runs[0]?.providerConfig).toEqual({ model: 'opus' })
      expect(api.runs).toEqual([])
    })

    it('with type, covers only the providers of that kind, each entry with its own config', async () => {
      const cli = provider('remote:laptop', { kind: 'claude-cli' })
      const api = provider('remote:desktop', { kind: 'anthropic-api' })
      const untyped = provider('remote:old')
      const registry = new ProviderRegistry()
        .register(cli.provider)
        .register(untyped.provider)
        .register(api.provider)
      const entries = [
        { id: 'remote:*', type: 'anthropic-api', config: { model: 'claude-opus-5-5' } },
        { id: 'anthropic-api' },
      ]
      registry.register(provider('anthropic-api').provider)
      const result = await agent(registry, entries).run(ctx())
      // El primer host registrado es CLI: la entrada de tipo anthropic-api lo saltea.
      expect(result.provider).toBe('remote:desktop')
      expect(api.runs[0]?.providerConfig).toEqual({ model: 'claude-opus-5-5' })
      expect(cli.runs).toEqual([])
      expect(untyped.runs).toEqual([])
    })

    it('without type, any kind (as today)', async () => {
      const cli = provider('remote:laptop', { kind: 'claude-cli' })
      const registry = new ProviderRegistry().register(cli.provider)
      const result = await agent(registry, [{ id: 'remote:*', config: { model: 'opus' } }]).run(
        ctx(),
      )
      expect(result.provider).toBe('remote:laptop')
    })

    it('a typed entry with no provider of its kind falls to the next one', async () => {
      const cli = provider('remote:laptop', { kind: 'claude-cli' })
      const api = provider('anthropic-api', { kind: 'anthropic-api' })
      const registry = new ProviderRegistry().register(cli.provider).register(api.provider)
      const result = await agent(registry, [
        { id: 'remote:*', type: 'anthropic-api', config: { model: 'claude-opus-5-5' } },
        { id: 'anthropic-api' },
      ]).run(ctx())
      expect(result.provider).toBe('anthropic-api')
      expect(cli.runs).toEqual([])
    })

    it('with none registered, falls to the next candidate', async () => {
      const api = provider('anthropic-api')
      const registry = new ProviderRegistry().register(api.provider)
      const result = await agent(registry, [{ id: 'remote:*' }, { id: 'anthropic-api' }]).run(ctx())
      expect(result.provider).toBe('anthropic-api')
    })

    it('alone and with none registered, waits until one registers', async () => {
      const registry = new ProviderRegistry()
      let chosen: string | undefined
      void agent(registry, [{ id: 'remote:*' }])
        .run(ctx())
        .then((result) => {
          chosen = result.provider
        })
      await tick()
      expect(chosen).toBeUndefined()

      registry.register(provider('remote:laptop').provider)
      await tick()
      await tick()
      expect(chosen).toBe('remote:laptop')
    })

    describe('falling to the next candidate, the trace says which host was missing', () => {
      const select = (registry: ProviderRegistry, ids: string[]) =>
        new ProviderSelector(
          'frontend-implementer',
          undefined,
          ids.map((id) => new ProviderCandidate({ id })),
          registry,
          createLogger('test'),
        ).select(ctx())

      it('names a host that went away, and how long ago', async () => {
        const registry = new ProviderRegistry()
          .register(provider('remote:front-end-developer').provider)
          .register(provider('anthropic-api').provider)
        registry.unregister('remote:front-end-developer', Date.now() - 12 * 60_000)

        const selected = await select(registry, ['remote:*', 'anthropic-api'])

        expect(selected.candidate.id).toBe('anthropic-api')
        expect(selected.skipped).toEqual([
          'remote:front-end-developer: no está suscrito (se fue hace 12 min)',
        ])
      })

      it('next to the hosts that declined, says there was no other one', async () => {
        const registry = new ProviderRegistry()
          .register(
            provider('remote:e2e', {
              canAccept: async () => ({ accept: false, reason: 'no toma esto' }),
            }).provider,
          )
          .register(provider('anthropic-api').provider)

        const selected = await select(registry, ['remote:*', 'anthropic-api'])

        expect(selected.skipped).toEqual([
          'remote:e2e: no toma esto',
          'remote:*: ningún otro host suscrito (sólo remote:e2e)',
        ])
      })

      it('with no host at all, says so', async () => {
        const registry = new ProviderRegistry().register(provider('anthropic-api').provider)
        const selected = await select(registry, ['remote:*', 'anthropic-api'])
        expect(selected.skipped).toEqual(['remote:*: ningún host suscrito'])
      })

      it('a host that came back is not reported', async () => {
        const host = provider('remote:front-end-developer').provider
        const registry = new ProviderRegistry().register(host)
        registry.unregister(host.id)
        registry.register(host)
        const selected = await select(registry, ['remote:*', 'anthropic-api'])
        expect(selected.candidate.id).toBe('remote:front-end-developer')
        expect(selected.skipped).toEqual([])
      })

      it('a named dynamic host before the chosen one is reported', async () => {
        const registry = new ProviderRegistry()
          .expectDynamic('remote:')
          .register(provider('anthropic-api').provider)
        const selected = await select(registry, ['remote:e2e', 'anthropic-api'])
        expect(selected.skipped).toEqual(['remote:e2e: no está suscrito'])
      })
    })

    it('a provider that unregisters stops being a candidate', async () => {
      const registry = new ProviderRegistry()
        .register(provider('remote:gone').provider)
        .register(provider('remote:here').provider)
      registry.unregister('remote:gone')
      const result = await agent(registry, [{ id: 'remote:*' }]).run(ctx())
      expect(result.provider).toBe('remote:here')
      expect(registry.list().map((p) => p.id)).toEqual(['remote:here'])
    })
  })

  describe('a named dynamic provider (remote:e2e)', () => {
    it('alone and not registered yet, waits until its host registers', async () => {
      const registry = new ProviderRegistry().expectDynamic('remote:')
      let chosen: string | undefined
      void agent(registry, [{ id: 'remote:e2e' }])
        .run(ctx())
        .then((result) => {
          chosen = result.provider
        })
      await tick()
      expect(chosen).toBeUndefined()

      registry.register(provider('remote:other').provider)
      await tick()
      await tick()
      expect(chosen).toBeUndefined()

      registry.register(provider('remote:e2e').provider)
      await tick()
      await tick()
      expect(chosen).toBe('remote:e2e')
    })

    it('a resumed conversation waits for its host instead of failing', async () => {
      const registry = new ProviderRegistry().expectDynamic('remote:')
      let chosen: string | undefined
      void agent(registry, [{ id: 'remote:e2e' }])
        .run({
          ...ctx(),
          resume: {
            step: 'implementer',
            branch: 'event',
            event: createEvent('ci', {}),
            state: { provider: 'remote:e2e', conversation: { sessionId: 's' } },
          },
        })
        .then((result) => {
          chosen = result.provider
        })
      await tick()
      expect(chosen).toBeUndefined()

      registry.register(provider('remote:e2e').provider)
      await tick()
      await tick()
      expect(chosen).toBe('remote:e2e')
    })

    it('a resumed conversation waits for its host even with a fallback candidate (it would start over)', async () => {
      const api = provider('anthropic-api')
      const registry = new ProviderRegistry().expectDynamic('remote:').register(api.provider)
      let chosen: string | undefined
      void agent(registry, [{ id: 'remote:e2e' }, { id: 'anthropic-api' }])
        .run({ ...ctx(), resume: resumeIn('remote:e2e') })
        .then((result) => {
          chosen = result.provider
        })
      await tick()
      expect(chosen).toBeUndefined()

      const e2e = provider('remote:e2e')
      registry.register(e2e.provider)
      await until(() => chosen !== undefined)
      expect(chosen).toBe('remote:e2e')
      expect(e2e.runs[0]?.resume?.conversation).toEqual({ sessionId: 's' })
      expect(api.runs).toEqual([])
    })

    it('a resumed conversation whose host never returns goes on in the next candidate after the limit', async () => {
      const api = provider('anthropic-api')
      const registry = new ProviderRegistry().expectDynamic('remote:', 20).register(api.provider)
      const result = await agent(registry, [{ id: 'remote:e2e' }, { id: 'anthropic-api' }]).run({
        ...ctx(),
        resume: resumeIn('remote:e2e'),
      })
      expect(result.provider).toBe('anthropic-api')
    })

    it('the limit counts from when the host went away, not from when the agent started waiting', async () => {
      const registry = new ProviderRegistry().expectDynamic('remote:', 50)
      const busy = provider('remote:e2e', {
        canAccept: async () => ({ accept: false, reason: 'lleno', retryAfterMs: 5 }),
      })
      registry.register(busy.provider)
      let outcome: string | undefined
      void agent(registry, [{ id: 'remote:e2e' }])
        .run(ctx())
        .then(
          (result) => {
            outcome = result.provider
          },
          (error: Error) => {
            outcome = error.message
          },
        )
      await sleep(120)
      registry.unregister('remote:e2e')
      await sleep(10)
      registry.register(provider('remote:e2e').provider)
      await until(() => outcome !== undefined)
      expect(outcome).toBe('remote:e2e')
    })

    it('not registered, falls to the next candidate', async () => {
      const api = provider('anthropic-api')
      const registry = new ProviderRegistry().expectDynamic('remote:').register(api.provider)
      const result = await agent(registry, [{ id: 'remote:e2e' }, { id: 'anthropic-api' }]).run(
        ctx(),
      )
      expect(result.provider).toBe('anthropic-api')
    })

    it('one that never registers (a typo, a host that is gone) fails after the wait limit, saying so', async () => {
      const registry = new ProviderRegistry().expectDynamic('remote:', 20)
      await expect(agent(registry, [{ id: 'remote:e2' }]).run(ctx())).rejects.toThrow(
        /remote:e2 no se registró/,
      )
    })

    it('an unknown id outside the dynamic prefixes is still an error', async () => {
      const registry = new ProviderRegistry().expectDynamic('remote:')
      await expect(agent(registry, [{ id: 'claude-typo' }]).run(ctx())).rejects.toThrow(
        /provider desconocido "claude-typo"/,
      )
    })
  })
})

describe('ProviderSelector — sin provider libre (ia-flow#382)', () => {
  /** Un logger que anota lo que se escribe en la traza. */
  function recorder() {
    const lines: string[] = []
    const log = {
      ...createLogger('test'),
      info: (line: string) => void lines.push(line),
      warn: (line: string) => void lines.push(line),
    }
    return { lines, log }
  }
  const declining = (id: string, accepts: { now: boolean }) => ({
    id,
    run: async () => ({ outcome: 'success' as const }),
    canAccept: async () =>
      accepts.now
        ? { accept: true as const }
        : { accept: false as const, reason: 'al tope (1/1)', retryAfterMs: 60_000 },
  })

  it('dos agentes que esperan no se despiertan entre sí: una línea por espera, y el event loop sigue', async () => {
    const accepts = { now: false }
    const registry = new ProviderRegistry()
    registry.register(declining('host-a', accepts))
    registry.register(declining('host-b', accepts))
    const limits = new ConcurrencyLimits()
    const { lines, log } = recorder()
    const candidates = ['host-a', 'host-b'].map((id) => new ProviderCandidate({ id }))
    const selecting = []
    for (const id of ['a', 'b']) {
      selecting.push(
        new ProviderSelector(id, undefined, candidates, registry, log).select(ctx(limits)),
      )
      // Desfasados: así entraban en el ida y vuelta.
      await sleep(5)
    }
    // Antes, este timer nunca corría: el ida y vuelta era sólo de microtareas.
    await sleep(50)
    const busy = lines.filter((line) => line.includes('ningún provider puede tomarlo'))
    expect(busy).toHaveLength(2)
    expect(busy.map((line) => line.split(':')[0])).toEqual(['a', 'b'])

    // Cuando de verdad se libera un lugar, el que espera lo toma.
    accepts.now = true
    limits.tryAcquire([{ key: 'agent:otro', max: 1 }])?.()
    const picked = await Promise.all(selecting)
    expect(picked.map((selected) => selected.provider.id)).toEqual(['host-a', 'host-a'])
  })

  it('withdraw devuelve el lugar sin despertar a quien espera; soltarlo de verdad, sí', async () => {
    const limits = new ConcurrencyLimits()
    let woken = 0
    void limits.released().then(() => woken++)
    limits.tryAcquire([{ key: 'provider:x', max: 1 }])?.withdraw()
    await tick()
    expect(woken).toBe(0)
    expect(limits.active('provider:x')).toBe(0)
    limits.tryAcquire([{ key: 'provider:x', max: 1 }])?.()
    await tick()
    expect(woken).toBe(1)
  })

  it('con un solo candidato (queueOn), el lugar que el provider no aceptó tampoco despierta a nadie', async () => {
    const registry = new ProviderRegistry()
    registry.register({
      id: 'solo',
      run: async () => ({ outcome: 'success' }),
      canAccept: async () => ({ accept: false, reason: 'ocupado', retryAfterMs: 60_000 }),
    })
    const limits = new ConcurrencyLimits()
    let woken = 0
    void limits.released().then(() => woken++)
    const { log } = recorder()
    void new ProviderSelector(
      'a',
      1,
      [new ProviderCandidate({ id: 'solo' })],
      registry,
      log,
    ).select(ctx(limits))
    await sleep(20)
    expect(woken).toBe(0)
    expect(limits.active('agent:a')).toBe(0)
  })
})
