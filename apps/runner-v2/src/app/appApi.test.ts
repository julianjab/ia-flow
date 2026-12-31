import { afterEach, describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppFlowResultSchema,
  AppPauseResultSchema,
  AppScopeListSchema,
  type AppScopeSummary,
} from '@ia-flow/shared'
import { type MountedRunner, mountRunner } from '../boot.js'
import { loadRunnerConfig, type RunnerConfig, readTemplate } from '../config/RunnerConfig.js'
import { templatesDir } from '../config/templatesDir.js'
import { memoryDriver } from '../engine/mountEngine.js'
import { ApiRouter } from '../http/ApiRouter.js'
import { createWebhookServer } from '../http/server.js'
import { openAppStore } from '../storage/SqliteAppScopes.js'
import { scopeSourceId } from './AppScope.js'
import { appApi, createAppApi } from './appApi.js'

/** En el tmp del sistema: las actions de una plantilla resuelven el contrato del runner por los
 *  módulos virtuales. */
const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')
const TOKEN = 'runner-secret'
const VARS = { reviewers: ['someone'] }
const REPO_A = scopeSourceId(42, 'repo', '1001')
const PROJECT = scopeSourceId(42, 'project', '3')

/** Un runner.yaml con la App prendida (`app.templates`) y sin proyectos propios. */
function config(): RunnerConfig {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'app-api-'))
  writeFileSync(
    join(dir, 'runner.yaml'),
    [
      'providers:',
      '  anthropic-api:',
      '    baseUrl: http://127.0.0.1:1',
      'retrospective:',
      '  enabled: false',
      'app:',
      '  templates: [desarrollo]',
      '',
    ].join('\n'),
  )
  return loadRunnerConfig(dir)
}

/** Una copia de `desarrollo` cuyo implementer trae una config de provider inválida: arma, pero no
 *  pasa la validación del arranque. */
function badProviderTemplate(): string {
  mkdirSync(ROOT, { recursive: true })
  const dir = join(mkdtempSync(join(ROOT, 'template-')), 'mala')
  cpSync(join(templatesDir(), 'desarrollo'), dir, { recursive: true })
  const agent = join(dir, 'agents', '20-implementer.yaml')
  writeFileSync(agent, readFileSync(agent, 'utf8').replace('maxTokens: 16000', 'maxTokens: muchos'))
  return dir
}

const noGithub = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch
const closers: Array<() => void> = []

afterEach(() => {
  for (const close of closers.splice(0).reverse()) close()
})

