import { describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type Action,
  createEvent,
  EventBus,
  isAgent,
  type PipelineExecutionContext,
} from '@ia-flow/agent-engine'
import { NodeShellRunner, type ShellResult, type ShellRunner } from '@ia-flow/workspace'
import workspaceActions from '../actions/builtin/workspace.js'
import type { ActionDefinition } from '../actions/defineAction.js'
import { type MountedRunner, type MountOptions, mountRunner } from '../boot.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'
import { memoryDriver } from '../engine/mountEngine.js'
import { EpicReader } from '../inbox/EpicReader.js'
import { RepoIssuesReader } from '../inbox/RepoIssuesReader.js'
import { replayPullRequest, simulateIssue } from '../intake/dispatch.js'
import { openAppStore } from '../storage/SqliteAppScopes.js'
import { githubPullRequests } from '../workspace/ClosedPrWorktrees.js'
import { scopeSourceId } from './AppScope.js'
import type { EnableRequest } from './AppScopes.js'

const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')

/** Una clave efímera: ningún PEM real. */
const privateKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
}).privateKey

/** La App prendida y un proyecto del YAML (`yaml`, sobre un Project v2 de `acme`). */
function config() {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'installations-'))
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
      '    yaml:',
      '      board: https://github.com/orgs/acme/projects/9',
      'app:',
      '  templates: [desarrollo]',
      '',
    ].join('\n'),
  )
  return loadRunnerConfig(dir)
}

interface Seen {
  path: string
  /** El body de un request (las variables de un GraphQL dicen de qué repo o board es). */
  body: string
  token: string
}

/** GitHub de mentira: `tok-<id>` por instalación, y qué token llegó a cada request. `respond`
 *  contesta un path con algo propio (sin él, `{}`). */
function fakeGithub(respond: (path: string) => unknown = () => undefined) {
  const minted: string[] = []
  const seen: Seen[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const mint = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(url.pathname)
    if (mint && init?.method === 'POST') {
      minted.push(mint[1] as string)
      return Response.json({
        token: `tok-${mint[1]}`,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      })
    }
    const token = (new Headers(init?.headers).get('authorization') ?? '').replace(
      /^(Bearer|token) /i,
      '',
    )
    const body = typeof init?.body === 'string' ? init.body : ''
    seen.push({ path: url.pathname, body, token })
    const own = respond(url.pathname)
    if (own !== undefined) return Response.json(own)
    return url.pathname === '/graphql'
      ? Response.json({ data: {} })
      : Response.json({}, { status: 200 })
  }) as unknown as typeof fetch
  return { fetchImpl, minted, seen }
}

const repoScope = (installationId: number, id: string, repo: string): EnableRequest => ({
  installationId,
  kind: 'repo',
  id,
  template: 'desarrollo',
  board: { owner: 'acme', repo },
  vars: { reviewers: ['someone'] },
})

function context(type: string, payload: Record<string, unknown>): PipelineExecutionContext {
  return { event: createEvent(type, payload), steps: {}, bus: new EventBus(), pipelineId: 'test' }
}

/** El `update_issue` del `onExhausted` de `ci-red` de una fuente: lo armó el loader para ella. */
function updateIssueOf(mounted: MountedRunner, sourceId: string): Action {
  const pipeline = mounted
    .pipelines()
    .find(
      (candidate) => candidate.id === 'ci-red' && candidate.trigger.scope?.projectId === sourceId,
    )
  const step = pipeline?.maxRuns?.onExhausted.find(
    (candidate) => !isAgent(candidate) && candidate.id === 'update_issue',
  )
  if (!step) throw new Error(`${sourceId}: sin update_issue en ci-red`)
  return step as Action
}

async function mount(
  options: {
    respond?: (path: string) => unknown
    workspace?: NonNullable<MountOptions['testing']>['workspace']
    workspaceDir?: string
  } = {},
) {
  const github = fakeGithub(options.respond)
  const app = openAppStore(':memory:')
  const mounted = await mountRunner(config(), {
    log: () => undefined,
    ...(options.workspaceDir ? { workspaceDir: options.workspaceDir } : {}),
    testing: {
      githubFetch: github.fetchImpl,
      storeDriver: memoryDriver,
      app: { appId: '123', privateKey },
      ...(options.workspace ? { workspace: options.workspace } : {}),
    },
    app: { definitions: app.definitions, scopes: app.scopes },
  })
  return { mounted, app, github }
}

