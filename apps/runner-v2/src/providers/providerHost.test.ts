import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type PipelineExecutionContext,
  type Provider,
  ProviderRegistry,
  type ProviderRunContext,
} from '@ia-flow/agent-engine'
import { CLOSED_BY_RUNNER, HostClient, type HostTask, RemoteHub } from '@ia-flow/provider-remote'
import type { WorkspaceSession } from '@ia-flow/workspace'
import type { RunnerConfig } from '../config/RunnerConfig.js'
import { hostSettings, mountHost, providerTaskRunner, scrubHostSecrets } from './providerHost.js'
import { nodeHandler } from './remoteHosts.js'

const cfgOf = (host: RunnerConfig['host'], providers: RunnerConfig['providers'] = {}) =>
  ({ host, providers }) as RunnerConfig

const CLI = { 'claude-tmux': { type: 'claude-cli', mode: 'tmux', model: 'opus' } }
const ENV = { IA_FLOW_HOST_TOKEN: 'secreto' }

const task = (over: Partial<HostTask> = {}): HostTask => ({
  runId: 'r1',
  agentId: 'implementer',
  prompt: 'hacé la tarea',
  systemPrompts: ['sos un agente'],
  variables: { repo: 'eks' },
  mcpServers: [{ id: 'github-mcp', config: { url: 'https://mcp', authorizationToken: 't' } }],
  providerConfig: { model: 'sonnet' },
  tools: [
    { name: 'submit_done', description: 'cierra', inputSchema: { type: 'object' }, terminal: true },
  ],
  workspaceTools: [
    { name: 'bash_run', origin: { action: 'bash_run', options: { deny: ['rm -rf'] } } },
    { name: 'run_agent', origin: { action: 'run_agent', options: {} } },
  ],
  event: {
    id: 'e1',
    type: 'issue.status_changed',
    payload: { owner: 'acme', repo: 'eks', number: 7 },
    occurredAt: '2026-09-30T00:00:00.000Z',
  },
  endpoints: {
    tools: '/v1/runs/tk/tools',
    inbox: '/v1/runs/tk/inbox',
    conversation: '/v1/runs/tk/conversation',
    text: '/v1/runs/tk/text',
    result: '/v1/runs/tk/result',
  },
  ...over,
})

/** El runner, de mentira: contesta las rutas de la corrida y anota lo que le llega. */
function fakeRunner() {
  const calls: Array<{ path: string; body: Record<string, unknown> }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    calls.push({ path, body })
    if (path.endsWith('/tools')) return Response.json({ text: `ok ${body.name}`, isError: false })
    if (path.endsWith('/inbox')) return Response.json({ messages: [] })
    return Response.json({})
  }) as typeof fetch
  return { calls, fetchImpl }
}

/** Un provider de mentira: anota su contexto, llama la tool terminal y devuelve lo suyo. */
function fakeProvider(workspace: Provider['workspace']) {
  const runs: ProviderRunContext[] = []
  const provider: Provider = {
    id: 'claude-tmux',
    ...(workspace ? { workspace } : {}),
    run: async (ctx) => {
      runs.push(ctx)
      await ctx.tools.find((tool) => tool.name === 'submit_done')?.handler({ summary: 'listo' })
      ctx.saveConversation?.({ sessionId: 's1' })
      return { outcome: 'success', summary: 'hecho', conversation: { sessionId: 's1' } }
    },
  }
  return { provider, runs }
}

/** Un workspace de mentira: el worktree de la task, o el de su carril (`<worktree>--<lane>`).
 *  `published` anota lo que se publicó al cerrar. */
function fakeSession(notice?: string) {
  const asked: PipelineExecutionContext[] = []
  const published: Array<[string, string]> = []
  const wips: string[] = []
  const pathOf = (ctx: PipelineExecutionContext) =>
    ctx.lane ? `/wt/eks-7--${ctx.lane}` : '/wt/eks-7'
  const prepared = (ctx: PipelineExecutionContext) =>
    Promise.resolve({ path: pathOf(ctx), branch: 'feat/x' })
  const session = {
    prepared,
    dirFor: async (ctx: PipelineExecutionContext) => {
      asked.push(ctx)
      return pathOf(ctx)
    },
    prepare: async (ctx: PipelineExecutionContext) => ({
      target: { task: { id: 'acme/eks#7' } },
      repoBasePath: '/repos/acme/eks',
      path: pathOf(ctx),
      branch: 'feat/x',
    }),
    manager: {
      worktreePath: () => '/wt/eks-7',
      publishBranch: async (path: string, branch: string) => {
        published.push([path, branch])
        return { status: 'pushed', commits: 1 }
      },
      commitWip: async (_path: string, _branch: string, message: string) => {
        wips.push(message)
        return true
      },
    },
    takeNotice: async () => notice,
  } as unknown as WorkspaceSession
  return { session, asked, published, wips }
}

