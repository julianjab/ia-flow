import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentDoc } from '@ia-flow/agent-engine-definitions'
import { FlowPublishPreviewSchema, FlowSchema } from '@ia-flow/shared'
import { parse, stringify } from 'yaml'
import { ApiRouter } from '../http/ApiRouter.js'
import { SqliteFlowStore } from '../storage/SqliteFlowStore.js'
import type { ConfigRepo, RepoWrite } from './configRepo.js'
import { buildFlowCatalog, projectColumns } from './flowCatalog.js'
import type { FlowConfig } from './flowConfig.js'
import { registerFlowRoutes } from './flowsApi.js'
import { ANY_ACTION_CATALOGS } from './loadDefinitions.js'
import {
  branchName,
  type FlowWrites,
  flowWrites,
  PublishConflict,
  previewPublish,
  publishFlow,
} from './publishFlow.js'

/** Un repo en memoria: commits → archivos, ramas → commit. Registra lo que se escribe. */
function memoryRepo(files: Record<string, string>, base = 'main') {
  const commits = new Map<string, Map<string, string>>([['c0', new Map(Object.entries(files))]])
  const refs = new Map<string, string>([[base, 'c0']])
  const prs: Array<{ head: string; base: string; title: string; body: string }> = []
  const writes: RepoWrite[][] = []
  const repo: ConfigRepo = {
    head: async (_repo, branch) => {
      const sha = refs.get(branch)
      if (!sha) throw Object.assign(new Error(`no existe ${branch}`), { status: 404 })
      return sha
    },
    read: async (_repo, path, sha) => commits.get(sha)?.get(path),
    commit: async (_repo, parent, changes) => {
      const next = new Map(commits.get(parent))
      for (const change of changes) {
        if (change.content === null) next.delete(change.path)
        else next.set(change.path, change.content)
      }
      const sha = `c${commits.size}`
      commits.set(sha, next)
      writes.push(changes)
      return sha
    },
    branch: async (_repo, name, sha) => {
      if (refs.has(name)) throw new Error(`${name} ya existe`)
      refs.set(name, sha)
    },
    pullRequest: async (_repo, pr) => {
      prs.push(pr)
      return { url: `https://github.com/o/config/pull/${prs.length}`, number: prs.length }
    },
  }
  return { repo, refs, commits, prs, writes, move: (sha: string) => refs.set(base, sha) }
}

const target = { repo: 'o/config', path: 'deploy', base: 'main' }
const writes: FlowWrites = {
  project: 'web',
  files: [
    { path: 'deploy/projects/web/agents/dev.yaml', content: 'id: dev\nprompt: nuevo\n' },
    { path: 'deploy/projects/web/pipelines/build.yaml', content: 'id: build\n' },
    { path: 'deploy/projects/web/pipelines/ci.yaml', content: 'id: ci\n' },
  ],
  removed: ['deploy/projects/web/pipelines/old.yaml', 'deploy/projects/web/pipelines/never.yaml'],
}
const inRepo = {
  'deploy/projects/web/agents/dev.yaml': 'id: dev\nprompt: viejo\n',
  'deploy/projects/web/pipelines/build.yaml': 'id: build\n',
  'deploy/projects/web/pipelines/old.yaml': 'id: old\n',
  'deploy/runner.yaml': 'projects: {}\n',
}

describe('flowWrites', () => {
  it('places the export in the repo: the config folder plus where the project is', () => {
    const out = flowWrites(
      { path: 'deploy' },
      { root: '/cfg', dir: '/cfg/projects/web', project: 'web' },
      [{ path: 'agents/dev.yaml', content: 'x' }],
      ['/cfg/projects/web/pipelines/old.yaml'],
    )
    expect(out.files).toEqual([{ path: 'deploy/projects/web/agents/dev.yaml', content: 'x' }])
    expect(out.removed).toEqual(['deploy/projects/web/pipelines/old.yaml'])
  })

  it('a config at the repo root has no prefix', () => {
    const out = flowWrites(
      { path: '' },
      { root: '/cfg', dir: '/cfg', project: 'p' },
      [{ path: 'pipelines/a.yaml', content: 'x' }],
      [],
    )
    expect(out.files[0]?.path).toBe('pipelines/a.yaml')
  })

  it('refuses a file outside the config folder', () => {
    expect(() =>
      flowWrites(
        { path: '' },
        { root: '/cfg', dir: '/cfg/p', project: 'p' },
        [{ path: '../../etc/passwd', content: 'x' }],
        [],
      ),
    ).toThrow('fuera de la carpeta de la config')
  })
})