describe('a shared runner with scopes of two installations', () => {
  it('each scope talks to GitHub with the token of its own installation', async () => {
    const { mounted, app, github } = await mount()
    try {
      mounted.app?.enable(repoScope(42, '1001', 'one'))
      mounted.app?.enable(repoScope(77, '2002', 'two'))
      const one = scopeSourceId(42, 'repo', '1001')
      const two = scopeSourceId(77, 'repo', '2002')

      // Una action de GitHub de cada ámbito, armada por el loader para su fuente.
      await updateIssueOf(mounted, one).run(
        context('check_suite', { owner: 'acme', repo: 'one', number: 7 }),
        {},
      )
      await updateIssueOf(mounted, two).run(
        context('check_suite', { owner: 'acme', repo: 'two', number: 8 }),
        {},
      )
      // El board de cada ámbito y el del YAML.
      await mounted.boards
        .of(one)
        .cards()
        .catch(() => [])
      await mounted.boards
        .of(two)
        .cards()
        .catch(() => [])
      await mounted.boards.of('yaml').meta()

      const tokensOf = (match: (seen: Seen) => boolean) =>
        [...new Set(github.seen.filter(match).map((seen) => seen.token))].sort()
      expect(tokensOf((seen) => seen.path === '/repos/acme/one/issues/7/labels')).toEqual([
        'tok-42',
      ])
      expect(tokensOf((seen) => seen.path === '/repos/acme/two/issues/8/labels')).toEqual([
        'tok-77',
      ])
      // Las lecturas del board: las de un ámbito con el suyo, la del YAML con el de siempre.
      const graphql = (variables: string) =>
        tokensOf((seen) => seen.path === '/graphql' && seen.body.includes(variables))
      expect(graphql('"owner":"acme","repo":"one"')).toEqual(['tok-42'])
      expect(graphql('"owner":"acme","repo":"two"')).toEqual(['tok-77'])
      expect(graphql('"owner":"acme","number":9')).toEqual(['test'])
      // Un token por instalación, pedido una sola vez.
      expect(github.minted.sort()).toEqual(['42', '77'])
    } finally {
      mounted.stop()
      app.close()
    }
  })

  it('the intake reads each scope task with the client of its installation', async () => {
    const { mounted, app, github } = await mount()
    try {
      mounted.app?.enable(repoScope(42, '1001', 'one'))
      mounted.app?.enable(repoScope(77, '2002', 'two'))
      const intake = mounted.instantiateAction('resolve_task', 'runner', mounted.services)
      const webhook = (installation: number, repo: string, number: number) =>
        context('github.issues', {
          action: 'labeled',
          label: { name: 'blocked' },
          installation: { id: installation },
          issue: { number, title: 't', body: '', labels: [], state: 'open', user: { login: 'x' } },
          repository: { full_name: `acme/${repo}`, name: repo, owner: { login: 'acme' } },
          sender: { login: 'someone' },
        })
      await intake.run(webhook(42, 'one', 7), {}).catch(() => undefined)
      await intake.run(webhook(77, 'two', 8), {}).catch(() => undefined)

      const touching = (repo: string) =>
        github.seen.filter(
          (seen) => seen.path.includes(`/acme/${repo}`) || seen.body.includes(`"${repo}"`),
        )
      expect(touching('one').length).toBeGreaterThan(0)
      expect(touching('two').length).toBeGreaterThan(0)
      expect([...new Set(touching('one').map((seen) => seen.token))]).toEqual(['tok-42'])
      expect([...new Set(touching('two').map((seen) => seen.token))]).toEqual(['tok-77'])
    } finally {
      mounted.stop()
      app.close()
    }
  })
})

describe('bash_run with githubAuth in the global source (T212)', () => {
  it('a command gets the token of the installation of its task repo or its account; a foreign account, none (T212)', async () => {
    const { mounted, app } = await mount()
    try {
      mounted.app?.enable(repoScope(77, '2002', 'two'))
      // El worktree: un repo git vacío en el tmp (el clone no importa acá, sí la credencial).
      const dir = mkdtempSync(join(tmpdir(), 'ia-flow-global-bash-'))
      execFileSync('git', ['init', '-q', dir])
      // Lo que recibe el comando: la credencial que resuelven los servicios globales del runner.
      const received: Array<string | undefined> = []
      const services = {
        ...mounted.services,
        session: {
          ...mounted.services.session,
          dirFor: async () => dir,
          takeNotice: async () => undefined,
        } as unknown as typeof mounted.services.session,
        gitCredential: async (repo?: { owner: string; repo: string }) => {
          const token = await mounted.services.gitCredential(repo)
          received.push(token)
          return token
        },
      } as typeof mounted.services
      // Como la arma el loader para la fuente global (`runner`), con sus `options` del YAML.
      const definition = (workspaceActions as ActionDefinition[]).find(
        (candidate) => candidate.id === 'bash_run',
      )
      const bash = definition?.create({
        sourceId: 'runner',
        options: { githubAuth: true },
        projects: () => [],
        services,
      }) as Action
      const task = (repo: string, owner = 'acme') =>
        context('task.moved', {
          owner,
          repo,
          number: 8,
          task: { id: `${owner}/${repo}#8`, branch: 'ia-flow/8' },
        })

      // Un remote que no existe: git falla, pero antes pide la credencial.
      await bash.run(task('two'), { command: 'git ls-remote nope' })
      // Sin ámbito, pero de la cuenta de la 77: nunca el token del runner.
      await bash.run(task('three'), { command: 'git ls-remote nope' })
      // De ninguna instalación ni de una cuenta del YAML: sin token (el del runner llega a sus repos).
      await bash.run(task('x', 'evil'), { command: 'git ls-remote nope' })
      // Sin repo en el evento: el del runner, como antes.
      await bash.run(context('task.moved', {}), { command: 'git ls-remote nope' })
      expect(received).toEqual(['tok-77', 'tok-77', undefined, 'test'])
    } finally {
      mounted.stop()
      app.close()
    }
  })
})

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim()

