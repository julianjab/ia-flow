/**
 * `delegate_agent` desde un YAML de verdad: la plantilla `desarrollo` copiada, con un asistente de
 * Slack que delega en su refiner. Carga con `mountRunner` (offline), y un MCP del delegado sin su
 * variante de lectura rompe el montaje diciendo qué agente y qué MCP.
 */
import { describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mountRunner } from '../boot.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'

const TEMPLATE = join(import.meta.dir, '..', '..', 'templates', 'desarrollo')
const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')

const ASSISTANT = (mcp: string) => `id: asistente
provider: anthropic-api
prompt: Atendé el pedido de Slack.
actions:
  - action: delegate_agent
    options:
      agents:
        refiner:
          as: draft_prd
          description: Arma un PRD técnico contra el código de un repo, sin issue
          mcp: ${mcp}
`

const SLACK_PIPELINE = `id: slack-asistente
on: [ slack.message ]
do:
  - agent: asistente
`

/** La plantilla copiada, con un repo, el asistente y (si se pide) un MCP en el refiner. */
function instance(opts: { mcp: string; refinerMcp?: string }): string {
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
  writeFileSync(join(project, 'agents', '90-asistente.yaml'), ASSISTANT(opts.mcp))
  writeFileSync(join(project, 'pipelines', '90-slack.yaml'), SLACK_PIPELINE)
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
  it('mounts: the assistant gets one tool per delegate, named by the config', async () => {
    const mounted = await mount(instance({ mcp: '{}' }))
    try {
      const pipeline = mounted.pipelines().find((p) => p.id === 'slack-asistente')
      expect(pipeline).toBeDefined()
      const source = mounted.sources.find((entry) => entry.id === 'desarrollo')?.source
      expect(source?.agent('refiner')?.id).toBe('refiner')
    } finally {
      mounted.stop()
    }
  })

  it('a delegate with an MCP without its read variant breaks the mount, naming agent and MCP', async () => {
    await expect(mount(instance({ mcp: '{}', refinerMcp: 'github-mcp' }))).rejects.toThrow(
      /"refiner" declara el MCP "github-mcp"/,
    )
    const mapped = await mount(
      instance({ mcp: '{ github-mcp: github-mcp-readonly }', refinerMcp: 'github-mcp' }),
    )
    mapped.stop()
  })

  it('a delegate that does not exist breaks the mount', async () => {
    const dir = instance({ mcp: '{}' })
    const file = join(dir, 'projects', 'desarrollo', 'agents', '90-asistente.yaml')
    writeFileSync(file, readFileSync(file, 'utf8').replace('        refiner:', '        nadie:'))
    await expect(mount(dir)).rejects.toThrow(/no hay un agente "nadie"/)
  })
})
