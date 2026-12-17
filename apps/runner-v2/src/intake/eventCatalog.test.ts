/**
 * El catálogo de eventos de `@ia-flow/shared` contra el payload real: cada evento se arma como lo
 * arma el intake (`locate` para un webhook, el módulo de cada aviso derivado) y pasa por
 * `taskPayload`. Falla si el catálogo declara un campo que no viene, si viene uno que no declara,
 * o si un valor fijo no está entre sus `values`.
 */
import { describe, expect, it } from 'bun:test'
import type { DomainEvent, PipelineExecutionContext } from '@ia-flow/agent-engine'
import { type EventFields, locate } from '@ia-flow/github-webhook'
import { type EventField, TASK_EVENTS, TASK_FIELDS } from '@ia-flow/shared'
import { type IssueRef, labelToParent, statusToParent } from './parentEvents.js'
import { notifyBlockersRefined } from './refinedBlockers.js'
import { notifyRelatedMerged } from './relatedMerged.js'
import { Announced, notifySiblingConflicts } from './siblingConflicts.js'
import { locateSlack } from './slack.js'
import { type TaskInput, taskPayload } from './task.js'
import { notifyDependents } from './unblock.js'

const ctx = {} as PipelineExecutionContext
const task: IssueRef = { owner: 'acme', repo: 'api', number: 5 }
const parent: IssueRef = { owner: 'acme', repo: 'api', number: 1 }
const repository = { name: 'api', owner: { login: 'acme' } }
const sender = { login: 'dev' }

const base: TaskInput = {
  emit: '',
  owner: 'acme',
  repo: 'api',
  number: 5,
  card: { itemId: 'PVTI_5', type: 'technical', status: 'Build' },
  issue: { title: 'T', html_url: 'https://github.com/acme/api/issues/5', labels: [] },
  projectId: 'p',
  branch: 'feat/t',
  repos: '',
}

/** Lo que el catálogo marca opcional, prendido: el PR abierto, el stack, la última corrida. */
const full: Partial<TaskInput> = {
  openPr: {
    number: 9,
    url: 'https://github.com/acme/api/pull/9',
    headSha: 'abc',
    title: 'PR',
    author: 'dev',
    headRef: 'feat/t',
    baseRef: 'main',
  },
  stack: { pending: [], base: { branch: 'feat/a', pr: 8, issue: 'acme/api#4' } },
  blockersRefined: true,
  lastRunAt: '2026-01-01T00:00:00Z',
  // Los hilos del PR abierto: un review suma sus hechos (`review.threads`, `threads`).
  threads: [],
  threadsTotal: 0,
  // `task.owner`: el primer assignee que es una persona.
  issue: { ...base.issue, assignees: [{ login: 'owner', type: 'User' }] },
}

type Published = { fields: EventFields; pr?: number }

/** El evento de una task a partir de lo que publicó el intake. */
const input = ({ fields, pr }: Published, over: Partial<TaskInput> = {}): TaskInput => ({
  ...base,
  ...over,
  emit: fields.emit,
  extra: fields.extra,
  ...(fields.status !== undefined ? { status: fields.status } : {}),
  ...(fields.comment ? { comment: fields.comment } : {}),
  ...(pr !== undefined ? { pr } : {}),
})

function webhook(type: string, raw: Record<string, unknown>): Published {
  const located = locate(type, raw)
  if ('skip' in located) throw new Error(located.skip)
  return { fields: located, ...('pr' in located && located.pr ? { pr: located.pr } : {}) }
}

/** Una respuesta en un hilo de Slack, como la ubica `locateSlack` (con el raíz que trae el evento). */
async function slackReply(): Promise<Published> {
  const located = await locateSlack(
    {
      text: 'dale',
      channel: 'C1',
      author: 'U1',
      ts: '2.1',
      threadTs: '2.0',
      isThreadReply: true,
      authorIsBot: false,
      mentionsBot: false,
      root: {
        text: 'acme/api#5',
        fromBot: true,
        fromSelf: true,
        mentionsSelf: false,
        author: 'UB',
      },
    },
    {
      threads: {
        rootOf: async () => undefined,
        permalink: async () => 'https://x.slack.com/archives/C1/p20',
        userName: async () => 'dev',
      },
    },
  )
  if ('skip' in located) throw new Error(located.skip)
  return { fields: located }
}

/** Un puerto que anota lo que se publica: cualquier aviso derivado publica por acá. */
function recorder() {
  const out: Published[] = []
  const publish = async (
    _ctx: PipelineExecutionContext,
    target: IssueRef & { pr?: number },
    fields: EventFields,
  ) => {
    out.push({ fields, ...(target.pr !== undefined ? { pr: target.pr } : {}) })
    return { scope: { issue: 'acme/api#5' } } as unknown as DomainEvent<unknown>
  }
  return { out, publish }
}

