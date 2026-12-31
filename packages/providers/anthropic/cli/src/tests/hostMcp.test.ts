import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { launchCli, mcpGuardViolation } from '../CliLauncher.js'
import { mergeClaudeCliConfig } from '../config.js'
import {
  mcpAllowlistHook,
  mcpToolPrefix,
  type SessionSpec,
  writeSessionFiles,
} from '../SessionFiles.js'
import type { Launcher, LaunchSpec } from '../sessions/CliSession.js'
import {
  HOST_MCP_TESTED_CLI,
  hostMcpCliNotice,
  hostMcpServers,
  userConfigPath,
} from '../sessions/hostMcp.js'

const ENDPOINTS = {
  mcp: 'http://127.0.0.1:1/mcp/t',
  hooks: 'http://127.0.0.1:1/hooks/t',
  upstream: 'http://127.0.0.1:1/up/t',
  upstreams: ['github-mcp'],
}

/** La config de usuario de una persona: su Slack, su base y el navegador que el host sí presta. */
const USER_CONFIG = {
  mcpServers: {
    slack: { type: 'http', url: 'https://slack.example/mcp', headers: { Authorization: 'x' } },
    'postgres-stg': { type: 'stdio', command: 'pg-mcp', args: ['--dsn', 'postgres://…'] },
    playwright: { type: 'stdio', command: 'playwright-mcp', args: ['--headless'] },
  },
  projects: { '/w/repo': { mcpServers: { 'del-proyecto': { type: 'stdio', command: 'x' } } } },
}

async function userConfig(content: unknown = USER_CONFIG): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'host-mcp-'))
  const path = join(dir, '.claude.json')
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content))
  return path
}

const SPEC: SessionSpec = {
  endpoints: ENDPOINTS,
  systemPrompts: [],
  exits: ['submit_done'],
  mcpServers: [
    { id: 'github-mcp', config: { type: 'http', url: 'https://gh.example/mcp' } },
    { id: 'github-actions-mcp', config: { type: 'http', url: 'https://gh.example/actions' } },
  ],
  env: {},
  disallowedTools: [],
  args: [],
  session: { id: 's', resume: false },
}

async function mcpOf(files: { argv: string[] }): Promise<Record<string, unknown>> {
  const path = files.argv[files.argv.indexOf('--mcp-config') + 1] as string
  return JSON.parse(await readFile(path, 'utf8')).mcpServers
}