describe('hostSettings', () => {
  it('takes name, runner and token (the environment wins) and the provider it runs with', () => {
    const settings = hostSettings(
      cfgOf(
        {
          name: 'laptop',
          runner: 'https://runner',
          accepts: [{ field: 'repo', op: 'eq', value: 'eks' }],
        },
        CLI,
      ),
      { ...ENV, IA_FLOW_HOST_NAME: 'otra' },
    )
    expect(settings).toEqual({
      name: 'otra',
      runner: 'https://runner',
      token: 'secreto',
      authScheme: 'Bearer',
      maxConcurrent: 1,
      accepts: [{ field: 'repo', op: 'eq', value: 'eks' }],
      provider: 'claude-tmux',
      providerType: 'claude-cli',
    })
  })

  it('with auth: github, presents the GitHub token of whoever lends the machine', () => {
    const cfg = cfgOf({ name: 'alice', runner: 'https://runner', auth: 'github' }, CLI)
    const env = { IA_FLOW_HOST_TOKEN: 'shared', GITHUB_TOKEN: 'gho_clone_with_repo' }
    expect(
      hostSettings(cfg, { ...env, IA_FLOW_HOST_GITHUB_TOKEN: 'gho_alice_host' }),
    ).toMatchObject({ token: 'gho_alice_host', authScheme: 'GitHub' })
    // Neither the shared token nor GITHUB_TOKEN (the clone one, usually with `repo`) is a fallback.
    expect(() => hostSettings(cfg, env)).toThrow(/IA_FLOW_HOST_GITHUB_TOKEN/)
  })

  it('runs with any provider of providers — the Messages API too — named in host.provider', () => {
    const cfg = cfgOf({ name: 'l', runner: 'https://r', provider: 'anthropic-api' }, CLI)
    expect(hostSettings(cfg, ENV).provider).toBe('anthropic-api')
    expect(() =>
      hostSettings(cfgOf({ name: 'l', runner: 'https://r', provider: 'otro' }, CLI), ENV),
    ).toThrow(/host.provider: "otro" no está en providers \(hay: anthropic-api, claude-tmux\)/)
  })

  it('says what is missing, and to name the provider when it is not obvious', () => {
    expect(() => hostSettings(cfgOf({}, CLI), {})).toThrow(
      /host.name .*host.runner .*IA_FLOW_HOST_TOKEN/,
    )
    const two = { ...CLI, 'claude-cli': { type: 'claude-cli' } }
    expect(() => hostSettings(cfgOf({ name: 'l', runner: 'https://r' }, two), ENV)).toThrow(
      /nombrá con qué provider corre en host.provider/,
    )
  })
})

