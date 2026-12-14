import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEvent } from '@ia-flow/agent-engine'
import { SqliteDispatchJournal } from '@ia-flow/agent-engine-datasource-sqlite'
import { sourceEventCatalog } from '@ia-flow/agent-engine-definitions'
import {
  ActionCatalogSchema,
  BlockReadSchema,
  BlockRejectionSchema,
  DryRunResultSchema,
  EventSampleListSchema,
  EventTypeInfoSchema,
  EventTypeListSchema,
  ReplayResultSchema,
} from '@ia-flow/shared'
import { mountRunner } from '../boot.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'
import { memoryDriver } from '../engine/mountEngine.js'
import { ApiRouter } from '../http/ApiRouter.js'
import { createWebhookServer } from '../http/server.js'
import { inheritedTaskFields, taskEventCatalog } from '../intake/taskEventCatalog.js'
import { openAppStore } from '../storage/SqliteAppScopes.js'
import { scopeSourceId } from './AppScope.js'
import { appApi, createAppApi } from './appApi.js'
import { recordSamples } from './EventSamples.js'

const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')
const TOKEN = 'runner-secret'
const SOURCE = scopeSourceId(42, 'repo', '1001')
const SCOPE = '/42/scopes/repo/1001'

function config() {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'catalog-api-'))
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

/** Cuántas veces se le preguntó a GitHub por los repos de una instalación. */
const reposCalls: string[] = []

/** GitHub falso para personas: `member` ve la 42 (`acme`) y su repo `demo`; `partial` ve la 42
 *  pero sólo `acme/other`; `outsider` no ve la 42. */
const github = (async (input: string, init?: RequestInit) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const people: Record<string, { login: string; installations: number[]; repos: string[] }> = {
    member: { login: 'someone', installations: [42], repos: ['acme/demo'] },
    partial: { login: 'other', installations: [42], repos: ['acme/other'] },
    outsider: { login: 'nobody', installations: [9], repos: [] },
  }
  const token = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? ''
  const person = people[token]
  if (!person) return json({ message: 'Not Found' }, 404)
  const path = new URL(input).pathname
  if (path === '/user') return json({ login: person.login })
  if (path === '/user/installations') {
    return json({
      total_count: person.installations.length,
      installations: person.installations.map((id) => ({
        id,
        account: { login: id === 42 ? 'acme' : 'beta', type: 'Organization' },
      })),
    })
  }
  if (path === '/user/memberships/orgs/acme') return json({ role: 'member', state: 'active' })
  if (path === '/user/installations/42/repositories') {
    reposCalls.push(token)
    return json({
      total_count: person.repos.length,
      repositories: person.repos.map((full_name, id) => ({ id, full_name })),
    })
  }
  return json({ message: 'Not Found' }, 404)
}) as unknown as typeof fetch

const closers: Array<() => void> = []
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close()
})

/** El runner con la App (con muestras y eventos), la API servida y el repo 1001 de la 42
 *  prendido. */
async function start(app = openAppStore(':memory:')) {
  const mounted = await mountRunner(config(), {
    log: () => undefined,
    testing: { githubFetch: github, storeDriver: memoryDriver },
    app: {
      definitions: app.definitions,
      scopes: app.scopes,
      samples: app.samples,
      events: app.events,
    },
  })
  const router = new ApiRouter({ token: TOKEN, log: () => undefined })
  appApi(
    router,
    createAppApi({
      scopes: mounted.app as NonNullable<typeof mounted.app>,
      ...(mounted.blocks ? { blocks: mounted.blocks } : {}),
      ...(mounted.catalog ? { catalog: mounted.catalog } : {}),
      fetchImpl: github,
    }),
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
    app.close()
  })
  const base = `http://localhost:${(server.address() as AddressInfo).port}/api/app/installations`
  const call = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = { 'x-ia-flow-token': TOKEN },
  ) =>
    fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const enabled = await call('POST', `${SCOPE}/flow`, {
    enabled: true,
    board: { owner: 'acme', repo: 'demo' },
    vars: { reviewers: ['someone'] },
  })
  expect(enabled.status).toBe(200)
  return { mounted, app, call }
}