describe('los MCP del host que ve la sesión (hostMcp)', () => {
  it('con hostMcp: --strict-mcp-config y en el --mcp-config sólo la corrida, el agente y los nombrados', async () => {
    const host = await hostMcpServers(['playwright'], await userConfig())
    const files = await writeSessionFiles({ ...SPEC, hostMcp: host })
    expect(files.argv).toContain('--strict-mcp-config')
    const servers = await mcpOf(files)
    expect(Object.keys(servers).sort()).toEqual(
      ['github-actions-mcp', 'github-mcp', 'ia-flow', 'playwright'].sort(),
    )
    expect(servers.playwright).toEqual(USER_CONFIG.mcpServers.playwright)
    await files.cleanup()
  })

  it('hostMcp: [] es sólo la corrida y los del agente: ningún MCP de la persona', async () => {
    const files = await writeSessionFiles({ ...SPEC, hostMcp: await hostMcpServers([]) })
    expect(files.argv).toContain('--strict-mcp-config')
    expect(Object.keys(await mcpOf(files)).sort()).toEqual(
      ['github-actions-mcp', 'github-mcp', 'ia-flow'].sort(),
    )
    await files.cleanup()
  })

  it('con hostMcp, también sin Chrome ni los plugins del propio CLI que traen un MCP', async () => {
    const files = await writeSessionFiles({ ...SPEC, hostMcp: {} })
    expect(files.argv).toContain('--no-chrome')
    const settingsPath = files.argv[files.argv.indexOf('--settings') + 1] as string
    const settings = JSON.parse(await readFile(settingsPath, 'utf8'))
    expect(settings.enabledPlugins).toEqual({ 'cc-plugin-easel@builtin': false })
    await files.cleanup()
  })

  it('sin hostMcp, como hoy: sin --strict-mcp-config', async () => {
    const files = await writeSessionFiles(SPEC)
    expect(files.argv).not.toContain('--strict-mcp-config')
    expect(files.argv).not.toContain('--no-chrome')
    const settingsPath = files.argv[files.argv.indexOf('--settings') + 1] as string
    expect(JSON.parse(await readFile(settingsPath, 'utf8')).enabledPlugins).toBeUndefined()
    await files.cleanup()
  })

  it('sólo se copian de mcpServers de usuario: no los de un proyecto de la config', async () => {
    await expect(hostMcpServers(['del-proyecto'], await userConfig())).rejects.toThrow(
      /"del-proyecto" no está en el mcpServers/,
    )
  })

  it('falla cerrado: sin config, no JSON, sin mcpServers o un nombre que no está', async () => {
    await expect(hostMcpServers(['x'], '/no/existe/.claude.json')).rejects.toThrow(/no pude leer/)
    await expect(hostMcpServers(['x'], await userConfig('{ roto'))).rejects.toThrow(
      /no es JSON válido/,
    )
    await expect(hostMcpServers(['x'], await userConfig({ other: 1 }))).rejects.toThrow(
      /no tiene un mcpServers/,
    )
    await expect(hostMcpServers(['slak'], await userConfig())).rejects.toThrow(/"slak" no está/)
    // Lo heredado de Object no es un servidor del host.
    for (const inherited of ['constructor', '__proto__', 'toString']) {
      await expect(hostMcpServers([inherited], await userConfig())).rejects.toThrow(/no está/)
    }
  })

  it('un nombre que choca con un MCP de la corrida no se lanza y no deja archivos', async () => {
    // Una marca en el `--settings` de ESTA llamada: otras pruebas crean carpetas parecidas a la vez.
    const mark = `hostmcp-leak-${process.pid}-${Date.now()}`
    await expect(
      writeSessionFiles({
        ...SPEC,
        env: { MARK: mark },
        hostMcp: { 'github-mcp': { type: 'stdio', command: 'x' } },
      }),
    ).rejects.toThrow(/"github-mcp" choca con un MCP de la corrida/)
    const leaked: string[] = []
    for (const name of await readdir(tmpdir())) {
      if (!name.startsWith('ia-flow-claude-')) continue
      const settings = await readFile(join(tmpdir(), name, 'settings.json'), 'utf8').catch(() => '')
      if (settings.includes(mark)) leaked.push(name)
    }
    expect(leaked).toEqual([])
  })

  it('la config de usuario es la de CLAUDE_CONFIG_DIR si está, si no la del home', () => {
    expect(userConfigPath({ CLAUDE_CONFIG_DIR: '/c' })).toBe('/c/.claude.json')
    expect(userConfigPath({})).toMatch(/\/\.claude\.json$/)
  })
})

describe('la lista de permitidos de MCP (PreToolUse, falla cerrado)', () => {
  const allowed = ['ia-flow', 'github-mcp', 'github-actions-mcp', 'playwright']
  const matches = (tool: string) =>
    new RegExp(mcpAllowlistHook(allowed).matcher as string).test(tool)

  it('niega las tools de cualquier MCP que no es de la corrida', () => {
    for (const tool of [
      'mcp__claude-in-chrome__navigate',
      'mcp__computer-use__screenshot',
      'mcp__claude_ai_Slack__send_message',
      'mcp__plugin_slack_slack__slack_send_message',
      'mcp__easel__draw',
      'mcp__ide__getDiagnostics',
      'mcp__github-mcp-evil__x',
      'mcp__ia-flow2__submit_done',
      // Leen recursos de cualquier servidor cargado y no empiezan por `mcp__`.
      'ListMcpResourcesTool',
      'ReadMcpResourceTool',
      // Invoca los prompts de un servidor (`/mcp__<servidor>__<prompt>`).
      'SlashCommand',
    ]) {
      expect(matches(tool), tool).toBe(true)
    }
    // Lo que se parece no cuenta: el matcher está anclado.
    expect(matches('ReadMcpResourceToolX')).toBe(false)
  })

  it('deja las de la corrida, las del agente y las que presta el host, y las tools que no son MCP', () => {
    for (const tool of [
      'mcp__ia-flow__submit_done',
      'mcp__github-mcp__create_pull_request',
      'mcp__github-actions-mcp__get_job_logs',
      'mcp__playwright__browser_navigate',
      'Bash',
      'Read',
    ]) {
      expect(matches(tool), tool).toBe(false)
    }
  })

  it('el matcher compila también con la flag u, y el hook niega sin red: JSON y exit 2', async () => {
    const hook = mcpAllowlistHook(['we ird.name', 'ok'])
    expect(() => new RegExp(hook.matcher as string, 'u')).not.toThrow()
    expect(mcpToolPrefix('we ird.name')).toBe('we_ird_name')
    const command = (hook.hooks as { command: string }[])[0]?.command as string
    expect(command).not.toMatch(/curl|http/)
    // Corre el comando como lo correría el CLI: sale con 2 (bloquea aunque no lea el JSON), con el
    // motivo en stderr y el JSON de deny en stdout.
    const run = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve) => {
        // Sin escribirle stdin: el hook no lo lee y sale enseguida (escribirle daría EPIPE).
        const child = execFile('/bin/sh', ['-c', command], (error, stdout, stderr) =>
          resolve({ code: error ? (error.code as number) : 0, stdout, stderr }),
        )
        child.stdin?.end()
      },
    )
    expect(run.code).toBe(2)
    expect(run.stderr).toMatch(/Este MCP no es de la corrida/)
    expect(JSON.parse(run.stdout).hookSpecificOutput).toMatchObject({
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
    })
  })

  it('con hostMcp, el --settings lleva el hook ANTES del del canal, con los MCP del --mcp-config', async () => {
    const files = await writeSessionFiles({ ...SPEC, hostMcp: {} })
    const settingsPath = files.argv[files.argv.indexOf('--settings') + 1] as string
    const pre = JSON.parse(await readFile(settingsPath, 'utf8')).hooks.PreToolUse
    expect(pre).toHaveLength(2)
    expect(pre[0].matcher).toBe(
      '^(?:mcp__(?!(?:ia-flow|github-mcp|github-actions-mcp)__).*|ListMcpResourcesTool|ReadMcpResourceTool|SlashCommand)$',
    )
    expect(pre[1].matcher).toBe('.*')
    await files.cleanup()
  })

  it('sin hostMcp, sólo el hook del canal (como hoy)', async () => {
    const files = await writeSessionFiles(SPEC)
    const settingsPath = files.argv[files.argv.indexOf('--settings') + 1] as string
    expect(JSON.parse(await readFile(settingsPath, 'utf8')).hooks.PreToolUse).toHaveLength(1)
    await files.cleanup()
  })
})

