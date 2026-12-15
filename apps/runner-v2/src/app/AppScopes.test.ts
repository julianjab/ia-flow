import { describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type MountedRunner, mountRunner } from '../boot.js'
import { loadRunnerConfig, type RunnerConfig, readTemplate } from '../config/RunnerConfig.js'
import { templatesDir } from '../config/templatesDir.js'
import { memoryDriver } from '../engine/mountEngine.js'
import { openAppStore } from '../storage/SqliteAppScopes.js'
import { scopeSourceId } from './AppScope.js'
import type { EnableRequest } from './AppScopes.js'

/** En el tmp del sistema: las actions de una plantilla resuelven el contrato del runner por los
 *  módulos virtuales. */
const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')
const VARS = { reviewers: ['someone'] }

/** Un runner.yaml con la App prendida (`app.templates`) y sin proyectos propios. */
function config(): RunnerConfig {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'app-'))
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

/** Una copia de `desarrollo` cuyo implementer nombra una action que nadie trae. */
function brokenTemplate(): string {
  mkdirSync(ROOT, { recursive: true })
  const dir = join(mkdtempSync(join(ROOT, 'template-')), 'rota')
  cpSync(join(templatesDir(), 'desarrollo'), dir, { recursive: true })
  const agent = join(dir, 'agents', '20-implementer.yaml')
  writeFileSync(
    agent,
    readFileSync(agent, 'utf8').replace('  - action: issue_body', '  - action: no_existe'),
  )
  return dir
}

const noGithub = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch

async function mount(cfg: RunnerConfig = config(), app = openAppStore(':memory:')) {
  const mounted = await mountRunner(cfg, {
    log: () => undefined,
    testing: { githubFetch: noGithub, storeDriver: memoryDriver },
    app: { definitions: app.definitions, scopes: app.scopes },
  })
  return { mounted, app }
}

async function using(
  run: (mounted: MountedRunner, app: ReturnType<typeof openAppStore>) => Promise<void> | void,
  cfg?: RunnerConfig,
) {
  const { mounted, app } = await mount(cfg)
  try {
    await run(mounted, app)
  } finally {
    mounted.stop()
    app.close()
  }
}

const repoScope = (id: string, repo: string): EnableRequest => ({
  installationId: 42,
  kind: 'repo',
  id,
  template: 'desarrollo',
  board: { owner: 'acme', repo },
  vars: VARS,
})

const projectScope = (repos: string[]): EnableRequest => ({
  installationId: 42,
  kind: 'project',
  id: '3',
  template: 'desarrollo',
  board: { ownerKind: 'orgs', owner: 'acme', number: 3 },
  repos,
  vars: VARS,
})

const PIPELINES = [
  'answered',
  'build-arrival',
  'build-reentry',
  'ci-cancelled',
  'ci-done',
  'ci-red',
  'comment',
  'pr-changes-requested',
  'refine',
  'review',
]

