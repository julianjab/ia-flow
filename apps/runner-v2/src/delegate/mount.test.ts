/**
 * `delegate_agent` desde un YAML de verdad: la plantilla `desarrollo` copiada, con un asistente de
 * Slack que delega en su refiner. Carga con `mountRunner` (offline); un delegado en un host remoto,
 * o uno que no existe, rompe el montaje diciendo por qué.
 */
import { describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mountRunner } from '../boot.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'

const TEMPLATE = join(import.meta.dir, '..', '..', 'templates', 'desarrollo')
const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')

const ASSISTANT = `id: asistente
provider: anthropic-api
prompt: Atendé el pedido de Slack.
actions:
  - action: delegate_agent
    options:
      agents:
        refiner:
          as: draft_prd
          description: Arma un PRD técnico contra el código de un repo, sin issue
`

const SLACK_PIPELINE = `id: slack-asistente
on: [ slack.message ]
do:
  - agent: asistente
`

/** La plantilla copiada, con un repo, el asistente y (si se pide) un MCP en el refiner. */
function instance(opts: { refinerMcp?: string; refinerProvider?: string } = {}): string {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'delegate-'))
  const project = join(dir, 'projects', 'desarrollo')
  cpSync(TEMPLATE, project, { recursive: true })
  const file = join(project, 'project.yaml')
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace('  # reviewers: [ <login> ]', '  reviewers: [ someone ]'),
  )
  mkdirSync(join(project, 'repos'), { recursive: true })
  writeFileSync(
    join(project, 'repos', 'api.yaml'),
    'name: api\ngithubOwner: acme\ngithubRepo: api\n',
  )
  writeFileSync(join(project, 'agents', '90-asistente.yaml'), ASSISTANT)
  writeFileSync(join(project, 'pipelines', '90-slack.yaml'), SLACK_PIPELINE)
  if (opts.refinerProvider) {
    const refiner = join(project, 'agents', '10-refiner.yaml')
    writeFileSync(
      refiner,
      readFileSync(refiner, 'utf8').replace(
        'provider: anthropic-api',
        `provider: ${opts.refinerProvider}`,
      ),
    )
  }
  if (opts.refinerMcp) {
    const refiner = join(project, 'agents', '10-refiner.yaml')
    writeFileSync(
      refiner,
      readFileSync(refiner, 'utf8').replace(
        'actions:\n',
        `mcpServers:\n  - ${opts.refinerMcp}\nactions:\n`,
      ),
    )
  }
  writeFileSync(
    join(dir, 'runner.yaml'),
    [
      'providers:',
      '  anthropic-api:',
      '    baseUrl: http://127.0.0.1:1',
      'retrospective:',
      '  enabled: false',
      'sources:',
      '  projects:',
      '    desarrollo: ./projects/desarrollo/project.yaml',
      '',
    ].join('\n'),
  )
  return dir
}

const mount = (dir: string) =>
  mountRunner(loadRunnerConfig(dir), { log: () => undefined, offline: true })

describe('delegate_agent in a real config', () => {
  it('mounts: the source lends the delegate by id', async () => {
    const mounted = await mount(instance())
    try {
      expect(mounted.pipelines().find((p) => p.id === 'slack-asistente')).toBeDefined()
      const source = mounted.sources.find((entry) => entry.id === 'desarrollo')?.source
      expect(source?.agent('refiner')?.id).toBe('refiner')
    } finally {
      mounted.stop()
    }
  })

  it('a delegate that declares an MCP mounts too: it runs without it', async () => {
    const mounted = await mount(instance({ refinerMcp: 'github-mcp' }))
    mounted.stop()
  })

  it('a delegate on a remote host breaks the mount, saying why', async () => {
    await expect(mount(instance({ refinerProvider: 'remote:mac' }))).rejects.toThrow(/host remoto/)
  })

  it('a delegate on the CLI (its own disk tools and shell) breaks the mount, saying why', async () => {
    const dir = instance({ refinerProvider: 'claude' })
    const runner = join(dir, 'runner.yaml')
    writeFileSync(
      runner,
      readFileSync(runner, 'utf8').replace(
        'providers:\n',
        'providers:\n  claude:\n    type: claude-cli\n',
      ),
    )
    await expect(mount(dir)).rejects.toThrow(/workspace nativo/)
  })

  it('a delegate that does not exist breaks the mount', async () => {
    const dir = instance()
    const file = join(dir, 'projects', 'desarrollo', 'agents', '90-asistente.yaml')
    writeFileSync(file, readFileSync(file, 'utf8').replace('        refiner:', '        nadie:'))
    await expect(mount(dir)).rejects.toThrow(/no hay un agente "nadie"/)
  })
})