describe('la versión del CLI con la que se probó hostMcp', () => {
  it('avisa si no es la probada, o si no se pudo leer', () => {
    expect(hostMcpCliNotice(`${HOST_MCP_TESTED_CLI} (Claude Code)`)).toBeUndefined()
    expect(hostMcpCliNotice('2.1.999 (Claude Code)')).toMatch(/este host tiene 2\.1\.999/)
    expect(hostMcpCliNotice('')).toMatch(/no se pudo leer/)
  })
})

describe('hostMcp sólo sale de la config del host', () => {
  it('un agente no la puede apagar ni ampliar', () => {
    expect(mergeClaudeCliConfig({ hostMcp: [] }, { hostMcp: ['slack'] }).hostMcp).toEqual([])
    expect(mergeClaudeCliConfig({}, { hostMcp: ['slack'] }).hostMcp).toBeUndefined()
    expect(mergeClaudeCliConfig({ hostMcp: ['playwright'] }, { model: 'opus' }).hostMcp).toEqual([
      'playwright',
    ])
  })

  it('con hostMcp, args no puede traer flags que lo pisen', async () => {
    for (const flag of [
      '--mcp-config',
      '--strict-mcp-config',
      '--settings=x',
      '--setting-sources',
      '--chrome',
      '--ide',
      '--plugin-dir=/x',
    ]) {
      expect(mcpGuardViolation([flag], 'hostMcp')).toMatch(/con hostMcp no se acepta/)
    }
    // Sólo con hostMcp: rejectProjectMcp sigue como antes.
    expect(mcpGuardViolation(['--chrome'])).toBeUndefined()
    let launched: LaunchSpec | undefined
    const launcher: Launcher = {
      launch: async (spec) => {
        launched = spec
        throw new Error('no debería lanzar')
      },
    }
    const base = {
      endpoints: ENDPOINTS,
      cwd: tmpdir(),
      label: 'implementer-task-1',
      prompt: 'p',
      systemPrompts: [],
      exits: ['submit_done'],
      mcpServers: [],
      session: { id: 's', resume: false },
      launchers: { print: launcher, tmux: launcher },
    }
    await expect(
      launchCli({ ...base, config: { hostMcp: [], args: ['--mcp-config', '/tmp/x.json'] } }),
    ).rejects.toThrow(/args trae --mcp-config, que con hostMcp no se acepta/)
    await expect(
      launchCli({ ...base, config: { hostMcp: [], env: { ENABLE_CLAUDEAI_MCP_SERVERS: '1' } } }),
    ).rejects.toThrow(/env trae ENABLE_CLAUDEAI_MCP_SERVERS, que con hostMcp no se acepta/)
    expect(launched).toBeUndefined()
  })
})
