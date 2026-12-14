import { readFileSync } from 'node:fs'
import { createEvent, EventBus, type ProviderRunContext, type Tool } from '@ia-flow/agent-engine'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { ClaudeCliProvider } from '../ClaudeCliProvider.js'
import { RunServer } from '../RunServer.js'
import type { CliSession, Launcher, LaunchSpec, SessionExit } from '../sessions/CliSession.js'
import { sessionName, shellQuote } from '../sessions/TmuxLauncher.js'

const server = new RunServer()
afterAll(() => server.stop())

const flag = (argv: string[], name: string) => argv[argv.indexOf(name) + 1] ?? ''

/** Un "CLI" de mentira: lee su `--mcp-config` y hace lo que le pide el guion contra el MCP real. */
class FakeCli implements Launcher {
  readonly launched: LaunchSpec[] = []
  constructor(
    private readonly script: (mcpUrl: string, spec: LaunchSpec) => Promise<SessionExit | undefined>,
  ) {}

  async launch(spec: LaunchSpec): Promise<CliSession> {
    this.launched.push({ ...spec, argv: [...spec.argv] })
    const config = JSON.parse(readFileSync(flag(spec.argv, '--mcp-config'), 'utf-8'))
    const url = config.mcpServers['ia-flow'].url as string
    let closed = false
    const exited = this.script(url, spec).then((exit) => exit ?? new Promise<SessionExit>(() => {}))
    return {
      exited,
      describe: 'fake',
      close: async () => {
        closed = true
      },
      get closedFlag() {
        return closed
      },
    } as CliSession
  }
}

const rpc = (url: string, method: string, params: Record<string, unknown> = {}) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }).then((res) => res.json())

const submit: Tool = {
  name: 'submit_done',
  description: 'terminar',
  inputSchema: { type: 'object' },
  handler: () => 'ok',
  terminal: true,
}

function runContext(overrides: Partial<ProviderRunContext> = {}): ProviderRunContext & {
  saved: unknown[]
} {
  const saved: unknown[] = []
  return {
    agentId: 'implementer',
    prompt: 'implementá X',
    systemPrompts: ['Sos un implementador.'],
    variables: {},
    providerConfig: {},
    mcpServers: [
      {
        id: 'github-mcp',
        config: { type: 'http', url: 'https://mcp.example', authorizationToken: () => 'gh-token' },
      },
    ],
    tools: [submit],
    ctx: {
      event: createEvent('build', { number: 7 }),
      steps: {},
      bus: new EventBus(),
      pipelineId: 'build',
    },
    saveConversation: (conversation) => saved.push(conversation),
    ...overrides,
    saved,
  }
}

const provider = (cli: FakeCli, extra: Record<string, unknown> = {}) =>
  new ClaudeCliProvider({
    id: 'claude-cli',
    cwd: async () => '/tmp/worktree',
    server,
    launchers: { print: cli, tmux: cli },
    model: 'opus',
    ...extra,
  })

