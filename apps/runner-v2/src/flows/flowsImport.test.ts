import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import { FlowExportSchema, FlowSchema } from '@ia-flow/shared'
import { parse } from 'yaml'
import { ApiRouter } from '../http/ApiRouter.js'
import { SqliteFlowStore } from '../storage/SqliteFlowStore.js'
import { writeExport } from './exportCli.js'
import { buildFlowCatalog, projectColumns } from './flowCatalog.js'
import type { FlowConfig } from './flowConfig.js'
import { registerFlowRoutes } from './flowsApi.js'
import { ANY_ACTION_CATALOGS } from './loadDefinitions.js'

const TOKEN = 'test-token'
let server: Server | undefined
afterEach(() => {
  server?.close()
  server = undefined
})

const dev: AgentDoc = {
  id: 'dev',
  provider: 'anthropic-api',
  prompt: 'Construí.',
  routes: {
    done: { to: { action: 'update_issue', with: { status: 'Review' } } },
    skip: { to: 'end' },
  },
}
const build: PipelineDoc = {
  id: 'build',
  on: ['issue.status_changed'],
  when: [{ field: 'item.status', op: 'eq', value: 'Build' }],
  do: [{ agent: 'dev' }],
}
// A mano: corre una acción. Con comentarios y comillas que un YAML reescrito perdería.
const SWEEP = `# barre lo viejo
id: sweep
on: ["issue.status_changed"]
do:
  - action: post_comment
    with: { body: 'hola' }
  - agent: dev
`

/** Una config en disco: projects/web con su Project y sus repos. */
function config(): { dir: string; flowConfig: FlowConfig } {
  const dir = mkdtempSync(join(tmpdir(), 'flows-import-'))
  mkdirSync(join(dir, 'pipelines'))
  writeFileSync(join(dir, 'pipelines', 'sweep.yaml'), SWEEP)
  const sweep = { path: join(dir, 'pipelines', 'sweep.yaml'), doc: parse(SWEEP) as PipelineDoc }
  const flowConfig: FlowConfig = {
    projectOf: (source) =>
      source.kind === 'project' && source.owner === 'o' && source.number === 7 ? 'web' : undefined,
    project: (id) =>
      id === 'web'
        ? { source: { kind: 'project', owner: 'o', number: 7 }, repos: ['o/web'], dir }
        : undefined,
    definitions: () => ({
      agents: [{ path: join(dir, 'agents', 'dev.yaml'), doc: dev }],
      pipelines: [{ path: join(dir, 'pipelines', '20-build.yaml'), doc: build }, sweep],
    }),
    raw: (path) => readFileSync(path, 'utf8'),
  }
  return { dir, flowConfig }
}

async function start(flowConfig: FlowConfig) {
  const router = new ApiRouter({ token: TOKEN, log: () => {} })
  registerFlowRoutes(router, {
    store: new SqliteFlowStore(new Database(':memory:')),
    catalog: async () =>
      buildFlowCatalog({
        repos: ['o/web'],
        projects: [
          { owner: 'o', number: 7, title: 'Web', columns: projectColumns(['Build', 'Review']) },
        ],
        providers: ['anthropic-api'],
      }),
    log: () => {},
    runner: {
      config: flowConfig,
      catalogs: () => ({ sourceId: 'web', catalogs: ANY_ACTION_CATALOGS }),
    },
  })
  server = createServer((req, res) => void router.handle(req, res))
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return (path: string, body?: unknown) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-ia-flow-token': TOKEN, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
}

describe('/api/flows import y export', () => {
  it('imports a project of the config as a flow and exports it back with what was by hand intact', async () => {
    const { dir, flowConfig } = config()
    const call = await start(flowConfig)
    const res = await call('/api/flows/import', { project: 'web' })
    expect(res.status).toBe(200)
    const flow = FlowSchema.parse(await res.json())
    expect(flow).toMatchObject({
      name: 'web',
      repos: ['o/web'],
      source: { kind: 'project', owner: 'o', number: 7 },
      provider: 'anthropic-api',
    })
    expect(flow.board.manual.map((piece) => piece.id)).toEqual(['sweep'])

    const out = FlowExportSchema.parse(await (await call(`/api/flows/${flow.id}/export`)).json())
    expect(out.project).toBe('web')
    expect(out.files.map((file) => file.path).sort()).toEqual([
      'agents/dev.yaml',
      'pipelines/20-build.yaml',
      'pipelines/sweep.yaml',
    ])
    expect(out.files.find((file) => file.path === 'pipelines/sweep.yaml')?.content).toBe(SWEEP)
    expect(parse(out.files.find((file) => file.path === 'agents/dev.yaml')?.content ?? '')).toEqual(
      dev,
    )

    writeFileSync(join(dir, 'pipelines', 'gone.yaml'), 'id: gone\n')
    expect(writeExport(dir, out.files).sort()).toEqual(out.files.map((f) => f.path).sort())
    expect(readdirSync(join(dir, 'pipelines')).sort()).toEqual(['20-build.yaml', 'sweep.yaml'])
    expect(readFileSync(join(dir, 'pipelines', 'sweep.yaml'), 'utf8')).toBe(SWEEP)
  })

  it('answers 404 to a project the config does not have', async () => {
    const call = await start(config().flowConfig)
    expect((await call('/api/flows/import', { project: 'nope' })).status).toBe(404)
    expect((await call('/api/flows/nope/export')).status).toBe(404)
  })
})

describe('el catálogo y la config', () => {
  it('offers the config projects to import and export', () => {
    const catalog = buildFlowCatalog({ repos: [], projects: [], configProjects: ['acme', 'web'] })
    expect(catalog.config_projects).toEqual(['acme', 'web'])
  })

  it('leaves them out without a config (the App)', () => {
    expect(buildFlowCatalog({ repos: [], projects: [] })).not.toHaveProperty('config_projects')
  })
})