/** Un evento de task de este ámbito, como lo publica `resolve_task`. */
const taskEvent = (type: string, payload: Record<string, unknown>, projectId = SOURCE) =>
  createEvent(type, payload, { scope: { projectId } })

/** La card que llega a Build desde Refine. */
const ARRIVES_AT_BUILD = {
  eventType: 'issue.status_changed',
  from: 'Refine',
  to: 'Build',
  item: { status: 'Build', blocked: false, labels: [] },
  owner: 'acme',
  repo: 'demo',
  number: 7,
}

describe('App API: events, actions and dry-run', () => {
  it('the event types are the catalog that validates the when: nothing more, nothing less', async () => {
    const { call, app } = await start()
    const res = await call('GET', `${SCOPE}/events/types`)
    expect(res.status).toBe(200)
    const list = EventTypeListSchema.parse(await res.json())
    expect(list.source_id).toBe(SOURCE)

    // El mismo que arma `boot.ts` para la fuente: el de las tasks, el del engine y sus `events/`.
    const catalog = sourceEventCatalog(app.definitions.source(SOURCE).read(), {
      events: taskEventCatalog(),
      inheritedFields: inheritedTaskFields(),
    })
    expect(catalog).toBeDefined()
    expect(list.types.map((t) => t.type).sort()).toEqual((catalog?.types() ?? []).sort())
    for (const info of list.types) {
      const schema = catalog?.get(info.type)
      expect(new Set(info.fields.map((f) => f.path))).toEqual(
        new Set(schema?.fields.map((f) => f.path)),
      )
      expect(info.label.length).toBeGreaterThan(0)
      expect(info.phrase.startsWith('Cuando')).toBe(true)
    }

    const arrive = list.types.find((t) => t.type === 'issue.status_changed')
    expect(arrive).toMatchObject({ origin: 'task', label: 'Llega a la columna', open: false })
    expect(arrive?.fields.find((f) => f.path === 'from')).toMatchObject({ optional: true })
    const ci = list.types.find((t) => t.type === 'check_suite')
    expect(ci?.fields.find((f) => f.path === 'conclusion')?.values).toContain('failure')
    expect(list.types.find((t) => t.type === 'agent.reviewer.failed')).toMatchObject({
      origin: 'engine',
      phrase: 'Cuando el agente reviewer falla',
    })
  })

  it('a source event shows up with its description; an open one shows what was seen', async () => {
    const { call, app } = await start()
    const rev = app.definitions.rev(SOURCE)
    const put = await call('PUT', `${SCOPE}/events/deploy`, {
      doc: { id: 'deploy', description: 'Se despliega', open: true, fields: { env: 'string' } },
      if_rev: rev,
    })
    expect(put.status).toBe(200)
    recordSamples(app.samples)(taskEvent('issue.created', {}))
    const res = await call('GET', `${SCOPE}/events/types/deploy`)
    expect(res.status).toBe(200)
    const info = EventTypeInfoSchema.parse(await res.json())
    expect(info).toMatchObject({
      origin: 'source',
      label: 'Se despliega',
      open: true,
      seen_fields: [],
      fields: [{ path: 'env', type: 'string' }],
    })
    expect((await call('GET', `${SCOPE}/events/types/nope`)).status).toBe(404)
  })

  it('samples: only task events of a scope of the installation, newest first', async () => {
    const { call, mounted, app } = await start()
    const record = recordSamples(app.samples)
    record(taskEvent('issue.status_changed', ARRIVES_AT_BUILD))
    record(taskEvent('issue.status_changed', { ...ARRIVES_AT_BUILD, to: 'Tests' }))
    record(taskEvent('github.issues', { action: 'opened' }))
    record(taskEvent('issue.status_changed', ARRIVES_AT_BUILD, 'desarrollo'))
    record(taskEvent('issue.status_changed', ARRIVES_AT_BUILD, scopeSourceId(7, 'repo', '1')))
    // Lo que pasa por el bus del runner también queda (`issue.created`: nadie lo escucha).
    await mounted.bus.publish(taskEvent('issue.created', { number: 7 }))

    const res = await call('GET', `${SCOPE}/events/types/issue.status_changed/samples`)
    expect(res.status).toBe(200)
    const { samples } = EventSampleListSchema.parse(await res.json())
    expect(samples.map((s) => s.payload.to)).toEqual(['Tests', 'Build'])
    expect(app.samples.counts(42)).toEqual({ 'issue.status_changed': 2, 'issue.created': 1 })
    expect(app.samples.counts(7)).toEqual({ 'issue.status_changed': 1 })
    const types = EventTypeListSchema.parse(
      await (await call('GET', `${SCOPE}/events/types`)).json(),
    )
    expect(types.types.find((t) => t.type === 'issue.created')?.samples_count).toBe(1)
  })

  it('a saved event, against a draft, says which flow would run and why the others not', async () => {
    const { call, app } = await start()
    recordSamples(app.samples)(taskEvent('issue.status_changed', ARRIVES_AT_BUILD))

    const saved = await call('POST', `${SCOPE}/dry-run`, {
      sample: { type: 'issue.status_changed', index: 0 },
    })
    expect(saved.status).toBe(200)
    const result = DryRunResultSchema.parse(await saved.json())
    expect(result).toMatchObject({ against: 'saved', paused: false })
    expect(result.event.payload.to).toBe('Build')
    const byId = Object.fromEntries(result.decisions.map((d) => [d.flow_id, d]))
    expect(byId['build-arrival']).toMatchObject({ verdict: 'ran' })
    expect(byId['build-arrival']?.steps).toEqual([{ id: 'implementer', type: 'agent' }])
    for (const other of ['refine', 'build-reentry', 'review']) {
      expect(byId[other]?.verdict).toBe('mismatch')
      expect(byId[other]?.reason).toBeTruthy()
      expect(byId[other]?.steps).toBeUndefined()
    }
    expect(byId.review?.reason).toContain('Tests')

    const { doc } = BlockReadSchema.parse(
      await (await call('GET', `${SCOPE}/flows/build-arrival`)).json(),
    )
    const rev = app.definitions.rev(SOURCE)
    const draft = await call('POST', `${SCOPE}/dry-run`, {
      sample: { type: 'issue.status_changed', index: 0 },
      draft: {
        changes: [
          {
            op: 'put',
            kind: 'flows',
            id: 'build-arrival',
            doc: { ...doc, when: [{ field: 'to', op: 'eq', value: 'Deploy' }] },
          },
        ],
      },
    })
    expect(draft.status).toBe(200)
    const after = DryRunResultSchema.parse(await draft.json())
    expect(after.against).toBe('draft')
    const arrival = after.decisions.find((d) => d.flow_id === 'build-arrival')
    expect(arrival?.verdict).toBe('mismatch')
    expect(arrival?.reason).toContain('Deploy')
    // Nada se guardó.
    expect(app.definitions.rev(SOURCE)).toBe(rev)
  })

  it('a dry-run with an event by hand; a draft that does not build is 422; a missing sample 404', async () => {
    const { call } = await start()
    const byHand = await call('POST', `${SCOPE}/dry-run`, {
      event: { type: 'issue.status_changed', payload: { ...ARRIVES_AT_BUILD, to: 'Refine' } },
    })
    expect(byHand.status).toBe(200)
    const decisions = DryRunResultSchema.parse(await byHand.json()).decisions
    expect(decisions.find((d) => d.verdict === 'ran')).toBeUndefined()

    const broken = await call('POST', `${SCOPE}/dry-run`, {
      event: { type: 'issue.status_changed', payload: ARRIVES_AT_BUILD },
      draft: {
        changes: [
          {
            op: 'put',
            kind: 'flows',
            id: 'build-arrival',
            doc: { id: 'build-arrival', on: ['issue.status_changed'], do: [{ agent: 'nadie' }] },
          },
        ],
      },
    })
    expect(broken.status).toBe(422)
    const rejection = BlockRejectionSchema.parse(await broken.json())
    expect(rejection.problems[0]?.ref).toEqual({ kind: 'flows', id: 'build-arrival' })

    const missing = await call('POST', `${SCOPE}/dry-run`, {
      sample: { type: 'issue.status_changed', index: 3 },
    })
    expect(missing.status).toBe(404)
    expect((await call('POST', `${SCOPE}/dry-run`, { nope: true })).status).toBe(400)
  })

  it('catalog/actions: the runner and template actions with their input as JSON Schema', async () => {
    const { call } = await start()
    const res = await call('GET', `${SCOPE}/catalog/actions`)
    expect(res.status).toBe(200)
    const { actions } = ActionCatalogSchema.parse(await res.json())
    const ids = actions.map((a) => a.id)
    expect(ids).toContain('post_comment')
    expect(ids).toContain('issue_body')
    const postComment = actions.find((a) => a.id === 'post_comment')
    expect(postComment?.description.length).toBeGreaterThan(0)
    expect(postComment?.input).toMatchObject({ type: 'object' })
  })

  it('access: 401 without a token, 404 outside or without flow, a member reads and dry-runs', async () => {
    const { call } = await start()
    const as = (token: string) => ({ 'x-github-token': token })
    const types = `${SCOPE}/events/types`
    expect((await call('GET', types, undefined, {})).status).toBe(401)
    expect((await call('GET', types, undefined, as('outsider'))).status).toBe(404)
    expect((await call('GET', types, undefined, as('member'))).status).toBe(200)
    const event = { event: { type: 'issue.created', payload: {} } }
    expect((await call('POST', `${SCOPE}/dry-run`, event, as('member'))).status).toBe(200)
    expect((await call('POST', `${SCOPE}/dry-run`, event, as('outsider'))).status).toBe(404)
    expect((await call('GET', `${SCOPE}/catalog/actions`, undefined, {})).status).toBe(401)
    expect((await call('GET', '/42/scopes/repo/2002/events/types')).status).toBe(404)
  })
})

