/**
 * `agents:` desde un YAML de verdad: la plantilla `desarrollo` copiada, con un asistente de Slack
 * que tiene a su refiner como subagente. Carga con `mountRunner` (offline); un delegado en un host remoto,
 * o uno que no existe, rompe el montaje diciendo por qué.
 */
import { describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isAgent } from '@ia-flow/agent-engine'
import { mountRunner } from '../boot.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'

const TEMPLATE = join(import.meta.dir, '..', '..', 'templates', 'desarrollo')
const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')

const ASSISTANT = `id: asistente
provider: anthropic-api
prompt: Atendé el pedido de Slack.
agents:
  draft_prd:
    ref: refiner
    description: Arma un PRD técnico contra el código de un repo, sin issue
`

const SLACK_PIPELINE = `id: slack-asistente
on: [ slack.message ]
do:
  - agent: asistente
`

/** La plantilla copiada, con un repo, el asistente y (si se pide) un MCP en el refiner. */
function instance(opts: { refinerMcp?: string } = {}): string {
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

describe('agents: in a real config', () => {
  it('mounts: the assistant gets one tool per subagent, named by the config', async () => {
    const mounted = await mount(instance())
    try {
      const pipeline = mounted.pipelines().find((p) => p.id === 'slack-asistente')
      const step = pipeline?.do[0]
      if (!step || !isAgent(step)) throw new Error('sin asistente')
      const tools = (step.definition.actions ?? []).map((a) => ('action' in a ? a.action : a).id)
      expect(tools).toContain('draft_prd')
    } finally {
      mounted.stop()
    }
  })

  it('the MCP of the referred agent does not matter (it is not inherited); mcp: naming one the parent lacks breaks the mount', async () => {
    const mounted = await mount(instance({ refinerMcp: 'github-mcp' }))
    mounted.stop()
    const dir = instance()
    const file = join(dir, 'projects', 'desarrollo', 'agents', '90-asistente.yaml')
    writeFileSync(file, `${readFileSync(file, 'utf8')}    mcp:\n      github-mcp: false\n`)
    await expect(mount(dir)).rejects.toThrow(/mcp: el agente que lo llama no declara github-mcp/)
  })

  it('a parent on a remote host or the CLI cannot have subagents yet (phase 3)', async () => {
    const remote = instance()
    const file = join(remote, 'projects', 'desarrollo', 'agents', '90-asistente.yaml')
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('provider: anthropic-api', 'provider: remote:mac'),
    )
    await expect(mount(remote)).rejects.toThrow(/fase 3/)
    const cli = instance()
    const assistant = join(cli, 'projects', 'desarrollo', 'agents', '90-asistente.yaml')
    writeFileSync(
      assistant,
      readFileSync(assistant, 'utf8').replace('provider: anthropic-api', 'provider: claude'),
    )
    const runner = join(cli, 'runner.yaml')
    writeFileSync(
      runner,
      readFileSync(runner, 'utf8').replace(
        'providers:\n',
        'providers:\n  claude:\n    type: claude-cli\n',
      ),
    )
    await expect(mount(cli)).rejects.toThrow(/workspace nativo/)
  })

  it('a global agent can delegate in an agent of a project (ref: <project>/<agent>)', async () => {
    const dir = instance()
    // El asistente pasa a la fuente global: atiende Slack fuera de toda task.
    const own = join(dir, 'projects', 'desarrollo', 'agents', '90-asistente.yaml')
    const global = join(dir, 'global')
    mkdirSync(global, { recursive: true })
    writeFileSync(
      join(global, 'asistente.yaml'),
      readFileSync(own, 'utf8').replace('ref: refiner', 'ref: desarrollo/refiner'),
    )
    rmSync(own)
    rmSync(join(dir, 'projects', 'desarrollo', 'pipelines', '90-slack.yaml'))
    writeFileSync(join(global, 'slack.yaml'), SLACK_PIPELINE)
    const runner = join(dir, 'runner.yaml')
    writeFileSync(
      runner,
      readFileSync(runner, 'utf8').replace(
        'sources:\n',
        'sources:\n  agents: ./global/asistente.yaml\n  pipelines: ./global/slack.yaml\n',
      ),
    )
    const mounted = await mount(dir)
    try {
      const pipeline = mounted.pipelines().find((p) => p.id === 'slack-asistente')
      const step = pipeline?.do[0]
      if (!step || !isAgent(step)) throw new Error('sin asistente')
      const tools = (step.definition.actions ?? []).map((a) => ('action' in a ? a.action : a).id)
      expect(tools).toContain('draft_prd')
    } finally {
      mounted.stop()
    }
    writeFileSync(
      join(global, 'asistente.yaml'),
      readFileSync(join(global, 'asistente.yaml'), 'utf8').replace(
        'ref: desarrollo/refiner',
        'ref: nope/refiner',
      ),
    )
    await expect(mount(dir)).rejects.toThrow(/la fuente "nope" no existe — hay: desarrollo/)
  })

  it('allowWrite in an agent a Slack pipeline uses breaks the mount: its subagents only read', async () => {
    const dir = instance()
    const file = join(dir, 'projects', 'desarrollo', 'agents', '90-asistente.yaml')
    writeFileSync(
      file,
      readFileSync(file, 'utf8')
        .replace(
          'prompt: Atendé el pedido de Slack.',
          'prompt: Atendé el pedido de Slack.\nallowWrites: true\nactions: [ fs_write ]',
        )
        .concat('    allowWrite: [ fs_write ]\n'),
    )
    await expect(mount(dir)).rejects.toThrow(/recibe pedidos de personas/)
  })

  it('a subagent that does not exist breaks the mount', async () => {
    const dir = instance()
    const file = join(dir, 'projects', 'desarrollo', 'agents', '90-asistente.yaml')
    writeFileSync(file, readFileSync(file, 'utf8').replace('ref: refiner', 'ref: nadie'))
    await expect(mount(dir)).rejects.toThrow(/no hay un agente "nadie"/)
  })
})