/** Un "GitHub" local para `name`: un bare con `main` y la branch `ia-flow/7`. */
function bareRemote(root: string, name: string): string {
  const bare = join(root, `${name}.git`)
  const seed = join(root, `${name}-seed`)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  execFileSync('git', ['clone', '-q', bare, seed], { stdio: 'ignore' })
  writeFileSync(join(seed, 'README.md'), `${name}\n`)
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'base')
  git(seed, 'push', '-q', 'origin', 'HEAD:main')
  git(seed, 'push', '-q', 'origin', 'HEAD:refs/heads/ia-flow/7')
  return bare
}

/** Decenas de procesos de git real (clone, fetch, push de tres repos): solo tarda 2-5 s, y con la
 *  máquina cargada pasa los 5 s por defecto. */
const GIT_REAL_TIMEOUT_MS = 20_000

const REPOS = ['one', 'two', 'three'] as const

/** git real; de cada comando de red, el subcomando, el repo (por su cwd o su URL) y el token del
 *  `-c http.https://github.com/.extraHeader` (contra `file://` git no lo usa: nada sale a la red). */
class RecordingShell implements ShellRunner {
  readonly network: { command: string; repo?: string; token?: string }[] = []
  readonly #inner = new NodeShellRunner()

  async run(args: string[], cwd: string): Promise<ShellResult> {
    const command = args.slice(1).find((arg, i, rest) => arg !== '-c' && rest[i - 1] !== '-c')
    if (command && ['clone', 'fetch', 'ls-remote', 'push'].includes(command)) {
      const basic = args
        .find((arg) => arg.startsWith('http.https://github.com/.extraHeader='))
        ?.split('Basic ')[1]
      const token = basic
        ? Buffer.from(basic, 'base64')
            .toString()
            .replace(/^x-access-token:/, '')
        : undefined
      const where = [cwd, ...args].join(' ')
      const repo = REPOS.find((name) => new RegExp(`/${name}(\\.git)?(/|\\s|$)`).test(where))
      this.network.push({ command, ...(repo ? { repo } : {}), ...(token ? { token } : {}) })
    }
    return this.#inner.run(args, cwd)
  }
}