describe('providerTaskRunner', () => {
  it('runs the provider as the runner would: the task context, engine tools against the runner, its output back', async () => {
    const { provider, runs } = fakeProvider('native')
    const { calls, fetchImpl } = fakeRunner()
    const { session, asked } = fakeSession()
    const ended: unknown[] = []
    const run = providerTaskRunner({
      provider,
      session,
      gitCredential: async () => 'gh-token',
      log: () => {},
      fetchImpl,
      worktrees: {
        begin: async (prepare) => prepare(),
        end: async (path, ending) => {
          ended.push([path, ending])
          return 'removed'
        },
        adopt: () => {},
      },
    })

    const result = await run(task(), { base: 'http://runner' }, new AbortController().signal)

    expect(result).toEqual({
      status: 'output',
      output: { outcome: 'success', summary: 'hecho', conversation: { sessionId: 's1' } },
    })
    const ctx = runs[0] as ProviderRunContext
    expect(ctx).toMatchObject({
      agentId: 'implementer',
      prompt: 'hacé la tarea',
      systemPrompts: ['sos un agente'],
      variables: { repo: 'eks' },
      providerConfig: { model: 'sonnet' },
      mcpServers: [{ id: 'github-mcp' }],
    })
    expect(ctx.ctx.event.payload).toMatchObject({ repo: 'eks', number: 7 })
    expect(asked[0]?.event.id).toBe('e1')
    // Un provider nativo (el CLI) trae sus tools de workspace: sólo le llegan las del engine.
    expect(ctx.tools.map((tool) => tool.name)).toEqual(['submit_done'])
    expect(calls).toContainEqual({
      path: '/v1/runs/tk/tools',
      body: { name: 'submit_done', input: { summary: 'listo' } },
    })
    expect(calls).toContainEqual({
      path: '/v1/runs/tk/conversation',
      body: { conversation: { sessionId: 's1' } },
    })
    // El modelo cerró con una salida: el worktree se entera.
    expect(ended).toEqual([['/wt/eks-7', 'done']])
  })

  it('lo que el worktree dice de sus dependencias va al final del prompt', async () => {
    const { provider, runs } = fakeProvider('native')
    const { fetchImpl } = fakeRunner()
    const run = providerTaskRunner({
      provider,
      session: fakeSession('[workspace] sin node_modules (x)').session,
      gitCredential: async () => undefined,
      log: () => {},
      fetchImpl,
    })
    await run(task(), { base: 'http://runner' }, new AbortController().signal)
    expect((runs[0] as ProviderRunContext).prompt).toBe(
      'hacé la tarea\n\n[workspace] sin node_modules (x)',
    )
  })

  it('a provider that works the runner workspace (the Messages API) gets the workspace tools rebuilt here', async () => {
    const { provider, runs } = fakeProvider('runner')
    const { fetchImpl } = fakeRunner()
    const run = providerTaskRunner({
      provider,
      session: fakeSession().session,
      gitCredential: async () => undefined,
      log: () => {},
      fetchImpl,
    })
    await run(task(), { base: 'http://runner' }, new AbortController().signal)

    const tools = runs[0]?.tools ?? []
    expect(tools.map((tool) => tool.name)).toEqual(['submit_done', 'bash_run', 'run_agent'])
    expect(tools.find((tool) => tool.name === 'bash_run')).toMatchObject({ workspace: true })
    // Una que el host no sabe rearmar le dice al modelo por qué no está.
    const runAgent = tools.find((tool) => tool.name === 'run_agent')
    await expect(Promise.resolve().then(() => runAgent?.handler({}))).rejects.toThrow(
      /no corre en un host remoto/,
    )
  })

  it('asks the workspace for the lane worktree', async () => {
    const { provider } = fakeProvider('native')
    const { session, asked } = fakeSession()
    const run = providerTaskRunner({
      provider,
      session,
      gitCredential: async () => undefined,
      log: () => {},
      fetchImpl: fakeRunner().fetchImpl,
    })
    await run(
      task({ lane: 'e2e-visual-qa' }),
      { base: 'http://runner' },
      new AbortController().signal,
    )
    expect(asked[0]?.lane).toBe('e2e-visual-qa')
  })

  it('a lane run hands the host the task worktree it hangs from too: the sweeps can release it', async () => {
    const adopted: string[] = []
    const ended: unknown[] = []
    const worktrees = {
      begin: async (prepare: () => Promise<string>) => prepare(),
      end: async (path: string, ending: unknown) => {
        ended.push([path, ending])
        return 'removed' as const
      },
      adopt: (path: string) => {
        adopted.push(path)
      },
    }
    const run = providerTaskRunner({
      provider: fakeProvider('native').provider,
      session: fakeSession().session,
      gitCredential: async () => undefined,
      log: () => {},
      fetchImpl: fakeRunner().fetchImpl,
      worktrees,
    })
    await run(
      task({ lane: 'e2e-visual-qa' }),
      { base: 'http://runner' },
      new AbortController().signal,
    )
    expect(adopted).toEqual(['/wt/eks-7'])
    // El que termina es el del carril.
    expect(ended).toEqual([['/wt/eks-7--e2e-visual-qa', 'done']])

    // Sin carril, no hay otro worktree que anotar.
    adopted.length = 0
    await run(task(), { base: 'http://runner' }, new AbortController().signal)
    expect(adopted).toEqual([])
  })

  it('a run the runner closes hands the provider the signal, and the worktree is not told how it ended', async () => {
    const seen: Array<AbortSignal | undefined> = []
    const provider: Provider = {
      id: 'anthropic-api',
      run: async (ctx) => {
        seen.push(ctx.signal)
        await new Promise((resolve) =>
          ctx.signal?.addEventListener('abort', resolve, { once: true }),
        )
        return { outcome: 'error', summary: 'cortada' }
      },
    }
    const ended: unknown[] = []
    const run = providerTaskRunner({
      provider,
      session: fakeSession().session,
      gitCredential: async () => undefined,
      log: () => {},
      fetchImpl: fakeRunner().fetchImpl,
      worktrees: {
        begin: async (prepare) => prepare(),
        end: async (path, ending) => {
          ended.push([path, ending])
          return 'removed'
        },
        adopt: () => {},
      },
    })
    const controller = new AbortController()
    const running = run(task(), { base: 'http://runner' }, controller.signal)
    for (let i = 0; i < 100 && seen.length === 0; i++) await Bun.sleep(5)
    controller.abort(CLOSED_BY_RUNNER)
    expect(await running).toMatchObject({ status: 'output', output: { outcome: 'error' } })
    expect(seen[0]).toBe(controller.signal)
    expect(ended).toEqual([['/wt/eks-7', undefined]])
  })

  describe('lo commiteado que el agente no pudo pushear', () => {
    /** Una corrida con un provider que cierra con `tool` (o no cierra), en `lane` si se dice. */
    async function runEnding(tool: string | undefined, lane?: string) {
      const provider: Provider = {
        id: 'claude-tmux',
        workspace: 'native',
        run: async (ctx) => {
          if (tool) await ctx.tools.find((t) => t.name === tool)?.handler({})
          return { outcome: 'success', summary: 'hecho' }
        },
      }
      const { session, published, wips } = fakeSession()
      const lines: string[] = []
      const order: string[] = []
      const run = providerTaskRunner({
        provider,
        session: {
          ...session,
          manager: {
            ...session.manager,
            publishBranch: async (path: string, branch: string) => {
              order.push('publish')
              return session.manager.publishBranch(path, branch)
            },
          },
        } as unknown as WorkspaceSession,
        gitCredential: async () => 'gh-token',
        log: (line) => lines.push(line),
        fetchImpl: fakeRunner().fetchImpl,
        worktrees: {
          begin: async (prepare) => prepare(),
          end: async () => {
            order.push('end')
            return 'removed'
          },
          adopt: () => {},
        },
      })
      const failing = {
        name: 'submit_fail',
        description: 'falla',
        inputSchema: { type: 'object' },
        terminal: true,
        failure: true,
      }
      const yielding = { ...failing, name: 'yield_turn', description: 'cede' }
      const base = task()
      await run(
        task({
          tools: [...base.tools, failing, yielding],
          ...(lane ? { lane } : {}),
        } as Partial<HostTask>),
        { base: 'http://runner' },
        new AbortController().signal,
      )
      return { published, lines, order, wips }
    }

    it('se publica al cerrar con una salida, antes de soltar el worktree', async () => {
      const { published, lines, order } = await runEnding('submit_done')
      expect(published).toEqual([['/wt/eks-7', 'feat/x']])
      expect(order).toEqual(['publish', 'end'])
      expect(lines).toContain('feat/x: publiqué 1 commit(s) locales en origin/feat/x')
    })

    it('también si cerró fallando: el trabajo no queda sólo en disco', async () => {
      const failed = await runEnding('submit_fail')
      expect(failed.published).toEqual([['/wt/eks-7', 'feat/x']])
      expect(failed.wips).toEqual([])
    })

    it('si cedió porque lo interrumpieron, commitea lo que dejó a medias y lo publica', async () => {
      const { published, wips, lines } = await runEnding('yield_turn')
      expect(wips).toEqual(['wip: interrumpido, cedió su turno'])
      expect(published).toEqual([['/wt/eks-7', 'feat/x']])
      expect(lines).toContain(
        'feat/x: commiteé lo que quedó sin commitear ("wip: interrumpido, cedió su turno")',
      )
    })

    it('no, en un carril: un reviewer en paralelo no escribe la branch', async () => {
      expect((await runEnding('submit_done', 'reviewer')).published).toEqual([])
    })

    it('no, si no cerró (sin tool terminal)', async () => {
      expect((await runEnding(undefined)).published).toEqual([])
    })
  })
})