describe('App API: samples are private to the repos a person sees (T213)', () => {
  const as = (token: string) => ({ 'x-github-token': token })
  /** Una de `acme/demo`, una de `acme/secreto` y una sin repo. */
  async function withSamples() {
    const started = await start()
    const record = recordSamples(started.app.samples)
    record(taskEvent('issue.status_changed', { ...ARRIVES_AT_BUILD, repo: 'secreto', to: 'X' }))
    record(taskEvent('issue.status_changed', { ...ARRIVES_AT_BUILD, number: 1 }))
    record(taskEvent('issue.status_changed', { to: 'Build', item: { status: 'Build' } }))
    return started
  }
  const samplesOf = async (call: Awaited<ReturnType<typeof start>>['call'], h: object) => {
    const res = await call(
      'GET',
      `${SCOPE}/events/types/issue.status_changed/samples`,
      undefined,
      h as Record<string, string>,
    )
    expect(res.status).toBe(200)
    return EventSampleListSchema.parse(await res.json()).samples.map((s) => s.payload)
  }
  const countOf = async (call: Awaited<ReturnType<typeof start>>['call'], h: object) => {
    const list = EventTypeListSchema.parse(
      await (
        await call('GET', `${SCOPE}/events/types`, undefined, h as Record<string, string>)
      ).json(),
    )
    const one = EventTypeInfoSchema.parse(
      await (
        await call(
          'GET',
          `${SCOPE}/events/types/issue.status_changed`,
          undefined,
          h as Record<string, string>,
        )
      ).json(),
    )
    expect(list.types.find((t) => t.type === 'issue.status_changed')?.samples_count).toBe(
      one.samples_count,
    )
    return one.samples_count
  }

  it('★ a person who does not see a repo gets none of its samples; one who does, does; the operator all', async () => {
    const { call } = await withSamples()
    expect((await samplesOf(call, as('member'))).map((p) => p.repo)).toEqual(['demo'])
    expect((await samplesOf(call, as('partial'))).map((p) => p.repo)).toEqual([])
    expect((await samplesOf(call, { 'x-ia-flow-token': TOKEN })).map((p) => p.repo)).toEqual([
      undefined,
      'demo',
      'secreto',
    ])
    expect(await countOf(call, as('member'))).toBe(1)
    expect(await countOf(call, as('partial'))).toBe(0)
    expect(await countOf(call, { 'x-ia-flow-token': TOKEN })).toBe(3)

    const dryRun = (index: number, h: Record<string, string>) =>
      call('POST', `${SCOPE}/dry-run`, { sample: { type: 'issue.status_changed', index } }, h)
    // Para `member`, la 0 es la de `demo` (la única que ve) y la 1 no existe.
    const mine = DryRunResultSchema.parse(await (await dryRun(0, as('member'))).json())
    expect(mine.event.payload.repo).toBe('demo')
    expect((await dryRun(1, as('member'))).status).toBe(404)
    expect((await dryRun(0, as('partial'))).status).toBe(404)
    const operator = DryRunResultSchema.parse(
      await (await dryRun(2, { 'x-ia-flow-token': TOKEN })).json(),
    )
    expect(operator.event.payload.repo).toBe('secreto')
  })

  it('★ seen_fields of an open type only come from the samples of visible repos', async () => {
    const { call, app } = await start()
    const put = await call('PUT', `${SCOPE}/events/deploy`, {
      doc: { id: 'deploy', description: 'Se despliega', open: true, fields: { env: 'string' } },
      if_rev: app.definitions.rev(SOURCE),
    })
    expect(put.status).toBe(200)
    app.samples.record(42, {
      type: 'deploy',
      recordedAt: new Date().toISOString(),
      payload: { owner: 'acme', repo: 'demo', visible_field: 'x' },
    })
    app.samples.record(42, {
      type: 'deploy',
      recordedAt: new Date().toISOString(),
      payload: { owner: 'acme', repo: 'secreto', hidden_field: 'y' },
    })
    const seen = async (h: Record<string, string>) =>
      EventTypeInfoSchema.parse(
        await (await call('GET', `${SCOPE}/events/types/deploy`, undefined, h)).json(),
      ).seen_fields?.map((f) => f.path)
    expect(await seen(as('member'))).toEqual(['owner', 'repo', 'visible_field'])
    expect(await seen(as('partial'))).toEqual([])
    expect(await seen({ 'x-ia-flow-token': TOKEN })).toEqual([
      'owner',
      'repo',
      'hidden_field',
      'visible_field',
    ])
  })

  it('an old sample saved with its content comes out redacted', async () => {
    const { call, app } = await start()
    app.samples.record(42, {
      type: 'issue_comment',
      recordedAt: new Date().toISOString(),
      payload: {
        ...ARRIVES_AT_BUILD,
        eventType: 'issue_comment',
        body: 'texto privado',
        task: { title: 'T', description: 'body privado', comments: 'c', repo_prompts: 'n' },
      },
    })
    const res = await call('GET', `${SCOPE}/events/types/issue_comment/samples`)
    const [payload] = EventSampleListSchema.parse(await res.json()).samples.map((s) => s.payload)
    expect(payload).toMatchObject({ owner: 'acme', repo: 'demo', task: { title: 'T' } })
    expect(payload).not.toHaveProperty('body')
    expect(payload?.task).toEqual({ title: 'T' })
    const dry = DryRunResultSchema.parse(
      await (
        await call('POST', `${SCOPE}/dry-run`, { sample: { type: 'issue_comment', index: 0 } })
      ).json(),
    )
    expect(dry.event.payload).not.toHaveProperty('body')
  })

  it('two requests in a row of the same person ask GitHub for her repos once', async () => {
    const { call } = await withSamples()
    reposCalls.length = 0
    await samplesOf(call, as('member'))
    await countOf(call, as('member'))
    expect(reposCalls).toEqual(['member'])
    // Un dry-run con un evento a mano no pregunta.
    reposCalls.length = 0
    await call(
      'POST',
      `${SCOPE}/dry-run`,
      { event: { type: 'issue.created', payload: {} } },
      as('partial'),
    )
    expect(reposCalls).toEqual([])
  })
})