describe('repos of two installations, outside of a scope action', () => {
  it(
    'the workspace clones, fetches and pushes each repo with the token of its installation',
    async () => {
      const root = mkdtempSync(join(tmpdir(), 'ia-flow-installation-git-'))
      const bares = Object.fromEntries(REPOS.map((name) => [name, bareRemote(root, name)]))
      const shell = new RecordingShell()
      const { mounted, app } = await mount({
        workspaceDir: join(root, 'workspace'),
        workspace: { shell, cloneUrl: (repo) => `file://${bares[repo.githubRepo]}` },
      })
      try {
        mounted.app?.enable(repoScope(42, '1001', 'one'))
        mounted.app?.enable(repoScope(77, '2002', 'two'))
        const { workspace } = mounted.services
        // Intercalados, y `three` sin ámbito: el token sale del repo de cada operación.
        for (const name of ['two', 'three', 'one']) {
          const clone = await workspace.ensureLocalClone({
            name,
            githubOwner: 'acme',
            githubRepo: name,
          })
          const { path } = await workspace.getOrCreateWorktree(
            { id: `acme/${name}#7`, issueNumber: 7 },
            clone,
            { branch: 'ia-flow/7' },
          )
          writeFileSync(join(path, 'change.txt'), `${name}\n`)
          git(path, 'add', '.')
          git(path, 'commit', '-q', '-m', `change ${name}`)
          expect(await workspace.publishBranch(path, 'ia-flow/7')).toMatchObject({
            status: 'pushed',
          })
        }

        const tokensOf = (name: string) => [
          ...new Set(shell.network.filter((call) => call.repo === name).map((call) => call.token)),
        ]
        const commandsOf = (name: string) =>
          new Set(shell.network.filter((call) => call.repo === name).map((call) => call.command))
        for (const name of REPOS) {
          expect(commandsOf(name)).toEqual(new Set(['clone', 'fetch', 'ls-remote', 'push']))
        }
        expect(tokensOf('one')).toEqual(['tok-42'])
        expect(tokensOf('two')).toEqual(['tok-77'])
        // Un repo sin instalación: la identidad del runner, como antes.
        expect(tokensOf('three')).toEqual(['test'])
        expect(shell.network.every((call) => call.repo !== undefined)).toBe(true)
      } finally {
        mounted.stop()
        app.close()
      }
    },
    GIT_REAL_TIMEOUT_MS,
  )

  it('the inbox readers read each repo with the client of its installation', async () => {
    const { mounted, app, github } = await mount({
      respond: (path) => (path.endsWith('/issues') ? [] : undefined),
    })
    try {
      mounted.app?.enable(repoScope(42, '1001', 'one'))
      mounted.app?.enable(repoScope(77, '2002', 'two'))
      // Como los arma `mountInbox`.
      const forRepo = (owner: string, repo: string) => mounted.githubForRepo(owner, repo)
      const issues = new RepoIssuesReader(forRepo)
      const epics = new EpicReader(forRepo, async () => [])
      for (const repo of ['acme/one', 'acme/two', 'acme/three']) {
        expect((await issues.issues(repo)).error).toBeUndefined()
      }
      await epics.detail('acme/one#5')
      await epics.detail('acme/two#6')
      await epics.detail('acme/three#9')

      const tokensOf = (match: (seen: Seen) => boolean) => [
        ...new Set(github.seen.filter(match).map((seen) => seen.token)),
      ]
      const rest = (repo: string) => tokensOf((seen) => seen.path === `/repos/acme/${repo}/issues`)
      const graphql = (repo: string) =>
        tokensOf((seen) => seen.path === '/graphql' && seen.body.includes(`"repo":"${repo}"`))
      expect(rest('one')).toEqual(['tok-42'])
      expect(rest('two')).toEqual(['tok-77'])
      expect(rest('three')).toEqual(['test'])
      expect(graphql('one')).toEqual(['tok-42'])
      expect(graphql('two')).toEqual(['tok-77'])
      expect(graphql('three')).toEqual(['test'])
    } finally {
      mounted.stop()
      app.close()
    }
  })

  it('--replay-pr, --issue and the closed-PR sweep read with the client of the repo installation', async () => {
    const { mounted, app, github } = await mount({
      respond: (path) => {
        if (/\/pulls\/\d+$/.test(path)) {
          return { base: { repo: { full_name: 'acme/one' } }, user: { login: 'someone' } }
        }
        return path.endsWith('/pulls') ? [] : undefined
      },
    })
    try {
      mounted.app?.enable(repoScope(42, '1001', 'one'))
      mounted.app?.enable(repoScope(77, '2002', 'two'))
      const log = () => undefined
      await replayPullRequest(mounted, { owner: 'acme', repo: 'one', number: 7 }, log)
      await simulateIssue(
        mounted,
        { owner: 'acme', repo: 'two', number: 8 },
        { label: 'x' },
        'someone',
        log,
      )
      const sweep = githubPullRequests((owner, repo) => mounted.githubForRepo(owner, repo))
      await sweep.ofBranch('acme', 'one', 'ia-flow/7')
      await sweep.ofBranch('acme', 'two', 'ia-flow/7')
      await sweep.ofBranch('acme', 'three', 'ia-flow/7')

      const tokensOf = (path: string) => [
        ...new Set(github.seen.filter((seen) => seen.path === path).map((seen) => seen.token)),
      ]
      expect(tokensOf('/repos/acme/one/pulls/7')).toEqual(['tok-42'])
      expect(tokensOf('/repos/acme/two/issues/8')).toEqual(['tok-77'])
      expect(tokensOf('/repos/acme/two')).toEqual(['tok-77'])
      expect(tokensOf('/repos/acme/one/pulls')).toEqual(['tok-42'])
      expect(tokensOf('/repos/acme/two/pulls')).toEqual(['tok-77'])
      expect(tokensOf('/repos/acme/three/pulls')).toEqual(['test'])
    } finally {
      mounted.stop()
      app.close()
    }
  })
})