describe('AppScopes', () => {
  it('scopeSourceId is app-<installation>-<kind>-<id>', () => {
    expect(scopeSourceId(42, 'repo', 1001)).toBe('app-42-repo-1001')
    expect(scopeSourceId(42, 'project', '3')).toBe('app-42-project-3')
  })

  it('without app: in runner.yaml there is no App', async () => {
    const cfg = config()
    delete cfg.app
    await using((mounted) => expect(mounted.app).toBeUndefined(), cfg)
  })

  it('enable seeds the source from the template and mounts it as a project, without restarting', async () => {
    await using((mounted, app) => {
      const id = scopeSourceId(42, 'repo', '1001')
      mounted.app?.enable(repoScope('1001', 'demo'))

      // La fuente en la base: las 10 pipelines de la plantilla, con las vars del ámbito.
      const docs = app.definitions.source(id).read()
      expect(docs.pipelines.map(({ doc }) => doc.id).sort()).toEqual(PIPELINES)
      expect(docs.source.doc.vars).toMatchObject(VARS)

      const project = mounted.projects.find((candidate) => candidate.id === id)
      expect(project).toMatchObject({
        boardKind: 'issues',
        board: { owner: 'acme', number: 0 },
        issuesBoard: { statuses: ['Todo', 'Refine', 'Build', 'CI', 'Tests'] },
        installationId: 42,
        template: 'desarrollo',
        branchPrefix: 'ia-flow/',
      })
      expect(project?.repos.map((repo) => `${repo.githubOwner}/${repo.githubRepo}`)).toEqual([
        'acme/demo',
      ])
      expect(mounted.boards.of(id)).toBeDefined()
      const own = mounted.pipelines().filter((pipeline) => pipeline.trigger.scope?.projectId === id)
      expect(own.map((pipeline) => pipeline.id).sort()).toEqual(PIPELINES)
      expect(mounted.sources.map((entry) => entry.id)).toContain(id)
      expect(mounted.app?.list(42).map((scope) => scope.id)).toEqual(['1001'])

      expect(mounted.app?.disable({ installationId: 42, kind: 'repo', id: '1001' })).toBe(true)
      expect(mounted.projects.map((candidate) => candidate.id)).not.toContain(id)
      expect(mounted.pipelines().some((pipeline) => pipeline.trigger.scope?.projectId === id)).toBe(
        false,
      )
      expect(mounted.app?.list(42)).toEqual([])
    })
  })

  it('the engine sees a scope enabled after mounting, and stops seeing it when disabled', async () => {
    await using(async (mounted) => {
      const id = scopeSourceId(42, 'repo', '1001')
      const event = {
        id: 'e1',
        type: 'issue.status_changed',
        payload: { from: 'Todo', to: 'Refine', item: { status: 'Refine', labels: [] } },
        scope: { projectId: id, repo: 'acme/demo', issue: 7 },
        occurredAt: new Date().toISOString(),
        depth: 0,
      }
      const before = await mounted.engine.explain(event)
      expect(before.some((decision) => decision.sourceId === id)).toBe(false)
      mounted.app?.enable(repoScope('1001', 'demo'))
      const during = await mounted.engine.explain(event)
      expect(during.some((decision) => decision.sourceId === id)).toBe(true)
      mounted.app?.disable(repoScope('1001', 'demo'))
      const after = await mounted.engine.explain(event)
      expect(after.some((decision) => decision.sourceId === id)).toBe(false)
    })
  })

  it('the template actions resolve for its scopes, and not for anyone else', async () => {
    await using((mounted) => {
      const id = scopeSourceId(42, 'repo', '1001')
      mounted.app?.enable(repoScope('1001', 'demo'))
      expect(mounted.actions['template:desarrollo']).toContain('issue_body')
      // La del scope de la plantilla: la encuentra y la arma (sin agente, su `create` se niega).
      expect(() => mounted.instantiateAction('issue_body', id, mounted.services)).toThrow(
        /issue_body es de un agente/,
      )
      expect(() => mounted.instantiateAction('issue_body', 'runner', mounted.services)).toThrow(
        /no está en runner/,
      )
    })
  })

  it('a repo runs one flow: a separated repo leaves its Project, and returns when it goes back', async () => {
    await using((mounted) => {
      const projectId = scopeSourceId(42, 'project', '3')
      const reposOf = () =>
        mounted.projects
          .find((project) => project.id === projectId)
          ?.repos.map((repo) => `${repo.githubOwner}/${repo.githubRepo}`)

      mounted.app?.enable(projectScope(['acme/a', 'acme/b']))
      expect(reposOf()).toEqual(['acme/a', 'acme/b'])
      expect(mounted.projects.find((project) => project.id === projectId)).toMatchObject({
        boardKind: 'projects-v2',
        board: { owner: 'acme', number: 3, ownerKind: 'orgs' },
      })

      mounted.app?.enable(repoScope('1001', 'a'))
      expect(reposOf()).toEqual(['acme/b'])
      // Otra instalación con el mismo repo no lo saca.
      mounted.app?.enable({ ...repoScope('1001', 'b'), installationId: 7 })
      expect(reposOf()).toEqual(['acme/b'])

      mounted.app?.disable(repoScope('1001', 'a'))
      expect(reposOf()).toEqual(['acme/a', 'acme/b'])
    })
  })

  it('turning a scope back on keeps the edits of its source: it is not re-seeded', async () => {
    await using((mounted, app) => {
      const id = scopeSourceId(42, 'repo', '1001')
      mounted.app?.enable(repoScope('1001', 'demo'))
      const [refine] = app.definitions.source(id).read().pipelines
      app.definitions.put(id, 'pipeline', { ...refine?.doc, name: 'editada' })
      const rev = app.definitions.rev(id)

      mounted.app?.disable(repoScope('1001', 'demo'))
      mounted.app?.enable(repoScope('1001', 'demo'))
      expect(app.definitions.rev(id)).toBe(rev)
      expect(app.definitions.source(id).read().pipelines[0]?.doc.name).toBe('editada')
    })
  })

  it('mounts the saved scopes at boot', async () => {
    const app = openAppStore(':memory:')
    const first = await mount(config(), app)
    first.mounted.app?.enable(repoScope('1001', 'demo'))
    first.mounted.stop()

    const { mounted } = await mount(config(), app)
    try {
      expect(mounted.projects.map((project) => project.id)).toEqual([
        scopeSourceId(42, 'repo', '1001'),
      ])
    } finally {
      mounted.stop()
      app.close()
    }
  })

  it('a source that names an action its template does not bring is not seeded', async () => {
    const cfg = config()
    cfg.app = { templates: [...(cfg.app?.templates ?? []), readTemplate(brokenTemplate())] }
    await using((mounted, app) => {
      expect(() => mounted.app?.enable({ ...repoScope('1001', 'demo'), template: 'rota' })).toThrow(
        /no_existe/,
      )
      expect(app.definitions.sources()).toEqual([])
      expect(mounted.app?.list(42)).toEqual([])
      expect(mounted.projects).toEqual([])
    }, cfg)
  })

  it('an unknown template or a board of the wrong kind is refused', async () => {
    await using((mounted) => {
      expect(() => mounted.app?.enable({ ...repoScope('1', 'demo'), template: 'otra' })).toThrow(
        /no está en app.templates/,
      )
      expect(() =>
        mounted.app?.enable({ ...projectScope([]), board: { owner: 'acme', repo: 'demo' } }),
      ).toThrow(/un ámbito project/)
    })
  })
})