/** El runner con la App y su API servida en un puerto libre. `withApp: false`, la API sin App. */
async function start(
  options: { cfg?: RunnerConfig; app?: ReturnType<typeof openAppStore>; withApp?: boolean } = {},
) {
  const app = options.app ?? openAppStore(':memory:')
  const mounted = await mountRunner(options.cfg ?? config(), {
    log: () => undefined,
    testing: { githubFetch: noGithub, storeDriver: memoryDriver },
    app: { definitions: app.definitions, scopes: app.scopes },
  })
  const router = new ApiRouter({ token: TOKEN, log: () => undefined })
  appApi(
    router,
    options.withApp === false || !mounted.app
      ? undefined
      : createAppApi({ scopes: mounted.app, fetchImpl: noGithub }),
  )
  const server = createWebhookServer({
    secret: 's',
    onDelivery: async () => {},
    api: router,
    log: () => {},
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  closers.push(() => {
    server.closeAllConnections()
    server.close()
    mounted.stop()
    if (!options.app) app.close()
  })
  const base = `http://localhost:${(server.address() as AddressInfo).port}/api/app/installations`
  const call = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-ia-flow-token': TOKEN, 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  return { mounted, app, call }
}

const repoFlow = (repo: string, extra: Record<string, unknown> = {}) => ({
  enabled: true,
  board: { owner: 'acme', repo },
  vars: VARS,
  ...extra,
})
const projectFlow = (repos: string[]) => ({
  enabled: true,
  board: { owner_kind: 'orgs', owner: 'acme', number: 3 },
  repos,
  vars: VARS,
})

const reposOf = (mounted: MountedRunner, id: string) =>
  mounted.projects
    .find((project) => project.id === id)
    ?.repos.map((repo) => `${repo.githubOwner}/${repo.githubRepo}`)

async function flow(call: Awaited<ReturnType<typeof start>>['call'], path: string, body: unknown) {
  const res = await call(path, body)
  expect(res.status).toBe(200)
  return AppFlowResultSchema.parse(await res.json())
}

async function scopes(call: Awaited<ReturnType<typeof start>>['call']) {
  const res = await call('/42/scopes')
  expect(res.status).toBe(200)
  return AppScopeListSchema.parse(await res.json())
}

describe('App API: scopes', () => {
  it('needs the runner token', async () => {
    const { call } = await start()
    const res = await call('/42/scopes', undefined, { 'x-ia-flow-token': 'otro' })
    expect(res.status).toBe(401)
  })

  it('without the App in this runner, 404', async () => {
    const { call } = await start({ withApp: false })
    expect((await call('/42/scopes')).status).toBe(404)
    expect((await call('/42/pause', { paused: true })).status).toBe(404)
  })

  it('lists the scopes with flow of the installation', async () => {
    const { call } = await start()
    expect(await scopes(call)).toEqual({ installation_id: 42, paused: false, scopes: [] })

    await flow(call, '/42/scopes/repo/1001/flow', repoFlow('demo'))
    await flow(call, '/7/scopes/repo/1002/flow', repoFlow('otra'))
    expect((await scopes(call)).scopes).toEqual([
      {
        kind: 'repo',
        id: '1001',
        template: 'desarrollo',
        source_id: REPO_A,
        board: { owner: 'acme', repo: 'demo' },
        repos: ['acme/demo'],
        paused: false,
      },
    ])
  })

  it('enabling a loose repo seeds it from the template and mounts it', async () => {
    const { call, mounted, app } = await start()
    const result = await flow(call, '/42/scopes/repo/1001/flow', repoFlow('demo'))
    expect(result).toMatchObject({ enabled: true, action: 'enabled', scope: { source_id: REPO_A } })
    expect(app.definitions.source(REPO_A).read().source.doc.vars).toMatchObject(VARS)
    expect(reposOf(mounted, REPO_A)).toEqual(['acme/demo'])
  })

  it('enabling without vars (as the App does) seeds the template with no reviewers (T277)', async () => {
    const { call, mounted, app } = await start()
    const { vars: _, ...bare } = repoFlow('demo')
    const result = await flow(call, '/42/scopes/repo/1001/flow', bare)
    expect(result).toMatchObject({ enabled: true, action: 'enabled' })
    expect(app.definitions.source(REPO_A).read().source.doc.vars).toMatchObject({ reviewers: [] })
    expect(reposOf(mounted, REPO_A)).toEqual(['acme/demo'])
  })

  it('enabling a project mounts its Project v2 board', async () => {
    const { call, mounted } = await start()
    const result = await flow(call, '/42/scopes/project/3/flow', projectFlow(['acme/a', 'acme/b']))
    expect(result.scope?.board).toEqual({ owner_kind: 'orgs', owner: 'acme', number: 3 })
    expect(mounted.projects.find((project) => project.id === PROJECT)).toMatchObject({
      boardKind: 'projects-v2',
      board: { owner: 'acme', number: 3, ownerKind: 'orgs' },
    })
    expect(reposOf(mounted, PROJECT)).toEqual(['acme/a', 'acme/b'])
  })

  it('separating a repo copies the source of its Project, and going back archives it', async () => {
    const { call, mounted, app } = await start()
    await flow(call, '/42/scopes/project/3/flow', projectFlow(['acme/a', 'acme/b']))
    // La organización editó el flujo del Project: la copia trae la edición, no la plantilla.
    const [first] = app.definitions.source(PROJECT).read().pipelines
    app.definitions.put(PROJECT, 'pipeline', { ...first?.doc, name: 'editada' })

    const separated = await flow(call, '/42/scopes/repo/1001/flow', repoFlow('a'))
    expect(separated).toMatchObject({
      action: 'separated',
      scope: { separated_from: { kind: 'project', id: '3' }, template: 'desarrollo' },
    })
    const copy = app.definitions.source(REPO_A).read().pipelines
    const edited = copy.find(({ doc }) => doc.id === first?.doc.id)
    expect(edited?.doc.name).toBe('editada')
    expect(edited?.doc.scope?.projectId).toBe(REPO_A)
    expect(reposOf(mounted, PROJECT)).toEqual(['acme/b'])
    expect(
      (await scopes(call)).scopes.find((scope: AppScopeSummary) => scope.kind === 'repo'),
    ).toMatchObject({ separated_from: { kind: 'project', id: '3' } })

    // «Volver al proyecto»: la fuente del repo queda vacía, su copia en un archivo.
    const returned = await flow(call, '/42/scopes/repo/1001/flow', { enabled: false })
    expect(returned).toEqual({ enabled: false, action: 'returned' })
    const emptied = app.definitions.source(REPO_A).read()
    expect([emptied.agents.length, emptied.pipelines.length]).toEqual([0, 0])
    const [archive] = mounted.app?.archives(42) ?? []
    expect(archive?.scope).toEqual({ installationId: 42, kind: 'repo', id: '1001' })
    expect(archive?.sourceId.startsWith(`archived:${REPO_A}:`)).toBe(true)
    const archived = app.definitions.source(archive?.sourceId as string).read().pipelines
    expect(archived.find(({ doc }) => doc.id === first?.doc.id)?.doc.name).toBe('editada')
    expect(reposOf(mounted, PROJECT)).toEqual(['acme/a', 'acme/b'])
    expect(mounted.projects.map((project) => project.id)).toEqual([PROJECT])
    // Un archivo nunca se monta ni es un ámbito.
    expect(mounted.sources.some((entry) => entry.id.startsWith('archived:'))).toBe(false)
    expect((await scopes(call)).scopes.map((scope) => scope.kind)).toEqual(['project'])

    // Separarlo otra vez vuelve a copiar el Project.
    await flow(call, '/42/scopes/repo/1001/flow', repoFlow('a'))
    expect(app.definitions.source(REPO_A).read().pipelines.length).toBe(copy.length)
  })

  it('disabling a loose scope keeps its definitions', async () => {
    const { call, mounted, app } = await start()
    await flow(call, '/42/scopes/repo/1001/flow', repoFlow('demo'))
    const before = app.definitions.source(REPO_A).read().pipelines.length
    const result = await flow(call, '/42/scopes/repo/1001/flow', { enabled: false })
    expect(result).toEqual({ enabled: false, action: 'disabled' })
    expect(app.definitions.source(REPO_A).read().pipelines.length).toBe(before)
    expect(mounted.app?.archives(42)).toEqual([])
    expect(mounted.projects).toEqual([])
  })

  it('pausing the installation stops new events from selecting its pipelines', async () => {
    const { call, mounted } = await start()
    await flow(call, '/42/scopes/repo/1001/flow', repoFlow('demo'))
    const event = {
      id: 'e1',
      type: 'issue.status_changed',
      payload: { from: 'Todo', to: 'Refine', item: { status: 'Refine', labels: [] } },
      scope: { projectId: REPO_A, repo: 'acme/demo', issue: 7 },
      occurredAt: new Date().toISOString(),
      depth: 0,
    }
    const pausedOut = async () =>
      (await mounted.engine.explain(event))
        .filter((decision) => decision.sourceId === REPO_A)
        .map(
          (decision) => decision.verdict === 'mismatch' && /en pausa/.test(decision.reason ?? ''),
        )
    const ran = async () =>
      (await mounted.engine.explain(event)).some(
        (decision) => decision.sourceId === REPO_A && decision.verdict === 'ran',
      )
    expect(await ran()).toBe(true)

    const res = await call('/42/pause', { paused: true })
    expect(AppPauseResultSchema.parse(await res.json())).toEqual({
      installation_id: 42,
      paused: true,
    })
    const decisions = await pausedOut()
    expect(decisions.length).toBeGreaterThan(0)
    expect(decisions.every(Boolean)).toBe(true)
    expect(await ran()).toBe(false)
    // Sus pipelines siguen listadas: una ejecución que ya corre o espera se retoma en su fuente.
    expect(
      mounted.pipelines().some((pipeline) => pipeline.trigger.scope?.projectId === REPO_A),
    ).toBe(true)
    expect(await scopes(call)).toMatchObject({ paused: true, scopes: [{ paused: true }] })

    await call('/42/pause', { paused: false })
    expect(await ran()).toBe(true)
  })

  it('the pause survives a restart', async () => {
    const app = openAppStore(':memory:')
    const first = await start({ app })
    await flow(first.call, '/42/scopes/repo/1001/flow', repoFlow('demo'))
    expect((await first.call('/42/pause', { paused: true })).status).toBe(200)

    const second = await start({ app })
    expect(second.mounted.app?.isPaused(42)).toBe(true)
    expect(second.mounted.app?.isPaused(7)).toBe(false)
    expect(await scopes(second.call)).toMatchObject({ paused: true })
    closers.push(() => app.close())
  })

  it('refuses an invalid request with 400', async () => {
    const { call } = await start()
    expect((await call('/42/scopes/repo/1001/flow', { board: {} })).status).toBe(400)
    expect((await call('/42/scopes/repo/1001/flow', { enabled: 'yes' })).status).toBe(400)
    expect((await call('/42/scopes/org/1/flow', repoFlow('demo'))).status).toBe(400)
    expect((await call('/abc/scopes')).status).toBe(400)
    expect((await call('/42/pause', { paused: 'yes' })).status).toBe(400)
  })

  it('an unknown template is 422, and disabling a scope without flow is 404', async () => {
    const { call, mounted } = await start()
    const res = await call('/42/scopes/repo/1001/flow', repoFlow('demo', { template: 'otra' }))
    expect(res.status).toBe(422)
    expect(((await res.json()) as { error: string }).error).toMatch(/no está en app.templates/)
    expect(mounted.projects).toEqual([])
    expect((await call('/42/scopes/repo/1001/flow', { enabled: false })).status).toBe(404)
  })

  it('validates provider configs when enabling hot: 422 and nothing mounted or written', async () => {
    const cfg = config()
    cfg.app = { templates: [...(cfg.app?.templates ?? []), readTemplate(badProviderTemplate())] }
    const { call, mounted, app } = await start({ cfg })
    const res = await call('/42/scopes/repo/1001/flow', repoFlow('demo', { template: 'mala' }))
    expect(res.status).toBe(422)
    expect(((await res.json()) as { error: string }).error).toMatch(
      /agente "implementer".*provider anthropic-api/,
    )
    expect(app.definitions.sources()).toEqual([])
    expect(mounted.app?.list(42)).toEqual([])
    expect(mounted.projects).toEqual([])
    expect(mounted.sources.map((entry) => entry.id)).not.toContain(REPO_A)
  })
})
