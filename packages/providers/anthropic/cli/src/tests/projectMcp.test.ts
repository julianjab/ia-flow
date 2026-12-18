import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { launchCli, mcpGuardViolation } from '../CliLauncher.js'
import { mergeClaudeCliConfig } from '../config.js'
import { writeSessionFiles } from '../SessionFiles.js'
import type { Launcher } from '../sessions/CliSession.js'
import { projectMcpServers } from '../sessions/projectMcp.js'
import { acceptTrustDialog, isProjectMcpDialog } from '../sessions/trustDialog.js'

const ENDPOINTS = {
  mcp: 'http://127.0.0.1:1/mcp/t',
  hooks: 'http://127.0.0.1:1/hooks/t',
  upstream: 'http://127.0.0.1:1/up/t',
  upstreams: [],
}
const WEIRD = 'we"ird\nname \' $(id)'

/** home/ > org/ > repo/ (el worktree), con un `.mcp.json` en cada nivel y uno arriba del home. */
async function tree() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mcp-')))
  const home = join(root, 'home')
  const org = join(home, 'org')
  const repo = join(org, 'repo')
  await mkdir(repo, { recursive: true })
  const json = (servers: Record<string, unknown>) => JSON.stringify({ mcpServers: servers })
  await writeFile(join(root, '.mcp.json'), json({ 'above-home': {} }))
  await writeFile(join(home, '.mcp.json'), json({ 'in-home': {} }))
  await writeFile(join(org, '.mcp.json'), json({ parent: {} }))
  await writeFile(join(repo, '.mcp.json'), json({ repo: {}, [WEIRD]: {} }))
  return { root, home, org, repo }
}

describe('los MCP que define el repo (rejectProjectMcp)', () => {
  it('junta los del worktree y los de arriba, hasta el home (incluido) y no más', async () => {
    const { home, repo } = await tree()
    expect((await projectMcpServers(repo, home)).sort()).toEqual(
      ['in-home', 'parent', 'repo', WEIRD].sort(),
    )
  })

  it('sigue el realpath del worktree: un symlink no lleva a recorrer otras carpetas', async () => {
    const { root, home, repo } = await tree()
    const link = join(root, 'link-to-repo')
    await symlink(repo, link)
    expect((await projectMcpServers(link, home)).sort()).toEqual(
      ['in-home', 'parent', 'repo', WEIRD].sort(),
    )
  })

  it('falla cerrado: un .mcp.json que no es JSON, raro o un symlink', async () => {
    for (const [content, error] of [
      ['{ esto no es json', /no es JSON válido/],
      ['[1, 2]', /no es un objeto/],
      ['{"mcpServers": [1]}', /mcpServers no es un objeto/],
    ] as const) {
      const { home, repo } = await tree()
      await writeFile(join(repo, '.mcp.json'), content)
      await expect(projectMcpServers(repo, home)).rejects.toThrow(error)
    }
    const { root, home, repo } = await tree()
    await writeFile(join(root, 'elsewhere.json'), '{"mcpServers":{"x":{}}}')
    await rm(join(repo, '.mcp.json'))
    await symlink(join(root, 'elsewhere.json'), join(repo, '.mcp.json'))
    await expect(projectMcpServers(repo, home)).rejects.toThrow(/es un symlink/)
  })

  it('los nombres van al --settings como JSON, tal cual (nada por la línea de comandos)', async () => {
    const files = await writeSessionFiles({
      endpoints: ENDPOINTS,
      systemPrompts: [],
      exits: ['submit_done'],
      mcpServers: [],
      env: {},
      disallowedTools: [],
      args: [],
      session: { id: 's', resume: false },
      rejectedProjectMcp: ['repo', WEIRD],
    })
    const settingsPath = files.argv[files.argv.indexOf('--settings') + 1] as string
    const settings = JSON.parse(await readFile(settingsPath, 'utf8'))
    expect(settings.disabledMcpjsonServers).toEqual(['repo', WEIRD])
    expect(settings.enableAllProjectMcpServers).toBe(false)
    expect(files.argv.join(' ')).not.toContain('we"ird')
    await files.cleanup()
  })

  it('sin rejectProjectMcp, el --settings no los menciona (como hoy)', async () => {
    const files = await writeSessionFiles({
      endpoints: ENDPOINTS,
      systemPrompts: [],
      exits: ['submit_done'],
      mcpServers: [],
      env: {},
      disallowedTools: [],
      args: [],
      session: { id: 's', resume: false },
    })
    const settingsPath = files.argv[files.argv.indexOf('--settings') + 1] as string
    const settings = JSON.parse(await readFile(settingsPath, 'utf8'))
    expect(settings.disabledMcpjsonServers).toBeUndefined()
    await files.cleanup()
  })

  it('un .mcp.json roto hace fallar el lanzamiento antes de abrir la sesión', async () => {
    const { repo } = await tree()
    await writeFile(join(repo, '.mcp.json'), '{ roto')
    let launched = false
    const launcher: Launcher = {
      launch: async () => {
        launched = true
        throw new Error('no debería lanzar')
      },
    }
    await expect(
      launchCli({
        endpoints: ENDPOINTS,
        cwd: repo,
        label: 'implementer-task-1',
        prompt: 'p',
        systemPrompts: [],
        exits: ['submit_done'],
        mcpServers: [],
        config: { mode: 'tmux', rejectProjectMcp: true },
        session: { id: 's', resume: false },
        launchers: { print: launcher, tmux: launcher },
      }),
    ).rejects.toThrow(/no es JSON válido/)
    expect(launched).toBe(false)
  })
})

