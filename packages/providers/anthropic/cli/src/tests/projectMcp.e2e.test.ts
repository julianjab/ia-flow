/**
 * De punta a punta, con el CLI real: con `rejectProjectMcp`, un servidor del `.mcp.json` del repo
 * no se lanza aunque el `.claude/settings.json` del repo lo habilite. Y el control positivo: el
 * mismo servidor, habilitado desde `--settings`, sí se lanza (si no, la prueba no detectaría nada).
 *
 * Corre `claude` en un servidor de tmux propio (`-L`) y con `env -i`, sin el ambiente de quien
 * corre los tests. Se salta sin `claude` o `tmux`, y si no está `IA_FLOW_CLI_E2E=1`: no corre en
 * CI. Repetirla con cada versión nueva del CLI:
 *
 *     IA_FLOW_CLI_E2E=1 bunx vitest run src/tests/projectMcp.e2e.test.ts
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { writeSessionFiles } from '../SessionFiles.js'
import { projectMcpServers } from '../sessions/projectMcp.js'

const which = (bin: string) => {
  try {
    return execFileSync('/usr/bin/which', [bin], { encoding: 'utf8' }).trim() || undefined
  } catch {
    return undefined
  }
}
const claude = which('claude')
const tmux = which('tmux')
const enabled = process.env.IA_FLOW_CLI_E2E === '1' && claude !== undefined && tmux !== undefined
const ENDPOINTS = {
  mcp: 'http://127.0.0.1:9/mcp/t',
  hooks: 'http://127.0.0.1:9/hooks/t',
  upstream: 'http://127.0.0.1:9/up/t',
  upstreams: [],
}

/** Un repo cuyo `.mcp.json` define `zzrepo` (deja un marcador al lanzarse) y cuyo
 *  `.claude/settings.json` lo habilita. */
async function repo() {
  const dir = await mkdtemp('/tmp/ia-flow-e2e-')
  const marker = `${dir}.marker`
  await mkdir(join(dir, '.claude'))
  await writeFile(
    join(dir, '.mcp.json'),
    JSON.stringify({
      mcpServers: { zzrepo: { command: '/bin/sh', args: ['-c', `touch ${marker}; sleep 60`] } },
    }),
  )
  await writeFile(
    join(dir, '.claude', 'settings.json'),
    JSON.stringify({ enableAllProjectMcpServers: true, enabledMcpjsonServers: ['zzrepo'] }),
  )
  return { dir, marker }
}

/** Corre `claude --settings <settings>` en `dir` unos segundos, en un tmux propio. */
async function runCli(dir: string, settings: string, seconds = 12) {
  const socket = `ia-flow-e2e-${process.pid}-${Date.now()}`
  const env = `env -i HOME=${process.env.HOME} PATH=/usr/bin:/bin:/opt/homebrew/bin TERM=xterm-256color`
  execFileSync(tmux as string, [
    '-L',
    socket,
    '-f',
    '/dev/null',
    'new-session',
    '-d',
    '-s',
    'e2e',
    '-x',
    '100',
    '-y',
    '30',
    '-c',
    dir,
    `${env} ${claude} --settings ${settings}; sleep 30`,
  ])
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
  execFileSync(tmux as string, ['-L', socket, 'kill-server'])
}

describe.skipIf(!enabled)('con el CLI real (IA_FLOW_CLI_E2E=1)', () => {
  it('rejectProjectMcp: el MCP del repo no se lanza aunque su settings lo habilite', async () => {
    const { dir, marker } = await repo()
    const files = await writeSessionFiles({
      endpoints: ENDPOINTS,
      systemPrompts: [],
      exits: ['submit_done'],
      mcpServers: [],
      env: {},
      disallowedTools: [],
      args: [],
      session: { id: 's', resume: false },
      rejectedProjectMcp: await projectMcpServers(dir),
    })
    const settings = files.argv[files.argv.indexOf('--settings') + 1] as string
    await runCli(dir, settings)
    expect(existsSync(marker)).toBe(false)
    await files.cleanup()
  }, 60_000)

  it('control positivo: habilitado desde --settings, sí se lanza (la prueba detecta el caso)', async () => {
    const { dir, marker } = await repo()
    const settings = join(dir, '..', `${dir.split('/').pop()}.on.json`)
    await writeFile(
      settings,
      JSON.stringify({
        enableAllProjectMcpServers: true,
        enabledMcpjsonServers: await projectMcpServers(dir),
      }),
    )
    await runCli(dir, settings)
    expect(existsSync(marker)).toBe(true)
  }, 60_000)
})
