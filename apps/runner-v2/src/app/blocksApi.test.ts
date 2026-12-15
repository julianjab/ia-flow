import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Agent } from '@ia-flow/agent-engine'
import { YamlDefinitionSource } from '@ia-flow/agent-engine-datasource-yaml'
import {
  BlockExportSchema,
  BlockReadSchema,
  BlockRejectionSchema,
  BlockSummarySchema,
  SaveBlockResultSchema,
  ValidateResultSchema,
} from '@ia-flow/shared'
import { parse } from 'yaml'
import { mountRunner } from '../boot.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'
import { memoryDriver } from '../engine/mountEngine.js'
import { ApiRouter } from '../http/ApiRouter.js'
import { createWebhookServer } from '../http/server.js'
import { openAppStore } from '../storage/SqliteAppScopes.js'
import { scopeSourceId } from './AppScope.js'
import { appApi, createAppApi } from './appApi.js'

const ROOT = join(tmpdir(), 'ia-flow-runner-test-configs')
const TOKEN = 'runner-secret'
const SOURCE = scopeSourceId(42, 'repo', '1001')
const SCOPE = '/42/scopes/repo/1001'

function config() {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'blocks-api-'))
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

/** GitHub falso para personas: `admin` administra la 42 (`acme`), `member` sólo la ve y
 *  `outsider` no la ve. Lo demás, 404. */
const github = (async (input: string, init?: RequestInit) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const people: Record<string, { login: string; installations: number[]; role?: string }> = {
    admin: { login: 'someone', installations: [42], role: 'admin' },
    member: { login: 'other', installations: [42], role: 'member' },
    outsider: { login: 'nobody', installations: [9] },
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
  if (path === '/user/memberships/orgs/acme' && person.role) {
    return json({ role: person.role, state: 'active' })
  }
  return json({ message: 'Not Found' }, 404)
}) as unknown as typeof fetch

const closers: Array<() => void> = []
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close()
})