describe('ClaudeCliProvider', () => {
  it('runs a session whose MCP serves the agent tools, and ends when a terminal tool is called', async () => {
    const cli = new FakeCli(async (url) => {
      await rpc(url, 'initialize')
      const listed = await rpc(url, 'tools/list')
      expect(listed.result.tools.map((t: { name: string }) => t.name)).toEqual(['submit_done'])
      await rpc(url, 'tools/call', { name: 'submit_done', arguments: {} })
      return undefined
    })
    const ctx = runContext()

    const output = await provider(cli).run(ctx)

    expect(output.outcome).toBe('success')
    const sessionId = (output.conversation as { sessionId: string }).sessionId
    expect(ctx.saved).toEqual([{ sessionId }])
    const [spec] = cli.launched
    expect(spec?.cwd).toBe('/tmp/worktree')
    expect(spec?.label).toBe('implementer-task-7')
    expect(flag(spec?.argv ?? [], '--session-id')).toBe(sessionId)
    expect(flag(spec?.argv ?? [], '--model')).toBe('opus')
    expect(spec?.argv).toContain('--dangerously-skip-permissions')
  })

  it('writes the system prompt, the hooks and the external MCPs the CLI reads', async () => {
    let files: { sysprompt: string; settings: any; mcp: any; prompt: string } | undefined
    const cli = new FakeCli(async (url, spec) => {
      files = {
        sysprompt: readFileSync(flag(spec.argv, '--append-system-prompt-file'), 'utf-8'),
        settings: JSON.parse(readFileSync(flag(spec.argv, '--settings'), 'utf-8')),
        mcp: JSON.parse(readFileSync(flag(spec.argv, '--mcp-config'), 'utf-8')),
        prompt: readFileSync(spec.promptFile, 'utf-8'),
      }
      await rpc(url, 'tools/call', { name: 'submit_done', arguments: {} })
      return undefined
    })

    const ctx = runContext()
    ctx.mcpServers.push({
      id: 'static-mcp',
      config: { type: 'http', url: 'https://static.example', authorizationToken: 'fijo' },
    })
    await provider(cli, { env: { FOO: 'bar' } }).run(ctx)

    expect(files?.prompt).toBe('implementá X')
    expect(files?.sysprompt).toMatch(/^Sos un implementador\.\n\n## Sesión desatendida/)
    expect(files?.sysprompt).toContain('`mcp__ia-flow__submit_done`')
    expect(files?.settings.env).toMatchObject({ FOO: 'bar' })
    expect(Object.keys(files?.settings.hooks)).toEqual(
      expect.arrayContaining(['PreToolUse', 'PostToolUse', 'Stop']),
    )
    expect(files?.settings.hooks.PostToolUse[0].hooks[0].command).toMatch(
      /curl .*\/hooks\/[0-9a-f-]+\/PostToolUse' \|\| true$/,
    )
    // Un token renovable va por el servidor local; uno fijo, como header.
    expect(files?.mcp.mcpServers['github-mcp']).toEqual({
      type: 'http',
      url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/upstream\/[0-9a-f-]+\/github-mcp$/),
    })
    expect(files?.mcp.mcpServers['static-mcp']).toEqual({
      type: 'http',
      url: 'https://static.example',
      headers: { Authorization: 'Bearer fijo' },
    })
  })

  describe('the time limit the agent sees', () => {
    const START = Date.UTC(2026, 11, 13, 10, 0, 0)
    afterEach(() => {
      vi.useRealTimers()
    })
    const systemPromptOf = async (providerConfig: Record<string, unknown> = {}) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(START)
      let sysprompt = ''
      const cli = new FakeCli(async (url, spec) => {
        sysprompt = readFileSync(flag(spec.argv, '--append-system-prompt-file'), 'utf-8')
        await rpc(url, 'tools/call', { name: 'submit_done', arguments: {} })
        return undefined
      })
      await provider(cli).run(runContext({ providerConfig }))
      return sysprompt
    }

    it('the system prompt says the limit and the UTC cut-off time, 120 min by default', async () => {
      const sysprompt = await systemPromptOf()
      expect(sysprompt).toMatch(/^Sos un implementador\.\n\n## Sesión desatendida/)
      expect(sysprompt).toContain('**120 min**: se corta a las 12:00 UTC (`2026-12-13T12:00:00Z`)')
      // La nota desatendida sigue siendo lo último, con el brief al final.
      expect(sysprompt.trimEnd()).toMatch(/La hora actual: `date -u`\.$/)
    })

    it('follows the effective timeoutMinutes of the agent', async () => {
      const sysprompt = await systemPromptOf({ timeoutMinutes: 90 })
      expect(sysprompt).toContain('**90 min**: se corta a las 11:30 UTC (`2026-12-13T11:30:00Z`)')
    })

    it('PostToolUse warns near the cut-off, once per threshold', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(START)
      const hooks: unknown[] = []
      const cli = new FakeCli(async (url, spec) => {
        const settings = JSON.parse(readFileSync(flag(spec.argv, '--settings'), 'utf-8'))
        const command = settings.hooks.PostToolUse[0].hooks[0].command as string
        const hookUrl = command.match(/'(http[^']+)'/)?.[1] ?? ''
        const postToolUse = () =>
          fetch(hookUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ tool_name: 'Bash', tool_use_id: 't1' }),
          }).then((res) => res.json())
        hooks.push(await postToolUse())
        // Una corrida de 1 min avisa a ≤15 s (25 %) y a ≤6 s (10 %) del corte.
        vi.setSystemTime(START + 50_000)
        hooks.push(await postToolUse())
        hooks.push(await postToolUse())
        vi.setSystemTime(START + 56_000)
        hooks.push(await postToolUse())
        await rpc(url, 'tools/call', { name: 'submit_done', arguments: {} })
        return undefined
      })

      const output = await provider(cli).run(runContext({ providerConfig: { timeoutMinutes: 1 } }))

      expect(output.outcome).toBe('success')
      const warning = {
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          additionalContext: expect.stringContaining('te quedan ~1 min (corte a las 10:01 UTC)'),
        },
      }
      expect(hooks).toEqual([{}, warning, {}, warning])
    })

    it('the session is cut at the announced time, not timeoutMinutes after launching it', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(START)
      // Lanzar la sesión "tardó" casi todo el plazo: el corte llega a la hora anunciada.
      const cli = new FakeCli(async () => {
        vi.setSystemTime(START + 60_000 - 100)
        return undefined
      })

      const output = await provider(cli).run(runContext({ providerConfig: { timeoutMinutes: 1 } }))

      expect(output).toEqual({ outcome: 'error', summary: 'la sesión del CLI superó 1 min' })
    })
  })

  it('a refreshable MCP gets the token of the moment, and a 401 forces a new one and retries once', async () => {
    const seen: Array<{ url: string; auth: string | null; session: string | null; body: string }> =
      []
    const upstream = (async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers)
      seen.push({
        url,
        auth: headers.get('authorization'),
        session: headers.get('mcp-session-id'),
        body: new TextDecoder().decode(init.body as Uint8Array),
      })
      if (headers.get('authorization') !== 'Bearer nuevo')
        return new Response('nope', { status: 401 })
      return new Response('{"jsonrpc":"2.0","id":1,"result":{}}', {
        headers: { 'content-type': 'application/json', 'mcp-session-id': 's-2' },
      })
    }) as typeof fetch
    const local = new RunServer(upstream)
    const forced: boolean[] = []
    let reply: { status: number; session: string | null; body: string } | undefined
    const cli = new FakeCli(async (url, spec) => {
      const config = JSON.parse(readFileSync(flag(spec.argv, '--mcp-config'), 'utf-8'))
      const res = await fetch(`${config.mcpServers['github-mcp'].url}?x=1`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': 's-1' },
        body: '{"jsonrpc":"2.0","id":1,"method":"initialize"}',
      })
      reply = {
        status: res.status,
        session: res.headers.get('mcp-session-id'),
        body: await res.text(),
      }
      await rpc(url, 'tools/call', { name: 'submit_done', arguments: {} })
      return undefined
    })

    try {
      await provider(cli, { server: local }).run(
        runContext({
          mcpServers: [
            {
              id: 'github-mcp',
              config: {
                type: 'http',
                url: 'https://mcp.example/mcp/',
                authorizationToken: ({ force = false }: { force?: boolean } = {}) => {
                  forced.push(force)
                  return force ? 'nuevo' : 'vencido'
                },
              },
            },
          ],
        }),
      )
    } finally {
      local.stop()
    }

    expect(forced).toEqual([false, true])
    expect(seen.map((r) => r.auth)).toEqual(['Bearer vencido', 'Bearer nuevo'])
    expect(seen[1]).toMatchObject({
      url: 'https://mcp.example/mcp/?x=1',
      session: 's-1',
      body: '{"jsonrpc":"2.0","id":1,"method":"initialize"}',
    })
    expect(reply).toEqual({
      status: 200,
      session: 's-2',
      body: '{"jsonrpc":"2.0","id":1,"result":{}}',
    })
  })

  it('resumes the saved session with what happened as the prompt', async () => {
    let prompt = ''
    const cli = new FakeCli(async (url, spec) => {
      prompt = readFileSync(spec.promptFile, 'utf-8')
      await rpc(url, 'tools/call', { name: 'submit_done', arguments: {} })
      return undefined
    })

    const output = await provider(cli).run(
      runContext({ resume: { conversation: { sessionId: 's-1' }, message: 'Llegó el CI verde.' } }),
    )

    expect(flag(cli.launched[0]?.argv ?? [], '--resume')).toBe('s-1')
    expect(cli.launched[0]?.argv).not.toContain('--session-id')
    expect(prompt).toBe('[Continuación de tu turno]\nLlegó el CI verde.\n\nSeguí donde quedaste.')
    expect(output.conversation).toEqual({ sessionId: 's-1' })
  })

  it('after a restart, closes the orphan session before resuming, and saves where the new one runs', async () => {
    const closed: unknown[] = []
    const cli = new FakeCli(async (url) => {
      await rpc(url, 'tools/call', { name: 'submit_done', arguments: {} })
      return undefined
    })
    const launch = cli.launch.bind(cli)
    cli.launch = async (spec) => ({
      ...(await launch(spec)),
      ref: { kind: 'tmux' as const, name: 'iaflow-implementer-task-7-2' },
    })
    const ctx = runContext({
      resume: {
        conversation: {
          sessionId: 's-1',
          session: { kind: 'tmux', name: 'iaflow-implementer-task-7' },
        },
        message: 'El runner se reinició.',
      },
    })

    await provider(cli, {
      closeOrphan: async (ref: unknown) => {
        closed.push(ref)
        return true
      },
    }).run(ctx)

    expect(closed).toEqual([{ kind: 'tmux', name: 'iaflow-implementer-task-7' }])
    expect(flag(cli.launched[0]?.argv ?? [], '--resume')).toBe('s-1')
    expect(ctx.saved.at(-1)).toEqual({
      sessionId: 's-1',
      session: { kind: 'tmux', name: 'iaflow-implementer-task-7-2' },
    })
  })

  it('a session that ends without closing the turn is an error with its output', async () => {
    const cli = new FakeCli(async () => ({ code: 1, output: 'Invalid API key' }))
    const output = await provider(cli).run(runContext())
    expect(output.outcome).toBe('error')
    expect(output.summary).toContain('Invalid API key')
  })

  it('a run cut from outside (its signal) closes the session and says why', async () => {
    const cli = new FakeCli(async () => undefined)
    const controller = new AbortController()
    const running = provider(cli).run(runContext({ signal: controller.signal }))
    for (let i = 0; i < 100 && cli.launched.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    controller.abort('el runner cerró la corrida')
    const output = await running
    expect(output).toMatchObject({
      outcome: 'error',
      summary: 'la sesión del CLI se cortó desde afuera: el runner cerró la corrida',
    })
  })

  describe('disallowedTools', () => {
    const closing = () =>
      new FakeCli(async (url) => {
        await rpc(url, 'tools/call', { name: 'submit_done', arguments: {} })
        return undefined
      })
    const launchedWith = async (
      providerExtra: Record<string, unknown>,
      providerConfig: Record<string, unknown> = {},
    ) => {
      const cli = closing()
      await provider(cli, providerExtra).run(runContext({ providerConfig }))
      return cli.launched[0]?.argv ?? []
    }

    it('print hides the background tools, which nobody wakes the model up from', async () => {
      const argv = await launchedWith({ mode: 'print' })
      expect(flag(argv, '--disallowedTools')).toBe(
        'Monitor,ScheduleWakeup,CronCreate,CronDelete,CronList',
      )
    })

    it('tmux keeps every tool: the session stays alive to be woken up', async () => {
      const argv = await launchedWith({ mode: 'tmux' })
      expect(argv).not.toContain('--disallowedTools')
    })

    it('the provider config replaces the mode default, and the agent replaces the provider', async () => {
      expect(
        flag(await launchedWith({ disallowedTools: ['WebSearch'] }), '--disallowedTools'),
      ).toBe('WebSearch')
      expect(
        flag(
          await launchedWith({ disallowedTools: ['WebSearch'] }, { disallowedTools: ['Task'] }),
          '--disallowedTools',
        ),
      ).toBe('Task')
      expect(await launchedWith({ mode: 'print' }, { disallowedTools: [] })).not.toContain(
        '--disallowedTools',
      )
    })
  })

  it('rejects a providerConfig with keys of another provider', async () => {
    const cli = new FakeCli(async () => undefined)
    await expect(
      provider(cli).run(runContext({ providerConfig: { maxTokens: 1 } })),
    ).rejects.toThrow(/claude-cli inválido/)
  })
})

describe('tmux helpers', () => {
  it('names sessions without tmux separators and quotes shell args', () => {
    expect(sessionName('implementer-task-7')).toBe('iaflow-implementer-task-7')
    expect(sessionName('a:b.c')).toBe('iaflow-a-b-c')
    expect(shellQuote("it's")).toBe(`'it'\\''s'`)
  })
})