const parentPort = (publish: ReturnType<typeof recorder>['publish']) => ({
  projectId: 'p',
  parentOf: async () => parent,
  inCatalog: () => true,
  childText: async () => ({ title: 'Hijo', body: '## PRD' }),
  publish,
})

const issueRaw = (action: string, extra: Record<string, unknown> = {}) => ({
  action,
  issue: { number: 5, title: 'T', body: '', labels: [] },
  repository,
  sender,
  ...extra,
})

const itemRaw = (action: string, field?: Record<string, unknown>) => ({
  action,
  projects_v2_item: { node_id: 'PVTI_5', content_type: 'Issue' },
  ...(field ? { changes: { field_value: field } } : {}),
  sender,
})

const prRaw = (action: string, extra: Record<string, unknown> = {}) => ({
  action,
  pull_request: {
    number: 9,
    title: 'PR',
    body: '',
    state: 'open',
    user: { login: 'dev' },
    head: { ref: 'feat/t', sha: 'abc' },
    base: { ref: 'main' },
    html_url: 'https://github.com/acme/api/pull/9',
  },
  repository,
  sender,
  ...extra,
})

const ciRaw = (kind: string) => ({
  action: 'completed',
  [kind]: {
    name: 'test',
    status: 'completed',
    conclusion: 'failure',
    head_branch: 'feat/t',
    head_sha: 'abc',
    html_url: 'https://github.com/acme/api/actions/runs/1',
    pull_requests: [{ number: 9 }],
  },
  repository,
})

const statusMoved = webhook(
  'projects_v2_item',
  itemRaw('edited', { field_name: 'Status', from: { name: 'Plan' }, to: { name: 'Refined' } }),
)

/** Cómo se arma cada evento, con lo que el catálogo marca opcional prendido. */
const BUILDERS: Record<string, () => Promise<Published[]>> = {
  'issue.status_changed': async () => [statusMoved],
  'issue.created': async () => [webhook('projects_v2_item', itemRaw('created'))],
  'issue.opened': async () => [webhook('issues', issueRaw('opened'))],
  'projects_v2_item.edited': async () => [
    webhook('projects_v2_item', itemRaw('edited', { field_name: 'Priority' })),
  ],
  issue_comment: async () => [
    await slackReply(),
    webhook('issue_comment', issueRaw('created', { comment: { id: 3, body: 'hola' } })),
    webhook(
      'issue_comment',
      issueRaw('created', {
        comment: { id: 3, body: 'hola' },
        issue: { number: 9, title: 'PR', body: '', labels: [], pull_request: { url: 'x' } },
      }),
    ),
  ],
  check_suite: async () => [webhook('check_suite', ciRaw('check_suite'))],
  workflow_run: async () => [webhook('workflow_run', ciRaw('workflow_run'))],
  pull_request: async () => [webhook('pull_request', prRaw('labeled', { label: { name: 'e2e' } }))],
  pull_request_review: async () => [
    webhook(
      'pull_request_review',
      prRaw('submitted', {
        review: {
          id: 501,
          html_url: 'https://github.com/acme/api/pull/9#pullrequestreview-501',
          state: 'APPROVED',
          user: { ...sender, type: 'User' },
          body: 'ok',
        },
      }),
    ),
  ],
  'issue.labeled': async () => [webhook('issues', issueRaw('labeled', { label: { name: 'x' } }))],
  'issue.unlabeled': async () => [
    webhook('issues', issueRaw('unlabeled', { label: { name: 'x' } })),
  ],
  // `answerUnblocks`: el comentario de quien puede escribir, sobre una task trabada.
  'issue.answered': async () => {
    const [comment] = await (BUILDERS.issue_comment as () => Promise<Published[]>)()
    const fields = (comment as Published).fields
    return [{ fields: { ...fields, emit: 'issue.answered', extra: { label: 'blocked' } } }]
  },
  'issue.unblocked': async () => unblock(false),
  'issue.base_merged': async () => unblock(true),
  'issue.blockers_refined': async () => {
    const { out, publish } = recorder()
    const port = { dependents: async () => [task], publish }
    await notifyBlockersRefined(port, ctx, statusMoved.fields as never, async () => parent, [
      'Refined',
    ])
    return out
  },
  'issue.related_merged': async () => {
    const { out, publish } = recorder()
    await notifyRelatedMerged(
      {
        cards: async () => [{ ref: 'acme/api#5', status: 'Refined' }] as never,
        pullFiles: async () => ['src/a.ts'],
        closingIssues: async () => [],
        issueBody: async () =>
          '<!-- ia-flow:prd.zona_de_impacto -->\n- `src/a.ts`\n<!-- /ia-flow:prd.zona_de_impacto -->',
        publish,
      },
      ctx,
      { owner: 'acme', repo: 'api', pr: 7 },
      ['Refined'],
    )
    return out
  },
  'issue.pr_conflict': async () => {
    const { out, publish } = recorder()
    await notifySiblingConflicts(
      {
        closingIssues: async () => [{ owner: 'acme', repo: 'api', number: 2 }],
        parentOf: async () => parent,
        openChildren: async () => [task],
        openPullOf: async () => 9,
        mergeability: async () => ({ mergeable: false, state: 'dirty', base: 'main' }),
        publish,
        announced: new Announced(),
      },
      ctx,
      { owner: 'acme', repo: 'api', pr: 7, base: 'main' },
    )
    return out
  },
  'issue.child_status_changed': async () => {
    const { out, publish } = recorder()
    await statusToParent(parentPort(publish), ctx, statusMoved.fields as never, async () => task, [
      'Refined',
    ])
    return out
  },
  'issue.child_labeled': async () => {
    const { out, publish } = recorder()
    const labeled = webhook('issues', issueRaw('labeled', { label: { name: 'blocked' } }))
    await labelToParent(parentPort(publish), ctx, labeled.fields as never, async () => task, [
      'blocked',
    ])
    return out
  },
}