describe('previewPublish', () => {
  it('lists only what changes against the base, with the commit it looked at', async () => {
    const { repo } = memoryRepo(inRepo)
    const preview = await previewPublish(repo, target, writes)
    expect(preview.base_sha).toBe('c0')
    expect(preview.project).toBe('web')
    expect(preview.changes).toEqual([
      {
        path: 'deploy/projects/web/agents/dev.yaml',
        status: 'modified',
        before: 'id: dev\nprompt: viejo\n',
        after: 'id: dev\nprompt: nuevo\n',
      },
      { path: 'deploy/projects/web/pipelines/ci.yaml', status: 'added', after: 'id: ci\n' },
      { path: 'deploy/projects/web/pipelines/old.yaml', status: 'removed', before: 'id: old\n' },
    ])
  })
})

describe('publishFlow', () => {
  const now = new Date('2026-12-10T21:30:05Z')

  it('opens the PR from a new branch with only the changed files, leaving the base alone', async () => {
    const mem = memoryRepo(inRepo)
    const result = await publishFlow(mem.repo, { target, base_sha: 'c0' }, writes, {
      name: 'Backend',
      now,
    })
    expect(result).toEqual({
      url: 'https://github.com/o/config/pull/1',
      number: 1,
      branch: 'ia-flow/backend-20261210-213005',
    })
    expect(mem.refs.get('main')).toBe('c0')
    expect(mem.writes).toEqual([
      [
        { path: 'deploy/projects/web/agents/dev.yaml', content: 'id: dev\nprompt: nuevo\n' },
        { path: 'deploy/projects/web/pipelines/ci.yaml', content: 'id: ci\n' },
        { path: 'deploy/projects/web/pipelines/old.yaml', content: null },
      ],
    ])
    const tip = mem.commits.get(mem.refs.get(result.branch) ?? '')
    expect(tip?.get('deploy/runner.yaml')).toBe('projects: {}\n')
    expect(tip?.has('deploy/projects/web/pipelines/old.yaml')).toBe(false)
    expect(mem.prs[0]).toMatchObject({ head: result.branch, base: 'main' })
    expect(mem.prs[0]?.body).toContain('`deploy/projects/web/pipelines/ci.yaml` — nuevo')
  })

  it('does not publish if the base moved since the preview', async () => {
    const mem = memoryRepo(inRepo)
    mem.commits.set('c9', new Map())
    mem.move('c9')
    const publishing = publishFlow(mem.repo, { target, base_sha: 'c0' }, writes, {
      name: 'Backend',
      now,
    })
    await expect(publishing).rejects.toBeInstanceOf(PublishConflict)
    expect(mem.prs).toEqual([])
  })

  it('does not open an empty PR', async () => {
    const mem = memoryRepo({ 'a.yaml': 'x' })
    const same: FlowWrites = {
      project: 'p',
      files: [{ path: 'a.yaml', content: 'x' }],
      removed: [],
    }
    const publishing = publishFlow(mem.repo, { target, base_sha: 'c0' }, same, { name: 'F', now })
    await expect(publishing).rejects.toThrow('No hay nada que cambiar')
    expect(mem.refs.size).toBe(1)
  })
})

describe('branchName', () => {
  it('is a slug of the flow plus the time, always under ia-flow/', () => {
    expect(branchName('Diseño & Web', new Date('2026-01-02T03:04:05Z'))).toBe(
      'ia-flow/diseno-web-20260102-030405',
    )
    expect(branchName('***', new Date('2026-01-02T03:04:05Z'))).toBe(
      'ia-flow/flujo-20260102-030405',
    )
  })
})