const DAY_MS = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString()

/** El runner con la base en un archivo, y un journal real sobre ella: cada evento queda en
 *  `event_log` con lo que decidió el engine montado (la fuente guardada del ámbito). */
async function startWithLog() {
  const dir = mkdtempSync(join(ROOT, 'replay-db-'))
  const path = join(dir, 'runner.sqlite')
  const started = await start(openAppStore(path))
  const database = new Database(path)
  closers.push(() => database.close())
  const journal = new SqliteDispatchJournal({ database })
  const log = async (
    payload: Record<string, unknown>,
    opts: { occurredAt: string; depth?: number; type?: string; projectId?: string },
  ) => {
    const event = createEvent(opts.type ?? 'issue.status_changed', payload, {
      scope: { projectId: opts.projectId ?? SOURCE, issue: 'acme/demo#7' },
      depth: opts.depth ?? 1,
      occurredAt: opts.occurredAt,
    })
    journal.record({
      event,
      decisions: await started.mounted.engine.explain(event),
      outcome: 'dispatched',
    })
    return event.id
  }
  return { ...started, log }
}

/** El borrador del criterio de B6: `build-arrival` sólo cuando llega a Deploy. */
async function arrivalOnDeploy(call: Awaited<ReturnType<typeof start>>['call']) {
  const { doc } = BlockReadSchema.parse(
    await (await call('GET', `${SCOPE}/flows/build-arrival`)).json(),
  )
  return {
    changes: [
      {
        op: 'put',
        kind: 'flows',
        id: 'build-arrival',
        doc: { ...doc, when: [{ field: 'to', op: 'eq', value: 'Deploy' }] },
      },
    ],
  }
}