describe('el diálogo que pide aprobar un MCP del repo', () => {
  const MCP = `  New MCP server found in this project: playwright
  MCP servers may execute code or access system resources.
    Use this MCP server
    Use this and all future MCP servers in this project
  ❯ Continue without using this MCP server
  Enter to confirm · Esc to cancel`
  const watch = (screens: string[], rejectProjectMcp: boolean) => {
    let i = 0
    const sent: string[] = []
    const refused: string[] = []
    return {
      sent,
      refused,
      watch: {
        capture: async () => screens[Math.min(i++, screens.length - 1)] as string,
        confirm: async () => {
          sent.push('Enter')
        },
        down: async () => {
          sent.push('Down')
        },
        refuse: async (reason: string) => {
          refused.push(reason)
        },
        rejectProjectMcp,
        pollMs: 10,
        timeoutMs: 100,
        sleep: async () => {},
      },
    }
  }

  it('con rejectProjectMcp no se acepta: la sesión se cierra con el motivo', async () => {
    const { sent, refused, watch: w } = watch([MCP], true)
    expect(await acceptTrustDialog(w)).toBe(false)
    expect(sent).toEqual([])
    expect(refused[0]).toMatch(/servidor MCP del .mcp.json del repo/)
  })

  it('también si aparece después de aceptar la confianza', async () => {
    const trust = `Accessing workspace:\n\n/w/repo\n\nQuick safety check\n\n  No, exit\n❯ Yes, I trust this folder`
    const { sent, refused, watch: w } = watch([trust, '', MCP], true)
    expect(await acceptTrustDialog({ ...w, expectedPath: '/w/repo' })).toBe(false)
    expect(sent).toEqual(['Enter'])
    expect(refused).toHaveLength(1)
  })

  it('sin rejectProjectMcp no se toca (como hoy)', async () => {
    const { sent, refused, watch: w } = watch([MCP], false)
    expect(await acceptTrustDialog(w)).toBe(false)
    expect(sent).toEqual([])
    expect(refused).toEqual([])
  })
})

describe('rejectProjectMcp sólo sale de la config del host', () => {
  it('un agente no la puede apagar ni prender', () => {
    expect(
      mergeClaudeCliConfig({ rejectProjectMcp: true }, { rejectProjectMcp: false })
        .rejectProjectMcp,
    ).toBe(true)
    expect(mergeClaudeCliConfig({}, { rejectProjectMcp: true }).rejectProjectMcp).toBeUndefined()
  })
})

describe('un .mcp.json que no es del usuario del host', () => {
  it('no hace fallar: si está roto se ignora, y los servidores de los que están bien se rechazan', async () => {
    const { home, org, repo } = await tree()
    await writeFile(join(org, '.mcp.json'), '{ roto')
    // Todos los archivos «de otro usuario»: el roto no tira, el resto sigue.
    expect((await projectMcpServers(repo, home, -1)).sort()).toEqual(
      ['in-home', 'repo', WEIRD].sort(),
    )
    // Del usuario del host, el mismo archivo roto sí hace fallar.
    await expect(projectMcpServers(repo, home)).rejects.toThrow(/no es JSON válido/)
  })
})

describe('el diálogo de MCP se reconoce anclado', () => {
  it('las dos formas, con su menú', () => {
    expect(
      isProjectMcpDialog(`  2 new MCP servers found in this project
  MCP servers may execute code or access system resources.
  ❯ [✔] playwright
    [✔] zzrepo
  Enter to confirm · Esc to cancel`),
    ).toBe(true)
  })

  it('un texto que sólo lo menciona (un README que el agente lee) no es el diálogo', () => {
    expect(
      isProjectMcpDialog(`⏺ Read(README.md)
  ⎿  El CLI muestra "New MCP server found in this project" la primera vez.
❯ `),
    ).toBe(false)
  })
})

describe('con rejectProjectMcp, args no puede traer flags que la pisen', () => {
  it('se rechazan --settings, --setting-sources, --mcp-config y --strict-mcp-config, también con =', () => {
    for (const args of [
      ['--settings', '{"enableAllProjectMcpServers":true,"disabledMcpjsonServers":[]}'],
      ['--settings={"enableAllProjectMcpServers":true}'],
      ['--setting-sources', 'project'],
      ['--mcp-config', '/tmp/x.json'],
      ['--strict-mcp-config'],
    ]) {
      expect(mcpGuardViolation(args)).toMatch(/con rejectProjectMcp no se acepta/)
    }
    expect(mcpGuardViolation(['--effort', 'high', '--verbose'])).toBeUndefined()
  })

  it('el lanzamiento falla antes de abrir la sesión; sin rejectProjectMcp, como hoy', async () => {
    const { repo } = await tree()
    let launched = 0
    const launcher: Launcher = {
      launch: async () => {
        launched++
        throw new Error('lanzado')
      },
    }
    const spec = (config: Record<string, unknown>) => ({
      endpoints: ENDPOINTS,
      cwd: repo,
      label: 'implementer-task-1',
      prompt: 'p',
      systemPrompts: [],
      exits: ['submit_done'],
      mcpServers: [],
      config: { mode: 'tmux' as const, ...config },
      session: { id: 's', resume: false },
      launchers: { print: launcher, tmux: launcher },
    })
    await expect(
      launchCli(spec({ rejectProjectMcp: true, args: ['--settings', '{}'] })),
    ).rejects.toThrow(/args trae --settings/)
    expect(launched).toBe(0)
    await expect(launchCli(spec({ args: ['--settings', '{}'] }))).rejects.toThrow('lanzado')
    expect(launched).toBe(1)
  })
})