describe('/api/flows/:id/publish', () => {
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
    routes: { done: { to: 'end' } },
  }
  const BUILD = 'id: build\non: ["issue.status_changed"]\ndo:\n  - agent: dev\n'

  /** Una config en disco con su `runner.yaml` en la raíz y el proyecto en projects/web. */
  function config() {
    const root = mkdtempSync(join(tmpdir(), 'flows-publish-'))
    const dir = join(root, 'projects', 'web')
    mkdirSync(join(dir, 'agents'), { recursive: true })
    mkdirSync(join(dir, 'pipelines'))
    writeFileSync(join(dir, 'agents', 'dev.yaml'), stringify(dev))
    writeFileSync(join(dir, 'pipelines', 'build.yaml'), BUILD)
    const flowConfig: FlowConfig = {
      projectOf: (source) => (source.kind === 'project' && source.number === 7 ? 'web' : undefined),
      project: (id) =>
        id === 'web'
          ? { source: { kind: 'project', owner: 'o', number: 7 }, repos: ['o/web'], dir }
          : undefined,
      definitions: () => ({
        agents: [{ path: join(dir, 'agents', 'dev.yaml'), doc: dev }],
        pipelines: [{ path: join(dir, 'pipelines', 'build.yaml'), doc: parse(BUILD) }],
      }),
      raw: (path) => readFileSync(path, 'utf8'),
    }
    return { root, flowConfig }
  }

  async function start(root: string, flowConfig: FlowConfig, repo: ConfigRepo) {
    const router = new ApiRouter({ token: TOKEN, log: () => {} })
    registerFlowRoutes(router, {
      store: new SqliteFlowStore(new Database(':memory:')),
      catalog: async () =>
        buildFlowCatalog({
          repos: ['o/web'],
          projects: [{ owner: 'o', number: 7, title: 'Web', columns: projectColumns(['Build']) }],
          providers: ['anthropic-api'],
        }),
      log: () => {},
      runner: {
        config: flowConfig,
        catalogs: () => ({ sourceId: 'web', catalogs: ANY_ACTION_CATALOGS }),
      },
      publish: { root, repo, now: () => new Date('2026-12-10T21:30:05Z') },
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

  const onRepo = { repo: 'o/config', path: '', base: 'main' }

  it('previews against the base and opens the PR with only what the flow changed', async () => {
    const { root, flowConfig } = config()
    const mem = memoryRepo({
      'projects/web/agents/dev.yaml': stringify({ ...dev, prompt: 'Lo de antes.' }),
      'projects/web/pipelines/build.yaml': BUILD,
    })
    const call = await start(root, flowConfig, mem.repo)
    const flow = FlowSchema.parse(
      await (await call('/api/flows/import', { project: 'web' })).json(),
    )

    const res = await call(`/api/flows/${flow.id}/publish/preview`, { target: onRepo })
    expect(res.status).toBe(200)
    const preview = FlowPublishPreviewSchema.parse(await res.json())
    expect(preview.changes.map((change) => [change.path, change.status])).toEqual([
      ['projects/web/agents/dev.yaml', 'modified'],
    ])

    const published = await call(`/api/flows/${flow.id}/publish`, {
      target: onRepo,
      base_sha: preview.base_sha,
    })
    expect(published.status).toBe(200)
    expect(await published.json()).toMatchObject({
      number: 1,
      branch: 'ia-flow/web-20261210-213005',
    })
    expect(mem.refs.get('main')).toBe('c0')

    const again = await call(`/api/flows/${flow.id}/publish`, { target: onRepo, base_sha: 'viejo' })
    expect(again.status).toBe(409)
  })

  it('remembers on the flow where its PR went', async () => {
    const { root, flowConfig } = config()
    const mem = memoryRepo({ 'deploy/projects/web/pipelines/build.yaml': BUILD })
    const call = await start(root, flowConfig, mem.repo)
    const flow = FlowSchema.parse(
      await (await call('/api/flows/import', { project: 'web' })).json(),
    )
    expect(flow.publish_target).toBeUndefined()
    const there = { repo: 'o/config', path: 'deploy', base: 'main' }

    const refused = await call(`/api/flows/${flow.id}/publish`, {
      target: there,
      base_sha: 'viejo',
    })
    expect(refused.status).toBe(409)
    const listed = async () =>
      ((await (await call('/api/flows')).json()) as { flows: { publish_target?: unknown }[] })
        .flows[0]?.publish_target
    expect(await listed()).toBeUndefined()

    const published = await call(`/api/flows/${flow.id}/publish`, { target: there, base_sha: 'c0' })
    expect(published.status).toBe(200)
    const { flow: saved } = (await published.json()) as { flow: unknown }
    expect(FlowSchema.parse(saved).publish_target).toEqual(there)
    expect(await listed()).toEqual(there)
  })

  it('says what is wrong with the target', async () => {
    const { root, flowConfig } = config()
    const call = await start(root, flowConfig, memoryRepo({}).repo)
    const flow = FlowSchema.parse(
      await (await call('/api/flows/import', { project: 'web' })).json(),
    )
    const missing = await call(`/api/flows/${flow.id}/publish/preview`, {
      target: { ...onRepo, base: 'nope' },
    })
    expect(missing.status).toBe(422)
    const bad = await call(`/api/flows/${flow.id}/publish/preview`, {
      target: { ...onRepo, path: '../x' },
    })
    expect(bad.status).toBe(400)
    expect((await call('/api/flows/nope/publish/preview', { target: onRepo })).status).toBe(404)
  })
})
