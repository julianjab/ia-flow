import { describe, expect, it } from 'bun:test'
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
import { type MountedRunner, mountRunner } from '../boot.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'
import { memoryDriver } from '../engine/mountEngine.js'
import { openAppStore } from '../storage/SqliteAppScopes.js'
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

/** GitHub de mentira: `tok-<id>` por instalación, y qué token llegó a cada request. */
function fakeGithub() {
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

async function mount() {
  const github = fakeGithub()
  const app = openAppStore(':memory:')
  const mounted = await mountRunner(config(), {
    log: () => undefined,
    testing: {
      githubFetch: github.fetchImpl,
      storeDriver: memoryDriver,
      app: { appId: '123', privateKey },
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