/** `issue.unblocked`, o `issue.base_merged` si el dependiente estaba apilado. */
async function unblock(stacked: boolean): Promise<Published[]> {
  const { out, publish } = recorder()
  await notifyDependents(
    {
      closingIssues: async () => [parent],
      dependents: async () => [task],
      stackedOn: async () => (stacked ? 9 : undefined),
      publish,
    },
    ctx,
    { owner: 'acme', repo: 'api', pr: 7, head: 'feat/a', headSha: 'abc', base: 'main' },
  )
  return out
}

/** Las hojas del payload (`pr.head.sha`), sin el espejo `event.payload` y sin lo indefinido. */
function leaves(value: unknown, prefix = ''): Map<string, unknown> {
  const out = new Map<string, unknown>()
  if (value === undefined) return out
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    out.set(prefix, value)
    return out
  }
  for (const [key, child] of Object.entries(value)) {
    if (!prefix && key === 'event') continue
    for (const [path, leaf] of leaves(child, prefix ? `${prefix}.${key}` : key)) out.set(path, leaf)
  }
  return out
}

/** Si el catálogo cubre `path`: lo declara, o declara un objeto que lo contiene (`task.pr`). */
const covers = (fields: readonly EventField[], path: string) =>
  fields.some(
    (field) =>
      field.path === path || (field.type === 'object' && path.startsWith(`${field.path}.`)),
  )

const present = (payload: Map<string, unknown>, field: EventField) =>
  field.type === 'object'
    ? [...payload.keys()].some((path) => path.startsWith(`${field.path}.`))
    : payload.has(field.path)

describe('TASK_EVENTS contra el payload real', () => {
  it('cada evento del catálogo tiene cómo armarse, y nada más', () => {
    expect(Object.keys(BUILDERS).sort()).toEqual(TASK_EVENTS.map((event) => event.type).sort())
  })

  for (const event of TASK_EVENTS) {
    it(`${event.type}: lo que trae es lo que dice el catálogo`, async () => {
      const declared = [...TASK_FIELDS, ...event.fields]
      const published = await BUILDERS[event.type]()
      expect(published.length).toBeGreaterThan(0)
      const payloads = published.flatMap((one) => [
        leaves(taskPayload(input(one)).payload),
        leaves(taskPayload(input(one, full)).payload),
      ])
      for (const one of published) expect(one.fields.emit).toBe(event.type)

      for (const payload of payloads) {
        const undeclared = [...payload.keys()].filter((path) => !covers(declared, path))
        expect(undeclared).toEqual([])
        const missing = declared.filter((field) => !field.optional && !present(payload, field))
        expect(missing.map((field) => field.path)).toEqual([])
        for (const field of declared.filter((f) => f.values && payload.has(f.path))) {
          expect(field.values).toContain(payload.get(field.path) as string)
        }
      }
      // Lo opcional propio del evento viene en alguno de los casos armados — salvo lo que sólo pone
      // una pipeline al volver a publicarlo (`fromPipeline`), que el intake nunca arma.
      const absent = event.fields.filter(
        (field) =>
          field.optional &&
          !field.fromPipeline &&
          !payloads.some((payload) => present(payload, field)),
      )
      expect(absent.map((field) => field.path)).toEqual([])
    })
  }

  it('lo opcional de toda task viene en algún evento', async () => {
    const payloads = await Promise.all(
      TASK_EVENTS.map(async (event) => {
        const [first] = await BUILDERS[event.type]()
        return leaves(taskPayload(input(first, full)).payload)
      }),
    )
    const absent = TASK_FIELDS.filter(
      (field) => field.optional && !payloads.some((payload) => present(payload, field)),
    )
    expect(absent.map((field) => field.path)).toEqual([])
  })
})