/** El runner con la App, la API servida y el repo 1001 de la 42 prendido desde `desarrollo`. */
async function start() {
  const app = openAppStore(':memory:')
  const mounted = await mountRunner(config(), {
    log: () => undefined,
    testing: { githubFetch: github, storeDriver: memoryDriver },
    app: { definitions: app.definitions, scopes: app.scopes },
  })
  const router = new ApiRouter({ token: TOKEN, log: () => undefined })
  appApi(
    router,
    createAppApi({
      scopes: mounted.app as NonNullable<typeof mounted.app>,
      ...(mounted.blocks ? { blocks: mounted.blocks } : {}),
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
  /** Como el operador, salvo que `headers` diga otra cosa (`{}` = sin token). */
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

type Call = Awaited<ReturnType<typeof start>>['call']

async function read(call: Call, path: string) {
  const res = await call('GET', `${SCOPE}/${path}`)
  expect(res.status).toBe(200)
  return BlockReadSchema.parse(await res.json())
}

async function rejection(res: Response, status = 422) {
  expect(res.status).toBe(status)
  return BlockRejectionSchema.parse(await res.json())
}

/** El agente del paso `do[0]` de `pipelineId` en la fuente montada: lo que corre el próximo evento. */
function mountedAgent(mounted: Awaited<ReturnType<typeof start>>['mounted'], pipelineId: string) {
  const source = mounted.sources.find((entry) => entry.id === SOURCE)?.source
  // El primer agente del `do`: `review` arranca devolviendo a CI la card sin el CI en verde.
  return source
    ?.list()
    .find((pipeline) => pipeline.id === pipelineId)
    ?.do.find((step) => step.kind === 'agent') as Agent
}

describe('App API: blocks', () => {
  it('lists the blocks of the scope with its rev and no problems', async () => {
    const { call } = await start()
    const res = await call('GET', `${SCOPE}/blocks`)
    expect(res.status).toBe(200)
    const summary = BlockSummarySchema.parse(await res.json())
    expect(summary.source_id).toBe(SOURCE)
    expect(summary.rev).toBeGreaterThan(0)
    expect(summary.problems).toEqual([])
    expect(summary.blocks).toContainEqual({ kind: 'source', id: 'source' })
    expect(summary.blocks).toContainEqual({ kind: 'agents', id: 'reviewer' })
    expect(summary.blocks.find((block) => block.id === 'review')).toMatchObject({
      kind: 'flows',
      name: expect.stringContaining('reviewer'),
    })
  })

  it('reads an agent, and with expand its implicit flows', async () => {
    const { call } = await start()
    const plain = await read(call, 'agents/reviewer')
    expect(plain.doc.prompt).toEqual(expect.any(String))
    expect(plain.implicit_flows).toBeUndefined()

    const expanded = await read(call, 'agents/reviewer?expand=1')
    expect(expanded.implicit_flows).toEqual([
      { exit: 'approved', event: 'agent.reviewer.approved', has_default: true, claimed_by: [] },
      {
        exit: 'back_to_build',
        event: 'agent.reviewer.back_to_build',
        has_default: true,
        claimed_by: [],
      },
    ])
    expect((await call('GET', `${SCOPE}/agents/nadie`)).status).toBe(404)
    expect((await call('GET', `${SCOPE}/conditions/x`)).status).toBe(404)
    expect((await read(call, 'source/source')).doc.vars).toMatchObject({ reviewers: ['someone'] })
  })

  it('a new reviewer prompt is what the next run uses, without restarting', async () => {
    const { call, mounted } = await start()
    const { doc, rev } = await read(call, 'agents/reviewer')
    expect(mountedAgent(mounted, 'review').definition.prompt).not.toContain('Prompt nuevo')

    const res = await call('PUT', `${SCOPE}/agents/reviewer`, {
      doc: { ...doc, prompt: 'Prompt nuevo del reviewer.' },
      if_rev: rev,
    })
    expect(res.status).toBe(200)
    expect(SaveBlockResultSchema.parse(await res.json())).toEqual({ rev: rev + 1, problems: [] })
    expect(mountedAgent(mounted, 'review').definition.prompt).toContain(
      'Prompt nuevo del reviewer.',
    )
  })

  it('renaming an exit that a flow claims is 422 with where', async () => {
    const { call } = await start()
    const flow = await read(call, 'flows/review')
    const claimed = await call('PUT', `${SCOPE}/flows/review`, {
      doc: { ...flow.doc, outcomes: { 'reviewer.approved': 'end' } },
      if_rev: flow.rev,
    })
    expect(claimed.status).toBe(200)
    expect((await read(call, 'agents/reviewer?expand=1')).implicit_flows?.[0]?.claimed_by).toEqual([
      'review',
    ])

    const agent = await read(call, 'agents/reviewer')
    const { approved, ...others } = agent.doc.exits as Record<string, unknown>
    const res = await call('PUT', `${SCOPE}/agents/reviewer`, {
      doc: { ...agent.doc, exits: { ...others, ok: approved } },
      if_rev: agent.rev,
    })
    const { problems } = await rejection(res)
    expect(problems).toEqual([
      expect.objectContaining({
        ref: { kind: 'flows', id: 'review' },
        path: 'outcomes.reviewer.approved',
        message: expect.stringContaining('no declara la salida "approved"'),
        severity: 'error',
      }),
    ])
    // Nada se guardó.
    expect((await read(call, 'agents/reviewer')).rev).toBe(agent.rev)
  })

  it('a flow listening on an exit the agent does not declare is 422', async () => {
    const { call } = await start()
    const { rev } = await read(call, 'agents/reviewer')
    const res = await call('PUT', `${SCOPE}/flows/after-review`, {
      doc: {
        on: ['agent.reviewer.aprobado'],
        do: [{ action: 'update_issue', with: { status: 'Build' } }],
      },
      if_rev: rev,
    })
    const { problems } = await rejection(res)
    expect(problems[0]).toMatchObject({ ref: { kind: 'flows', id: 'after-review' }, path: 'on[0]' })
  })

  it('an emit that picks its scope or the task of its payload is 422 with where (T226)', async () => {
    const { call } = await start()
    const { rev } = await read(call, 'agents/reviewer')
    const res = await call('PUT', `${SCOPE}/flows/forged`, {
      doc: {
        on: ['agent.reviewer.done'],
        do: [
          {
            emit: 'task.moved',
            scope: { projectId: 'otro' },
            payload: { owner: 'otra', repo: 'cuenta', note: '{{summary}}' },
          },
        ],
      },
      if_rev: rev,
    })
    const { problems } = await rejection(res)
    const emits = problems.filter((problem) => problem.path.startsWith('do['))
    expect(emits.map((problem) => problem.path)).toEqual([
      'do[0].scope',
      'do[0].payload.owner',
      'do[0].payload.repo',
    ])
    expect(emits[0]?.ref).toEqual({ kind: 'flows', id: 'forged' })
  })

  it('step 1: a document that is not valid is 422 with the path', async () => {
    const { call } = await start()
    const { doc, rev } = await read(call, 'agents/reviewer')
    const res = await call('PUT', `${SCOPE}/agents/reviewer`, {
      doc: { ...doc, prompt: 3 },
      if_rev: rev,
    })
    const { problems } = await rejection(res)
    expect(problems).toEqual([
      expect.objectContaining({ ref: { kind: 'agents', id: 'reviewer' }, path: 'prompt' }),
    ])
  })

  it('step 2: a missing agent or a when on a field the event lacks is 422 with where', async () => {
    const { call } = await start()
    const { doc, rev } = await read(call, 'flows/review')
    const missing = await call('PUT', `${SCOPE}/flows/review`, {
      doc: { ...doc, do: [{ agent: 'nadie' }] },
      if_rev: rev,
    })
    expect((await rejection(missing)).problems).toEqual([
      expect.objectContaining({
        ref: { kind: 'flows', id: 'review' },
        path: 'do[0]',
        message: expect.stringContaining('no hay un agente "nadie"'),
      }),
    ])

    const typo = await call('PUT', `${SCOPE}/flows/review`, {
      doc: { ...doc, when: [{ field: 'item.statuss', op: 'eq', value: 'Tests' }] },
      if_rev: rev,
    })
    expect((await rejection(typo)).problems).toEqual([
      expect.objectContaining({
        ref: { kind: 'flows', id: 'review' },
        path: 'when',
        message: expect.stringContaining('"item.statuss"'),
      }),
    ])

    // Borrar un agente que un flujo usa tampoco pasa.
    const removed = await call('DELETE', `${SCOPE}/agents/reviewer?if_rev=${rev}`)
    expect((await rejection(removed)).problems[0]?.ref).toEqual({ kind: 'flows', id: 'review' })
  })

  it('step 3: a stale if_rev is 409, and a doc.id that is not the path is 400', async () => {
    const { call } = await start()
    const { doc, rev } = await read(call, 'agents/reviewer')
    const stale = await call('PUT', `${SCOPE}/agents/reviewer`, { doc, if_rev: rev - 1 })
    expect(stale.status).toBe(409)
    const other = await call('PUT', `${SCOPE}/agents/reviewer`, {
      doc: { ...doc, id: 'otro' },
      if_rev: rev,
    })
    expect(other.status).toBe(400)
    expect((await call('PUT', `${SCOPE}/agents/reviewer`, { doc })).status).toBe(400)
  })

  it('deletes a block with the right rev, and not with a stale one', async () => {
    const { call } = await start()
    const { rev } = await read(call, 'source/source')
    const extra = { on: ['issue.status_changed'], do: [{ agent: 'reviewer' }] }
    const created = await call('PUT', `${SCOPE}/flows/extra`, { doc: extra, if_rev: rev })
    const { rev: after } = SaveBlockResultSchema.parse(await created.json())
    expect((await read(call, 'flows/extra')).doc).toMatchObject({ id: 'extra', ...extra })

    expect((await call('DELETE', `${SCOPE}/flows/extra?if_rev=${rev}`)).status).toBe(409)
    expect((await call('DELETE', `${SCOPE}/flows/extra`)).status).toBe(400)
    const deleted = await call('DELETE', `${SCOPE}/flows/extra?if_rev=${after}`)
    expect(SaveBlockResultSchema.parse(await deleted.json())).toEqual({
      rev: after + 1,
      problems: [],
    })
    expect((await call('GET', `${SCOPE}/flows/extra`)).status).toBe(404)
    expect((await call('DELETE', `${SCOPE}/flows/extra?if_rev=${after + 1}`)).status).toBe(404)
    expect((await call('DELETE', `${SCOPE}/source/source?if_rev=${after + 1}`)).status).toBe(400)
  })

  it('validates a draft without saving it', async () => {
    const { call, app } = await start()
    const before = app.definitions.rev(SOURCE)
    const { doc } = await read(call, 'flows/review')
    const res = await call('POST', `${SCOPE}/validate`, {
      changes: [
        { op: 'put', kind: 'flows', id: 'review', doc: { ...doc, do: [{ agent: 'nadie' }] } },
      ],
    })
    expect(res.status).toBe(200)
    const result = ValidateResultSchema.parse(await res.json())
    expect(result).toMatchObject({ ok: false, waiting_runs: 0 })
    expect(result.problems[0]).toMatchObject({
      ref: { kind: 'flows', id: 'review' },
      path: 'do[0]',
    })
    expect(app.definitions.rev(SOURCE)).toBe(before)
    expect((await read(call, 'flows/review')).doc.do).toEqual(doc.do)

    const fine = await call('POST', `${SCOPE}/validate`, {
      changes: [{ op: 'delete', kind: 'flows', id: 'review' }],
    })
    expect(ValidateResultSchema.parse(await fine.json())).toEqual({
      ok: true,
      problems: [],
      waiting_runs: 0,
    })
    expect((await call('POST', `${SCOPE}/validate`, { changes: [{ op: 'nope' }] })).status).toBe(
      400,
    )
  })

  it('exports the source as YAML with the layout of a project', async () => {
    const { call } = await start()
    const res = await call('GET', `${SCOPE}/export`)
    expect(res.status).toBe(200)
    const { files } = BlockExportSchema.parse(await res.json())
    expect(Object.keys(files)).toContain('source.yaml')
    expect(parse(files['agents/reviewer.yaml'] as string)).toMatchObject({ id: 'reviewer' })
    expect(parse(files['pipelines/review.yaml'] as string)).toMatchObject({ id: 'review' })
    expect(parse(files['source.yaml'] as string).vars).toMatchObject({ reviewers: ['someone'] })
  })

  it('named conditions and policies are blocks: saved, read, used by a flow, exported (T241)', async () => {
    const { call, mounted } = await start()
    const put = async (path: string, doc: Record<string, unknown>) => {
      const { rev } = await read(call, 'agents/reviewer')
      return call('PUT', `${SCOPE}/${path}`, { doc, if_rev: rev })
    }
    const epic = { id: 'epic', field: 'item.type', op: 'eq', value: 'functional' }
    expect((await put('conditions/epic', epic)).status).toBe(200)
    expect((await put('policies/calm', { id: 'calm', ifPaused: 'wait' })).status).toBe(200)
    expect((await read(call, 'conditions/epic')).doc).toEqual(epic)

    const index = BlockSummarySchema.parse(await (await call('GET', `${SCOPE}/blocks`)).json())
    expect(index.blocks).toEqual(
      expect.arrayContaining([
        { kind: 'conditions', id: 'epic' },
        { kind: 'policies', id: 'calm' },
      ]),
    )

    // Un flujo las nombra: la siguiente corrida ya las usa, sin reiniciar.
    const flow = await read(call, 'flows/review')
    const when = [...((flow.doc.when as unknown[]) ?? []), { not: { ref: 'epic' } }]
    const saved = await call('PUT', `${SCOPE}/flows/review`, {
      doc: { ...flow.doc, when, policy: 'calm' },
      if_rev: flow.rev,
    })
    expect(saved.status).toBe(200)
    const review = mounted.sources
      .find((entry) => entry.id === SOURCE)
      ?.source.list()
      .find((pipeline) => pipeline.id === 'review')
    // `review` no declara `ifPaused`: lo toma de su política (lo propio de un flujo le gana).
    expect(review?.ifPaused).toBe('wait')

    const { files } = BlockExportSchema.parse(await (await call('GET', `${SCOPE}/export`)).json())
    expect(parse(files['conditions/epic.yaml'] as string)).toEqual({
      conditions: { epic: { field: 'item.type', op: 'eq', value: 'functional' } },
    })
    expect(parse(files['source.yaml'] as string).policies).toEqual({ calm: { ifPaused: 'wait' } })
  })

  it('a condition or policy that does not validate, or one a flow still uses, is 422 with where (T241)', async () => {
    const { call } = await start()
    const { rev } = await read(call, 'agents/reviewer')
    const bad = await call('PUT', `${SCOPE}/conditions/bad`, {
      doc: { id: 'bad', field: 'item.type', op: 'like', value: 'x' },
      if_rev: rev,
    })
    expect((await rejection(bad)).problems[0]?.ref).toEqual({ kind: 'conditions', id: 'bad' })
    const policy = await call('PUT', `${SCOPE}/policies/loud`, {
      doc: { id: 'loud', ifRunning: 'sometimes' },
      if_rev: rev,
    })
    expect((await rejection(policy)).problems[0]?.ref).toEqual({ kind: 'policies', id: 'loud' })

    // Guardada y nombrada por un flujo, borrarla rompe ese flujo: no se borra.
    await call('PUT', `${SCOPE}/conditions/epic`, {
      doc: { id: 'epic', field: 'item.type', op: 'eq', value: 'functional' },
      if_rev: rev,
    })
    const flow = await read(call, 'flows/review')
    await call('PUT', `${SCOPE}/flows/review`, {
      doc: { ...flow.doc, when: [{ ref: 'epic' }] },
      if_rev: flow.rev,
    })
    const current = (await read(call, 'conditions/epic')).rev
    const removed = await call('DELETE', `${SCOPE}/conditions/epic?if_rev=${current}`)
    const { problems } = await rejection(removed)
    expect(problems[0]?.message).toContain('epic')
    expect((await read(call, 'conditions/epic')).rev).toBe(current)
  })

  it('saved steps are blocks: saved, read, listed, exported, and the flows run without them (T254)', async () => {
    const { call, mounted } = await start()
    const { rev } = await read(call, 'agents/reviewer')
    const ask = { id: 'ask-owner', name: 'Pedir decisión', steps: [{ emit: 'review.asked' }] }
    expect((await call('PUT', `${SCOPE}/steps/ask-owner`, { doc: ask, if_rev: rev })).status).toBe(
      200,
    )
    expect((await read(call, 'steps/ask-owner')).doc).toEqual(ask)

    const index = BlockSummarySchema.parse(await (await call('GET', `${SCOPE}/blocks`)).json())
    expect(index.blocks).toContainEqual({ kind: 'steps', id: 'ask-owner', name: 'Pedir decisión' })
    // El engine no los lee: las pipelines del ámbito siguen siendo las mismas.
    const pipelines = mounted.sources.find((entry) => entry.id === SOURCE)?.source.list()
    expect(pipelines?.some((pipeline) => pipeline.id === 'ask-owner')).toBe(false)

    const { files } = BlockExportSchema.parse(await (await call('GET', `${SCOPE}/export`)).json())
    expect(parse(files['steps/ask-owner.yaml'] as string)).toEqual(ask)

    // Ida y vuelta: el export escrito como carpeta de un proyecto vuelve a cargar los pasos.
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-export-'))
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    const reloaded = new YamlDefinitionSource({ dir }).read()
    expect(reloaded.steps?.map(({ doc }) => doc)).toEqual([ask])
    expect(reloaded.pipelines.map(({ doc }) => doc.id)).toContain('review')

    const empty = await call('PUT', `${SCOPE}/steps/empty`, {
      doc: { id: 'empty', steps: [] },
      if_rev: (await read(call, 'steps/ask-owner')).rev,
    })
    expect((await rejection(empty)).problems[0]?.ref).toEqual({ kind: 'steps', id: 'empty' })
  })

  it('a scope without flow has no blocks', async () => {
    const { call } = await start()
    expect((await call('GET', '/42/scopes/repo/2002/blocks')).status).toBe(404)
    expect((await call('GET', '/42/scopes/org/1/blocks')).status).toBe(400)
  })

  it('people: 401 without a token, 404 outside, a member reads but cannot write', async () => {
    const { call } = await start()
    const as = (token: string) => ({ 'x-github-token': token })
    expect((await call('GET', `${SCOPE}/blocks`, undefined, {})).status).toBe(401)
    expect((await call('GET', `${SCOPE}/blocks`, undefined, as('outsider'))).status).toBe(404)
    expect((await call('GET', `${SCOPE}/blocks`, undefined, as('member'))).status).toBe(200)

    const { doc, rev } = await read(call, 'agents/reviewer')
    const body = { doc: { ...doc, prompt: 'otro' }, if_rev: rev }
    expect((await call('PUT', `${SCOPE}/agents/reviewer`, body, as('member'))).status).toBe(403)
    const validate = { changes: [] }
    expect((await call('POST', `${SCOPE}/validate`, validate, as('member'))).status).toBe(403)
    expect((await call('PUT', `${SCOPE}/agents/reviewer`, body, as('admin'))).status).toBe(200)
  })
})