describe('the runner hosts API over the webhook server (node http)', () => {
  it('mountHost takes the host credentials out of the real process env', async () => {
    const saved = { ...process.env }
    Object.assign(process.env, {
      IA_FLOW_HOST_TOKEN: 'secreto-real',
      IA_FLOW_HOST_NAME: 'laptop',
      IA_FLOW_HOST_RUNNER_URL: 'http://127.0.0.1:1',
      IA_FLOW_GITHUB_AUTH_MODE: 'static',
      GITHUB_TOKEN: 'gh-de-lectura',
    })
    const root = mkdtempSync(join(tmpdir(), 'host-scrub-'))
    try {
      const mounted = await mountHost(cfgOf({}, CLI), { workspaceDir: root, log: () => {} })
      expect(mounted.settings).toMatchObject({ name: 'laptop', token: 'secreto-real' })
      expect(Object.keys(process.env).filter((name) => name.startsWith('IA_FLOW_HOST_'))).toEqual(
        [],
      )
    } finally {
      for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]
      Object.assign(process.env, saved)
    }
  })

  it('the host credentials leave the process env once read, and the host keeps reconnecting without them', async () => {
    // Como el ambiente del contenedor de un pod: el token compartido de hosts y su nombre.
    const env: NodeJS.ProcessEnv = {
      IA_FLOW_HOST_TOKEN: 'secreto',
      IA_FLOW_HOST_NAME: 'pod',
      IA_FLOW_HOST_RUNNER_URL: 'http://127.0.0.1:1',
      PATH: '/usr/bin',
    }
    const settings = hostSettings(cfgOf({}, CLI), env)
    scrubHostSecrets(env)
    expect(Object.keys(env).filter((name) => name.startsWith('IA_FLOW_HOST_'))).toEqual([])
    expect(env.PATH).toBe('/usr/bin')
    expect(settings).toMatchObject({ name: 'pod', token: 'secreto' })

    // El runner se reinicia (un hub nuevo detrás del mismo puerto): el host se vuelve a suscribir
    // con su copia del token, sin releer el ambiente.
    const registry = new ProviderRegistry()
    let hub = new RemoteHub({ registry, token: 'secreto', longPollMs: 20, sweepIntervalMs: 0 })
    const server = createServer((req, res) => {
      void nodeHandler((r) => hub.fetch(r))
        .handle(req, res)
        .then((handled) => {
          if (!handled) res.writeHead(404).end()
        })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const { port } = server.address() as AddressInfo
    const client = new HostClient({
      runnerUrl: `http://127.0.0.1:${port}`,
      token: settings.token,
      name: settings.name,
      maxConcurrent: 1,
      accepts: [],
      run: async () => ({ status: 'output', output: { outcome: 'success' } }),
      retryMs: 10,
    })
    client.start()
    try {
      for (let i = 0; i < 100 && !registry.resolve('remote:pod'); i++) await Bun.sleep(10)
      expect(registry.resolve('remote:pod')).toBeDefined()
      hub.close()
      const next = new ProviderRegistry()
      hub = new RemoteHub({ registry: next, token: 'secreto', longPollMs: 20, sweepIntervalMs: 0 })
      for (let i = 0; i < 200 && !next.resolve('remote:pod'); i++) await Bun.sleep(10)
      expect(next.resolve('remote:pod')).toBeDefined()
    } finally {
      await client.stop()
      hub.close()
      server.close()
    }
    // Un pod que reinicia el proceso vuelve a leerlas del ambiente del contenedor.
    expect(
      hostSettings(cfgOf({}, CLI), {
        ...ENV,
        IA_FLOW_HOST_NAME: 'pod',
        IA_FLOW_HOST_RUNNER_URL: 'http://r',
      }),
    ).toMatchObject({ token: 'secreto' })
  })

  it('a host subscribes over HTTP and shows up as remote:<name>', async () => {
    const registry = new ProviderRegistry()
    const hub = new RemoteHub({ registry, token: 'secreto', longPollMs: 20, sweepIntervalMs: 0 })
    const api = nodeHandler((req) => hub.fetch(req))
    const server = createServer((req, res) => {
      void api.handle(req, res).then((handled) => {
        if (!handled) res.writeHead(404).end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const { port } = server.address() as AddressInfo
    const client = new HostClient({
      runnerUrl: `http://127.0.0.1:${port}`,
      token: 'secreto',
      name: 'laptop',
      maxConcurrent: 1,
      accepts: [],
      run: async () => ({ status: 'output', output: { outcome: 'success' } }),
      retryMs: 10,
    })
    client.start()
    try {
      for (let i = 0; i < 100 && !registry.resolve('remote:laptop'); i++) await Bun.sleep(10)
      expect(registry.resolve('remote:laptop')?.workspace).toBe('runner')
      const other = await fetch(`http://127.0.0.1:${port}/api/otra`)
      expect(other.status).toBe(404)
    } finally {
      await client.stop()
      hub.close()
      server.close()
    }
  })
})