describe('App API: replay of the stored events of a scope', () => {
  it('a draft that changes a when shows which events of the last week change and which not', async () => {
    const { call, app, log } = await startWithLog()
    const toBuild = await log(ARRIVES_AT_BUILD, { occurredAt: ago(1) })
    const toRefine = await log(
      { ...ARRIVES_AT_BUILD, from: 'Backlog', to: 'Refine', item: { status: 'Refine' } },
      { occurredAt: ago(2) },
    )
    await log(ARRIVES_AT_BUILD, { occurredAt: ago(10) })
    // Un webhook crudo no guarda su payload; uno de otro ámbito no es de este.
    await log({ action: 'opened' }, { occurredAt: ago(1), depth: 0, type: 'github.issues' })
    await log(ARRIVES_AT_BUILD, { occurredAt: ago(1), projectId: scopeSourceId(42, 'repo', '9') })
    const rev = app.definitions.rev(SOURCE)

    const res = await call('POST', `${SCOPE}/replay`, { draft: await arrivalOnDeploy(call) })
    expect(res.status).toBe(200)
    const result = ReplayResultSchema.parse(await res.json())
    expect(result).toMatchObject({
      against: 'draft',
      paused: false,
      summary: { events: 2, changed: 1, unchanged: 1, skipped: 1 },
    })
    expect(Date.parse(result.since)).toBeLessThan(Date.parse(ago(6.9)))
    expect(result.events.map((e) => e.event_id)).toEqual([toBuild, toRefine])

    const [build, refine] = result.events
    expect(build).toMatchObject({
      type: 'issue.status_changed',
      task_ref: 'acme/demo#7',
      changed: true,
      before: ['build-arrival'],
      after: [],
    })
    expect(build?.changes).toHaveLength(1)
    expect(build?.changes[0]).toMatchObject({
      flow_id: 'build-arrival',
      before: 'ran',
      after: 'mismatch',
    })
    expect(build?.changes[0]?.reason).toContain('Deploy')
    expect(refine).toMatchObject({ changed: false, changes: [] })
    expect(refine?.before).toEqual(refine?.after ?? [])
    // Nada se guardó.
    expect(app.definitions.rev(SOURCE)).toBe(rev)
  })

  it('without a draft, the saved source against what was decided: all unchanged', async () => {
    const { call, log } = await startWithLog()
    await log(ARRIVES_AT_BUILD, { occurredAt: ago(1) })
    await log({ ...ARRIVES_AT_BUILD, to: 'Review' }, { occurredAt: ago(3) })
    const res = await call('POST', `${SCOPE}/replay`, {})
    expect(res.status).toBe(200)
    const result = ReplayResultSchema.parse(await res.json())
    expect(result.against).toBe('saved')
    expect(result.summary).toEqual({ events: 2, changed: 0, unchanged: 2, skipped: 0 })
    expect(result.events[0]?.before).toEqual(['build-arrival'])
    expect(result.events[0]?.after).toEqual(['build-arrival'])
  })

  it('since and limit: older events do not enter, the newest first', async () => {
    const { call, log } = await startWithLog()
    const newest = await log(ARRIVES_AT_BUILD, { occurredAt: ago(1) })
    await log(ARRIVES_AT_BUILD, { occurredAt: ago(2) })
    await log(ARRIVES_AT_BUILD, { occurredAt: ago(4) })
    const since = ago(3)
    const recent = ReplayResultSchema.parse(
      await (await call('POST', `${SCOPE}/replay`, { since })).json(),
    )
    expect(recent.since).toBe(since)
    expect(recent.summary.events).toBe(2)
    const one = ReplayResultSchema.parse(
      await (await call('POST', `${SCOPE}/replay`, { limit: 1 })).json(),
    )
    expect(one.events.map((e) => e.event_id)).toEqual([newest])
    expect((await call('POST', `${SCOPE}/replay`, { since: 'ayer' })).status).toBe(400)
  })

  it('a draft that does not build is 422; paused is reported, not applied', async () => {
    const { call, mounted, log } = await startWithLog()
    await log(ARRIVES_AT_BUILD, { occurredAt: ago(1) })
    const broken = await call('POST', `${SCOPE}/replay`, {
      draft: {
        changes: [
          {
            op: 'put',
            kind: 'flows',
            id: 'build-arrival',
            doc: { id: 'build-arrival', on: ['issue.status_changed'], do: [{ agent: 'nadie' }] },
          },
        ],
      },
    })
    expect(broken.status).toBe(422)
    expect(BlockRejectionSchema.parse(await broken.json()).problems[0]?.ref).toEqual({
      kind: 'flows',
      id: 'build-arrival',
    })

    mounted.app?.pause(42, true)
    const paused = ReplayResultSchema.parse(
      await (await call('POST', `${SCOPE}/replay`, {})).json(),
    )
    expect(paused.paused).toBe(true)
    expect(paused.events[0]?.after).toEqual(['build-arrival'])
  })

  it('access: 401 without a token, 404 outside or without flow, a member replays', async () => {
    const { call } = await start()
    const as = (token: string) => ({ 'x-github-token': token })
    const replay = `${SCOPE}/replay`
    expect((await call('POST', replay, {}, {})).status).toBe(401)
    expect((await call('POST', replay, {}, as('outsider'))).status).toBe(404)
    expect((await call('POST', replay, {}, as('member'))).status).toBe(200)
    expect((await call('POST', '/42/scopes/repo/2002/replay', {})).status).toBe(404)
  })
})
