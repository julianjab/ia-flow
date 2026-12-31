/**
 * Un tablero de ejemplo, con la forma exacta del contrato (`@ia-flow/shared`): las cards de
 * Runner.html (subscriptions#2452 con su PRD, lh-seller#4861 para mergear, ia-flow#88 con una duda,
 * lh-seller#4858 trabada con CI rojo, ai-mobile-app#917 corriendo) y una épica. Los tests lo
 * modifican con `withCard`.
 */
import type {
  EpicDetail,
  ExecutionSummary,
  Inbox,
  InboxItem,
  TaskDetail,
  Tasks,
} from '@ia-flow/shared'

import type { PrFacts } from '../src/pulse/merge.js'
import { type Prd, prdOf } from '../src/pulse/prd.js'

export const NOW = Date.parse('2026-12-01T15:00:00Z')
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()

type Fact = Tasks['tasks'][number]

function fact(ref: string, title: string, status: string, extra: Partial<Fact> = {}): Fact {
  return {
    ref,
    project_id: 'acme',
    title,
    url: `https://github.com/${ref.replace('#', '/issues/')}`,
    updated_at: ago(30),
    item: {
      status,
      type: 'technical',
      repos: [ref.split('#')[0] as string],
      labels: [],
      blocked: false,
    },
    run: {},
    live: {},
    queue: { waiting: false },
    task: { idle_hours: 0, waiting_hours: 0, unlocks: 0, blocked_by: 0 },
    blocked_by_refs: [],
    actions: [],
    action_defs: [],
    ...extra,
  }
}

export function run(
  id: string,
  agent: string,
  exit: string,
  startedMin: number,
  usd: number,
  extra: Partial<ExecutionSummary> = {},
): ExecutionSummary {
  return {
    id,
    pipeline_id: `${agent}-pipeline`,
    status: exit === 'running' ? 'running' : /fail/.test(exit) ? 'failed' : 'done',
    started_at: ago(startedMin),
    ...(exit === 'running' ? {} : { closed_at: ago(startedMin - 10), exit }),
    agent_id: agent,
    cost: { usd },
    trace_id: `trace-${id}`,
    ...extra,
  }
}

export function tasks(): Tasks {
  return {
    generated_at: new Date(NOW).toISOString(),
    projects: [],
    capacity: { running: 1, waiting: 0, paused: 0 },
    tasks: [
      fact('acme/subscriptions#2452', 'Recordatorios por WhatsApp', 'Refined', {
        actions: ['approve_prd', 'back_to_refine', 'retry'],
        last_run: run('e1', 'refiner', 'refined', 40, 0.4),
      }),
      fact('acme/lh-seller#4861', 'Filtro de visitas por asesor', 'Review', {
        actions: ['merge', 'rerun_review', 'stop'],
        pr: { number: 4861, url: 'https://github.com/acme/lh-seller/pull/4861' },
        last_run: run('e2', 'reviewer', 'approved', 30, 2.1),
      }),
      fact('julianjab/ia-flow#88', 'Reintentos con backoff', 'Build', {
        actions: ['answer_and_unblock', 'retry'],
        last_run: run('e3', 'implementer', 'doubt', 40, 0.9),
      }),
      fact('acme/lh-seller#4858', 'Badge de visita recordada', 'Build', {
        actions: ['retry', 'rerun_stage'],
        last_run: run('e4', 'implementer', 'ci_failed', 200, 1.2, {
          failure: { by: 'agent', message: 'ci_failed' },
        }),
        epic: {
          ref: 'acme/subscriptions#2440',
          title: 'Recordatorios de visita',
          done: 3,
          total: 5,
        },
      }),
      fact('acme/ai-mobile-app#917', 'Recordatorio en la app', 'Refine', {
        actions: ['stop'],
        live_run: run('e5', 'refiner', 'running', 4, 0.25),
        epic: {
          ref: 'acme/subscriptions#2440',
          title: 'Recordatorios de visita',
          done: 3,
          total: 5,
        },
      }),
    ],
  }
}

function item(
  ref: string,
  group: InboxItem['group'],
  kind: InboxItem['kind'],
  why: string,
  extra: Partial<InboxItem> = {},
): InboxItem {
  return {
    ref,
    project_id: 'acme',
    title: tasks().tasks.find((t) => t.ref === ref)?.title ?? ref,
    url: `https://github.com/${ref.replace('#', '/issues/')}`,
    status: tasks().tasks.find((t) => t.ref === ref)?.item.status,
    group,
    kind,
    labels: [],
    why,
    since: ago(15),
    actions: [],
    ...extra,
  }
}

export function inbox(): Inbox {
  return {
    generated_at: new Date(NOW).toISOString(),
    projects: [],
    items: [
      item('acme/subscriptions#2452', 'need', 'prd', 'PRD listo para aprobar (status Refined)', {
        actions: ['approve_prd', 'back_to_refine'],
      }),
      item('acme/lh-seller#4861', 'need', 'merge', 'Review + reviewed, PR #4861', {
        actions: ['merge', 'rerun_review'],
        pr: { number: 4861, url: 'https://github.com/acme/lh-seller/pull/4861' },
      }),
      item(
        'julianjab/ia-flow#88',
        'need',
        'doubt',
        'El agente tiene una duda: ¿Qué backoff uso? Afecta a los tres clientes.',
        {
          actions: ['answer_and_unblock'],
          agent_said: '¿Qué backoff uso? Afecta a los tres clientes.',
          agent_options: ['Exponencial con jitter', 'Lineal cada 30 s'],
        },
      ),
      item(
        'acme/lh-seller#4858',
        'fail',
        'crash',
        'El implementer salió con ci_failed 3 veces seguidas',
        {
          actions: ['retry'],
          since: ago(180),
          agent_said: 'El e2e de /visits se cae por timeout en el seed; en local pasa.',
        },
      ),
      item('acme/ai-mobile-app#917', 'run', 'agent', 'El refiner está trabajando', {
        since: ago(4),
      }),
    ],
  }
}

export function detail(ref: string): TaskDetail {
  const t = tasks().tasks.find((x) => x.ref === ref)
  const i = inbox().items.find((x) => x.ref === ref) ?? item(ref, 'idle', 'idle', '')
  const executions =
    ref === 'acme/lh-seller#4858'
      ? [
          run('e4', 'implementer', 'ci_failed', 200, 1.2),
          run('e4b', 'implementer', 'ci_failed', 240, 1.35),
          run('e4c', 'implementer', 'ci_failed', 280, 1.5),
          run('e4d', 'refiner', 'refined', 320, 0.4),
        ]
      : [t?.live_run, t?.last_run].filter((r): r is ExecutionSummary => !!r)
  return {
    item: i,
    executions,
    events: [],
    trace: [],
    activity: { waiting: false },
  }
}

export function epic(): EpicDetail {
  const child = (
    ref: string,
    title: string,
    state: 'open' | 'closed',
    blocked_by: string[] = [],
  ) => ({
    ref,
    title,
    url: `https://github.com/${ref}`,
    state,
    blocked_by,
  })
  return {
    epic: {
      ref: 'acme/subscriptions#2440',
      title: 'Recordatorios de visita',
      done: 3,
      total: 5,
      url: 'https://github.com/acme/subscriptions/issues/2440',
    },
    children: [
      child('acme/ai-mobile-app#917', 'Recordatorio en la app', 'open', ['acme/lh-seller#4858']),
      child('acme/subscriptions#2449', 'Cancelar al reagendar', 'closed'),
      child('acme/subscriptions#2452', 'Recordatorios por WhatsApp', 'closed'),
      child('acme/subscriptions#2455', 'Timeline: recordado', 'closed'),
      child('acme/lh-seller#4858', 'Badge de visita recordada', 'open'),
    ],
  }
}

export const PRD_REF = 'acme/subscriptions#2452'
/** El cuerpo de su issue. El runner no lo manda: sale de `gh`. */
export const PRD_BODY = '## PRD\nEnviar recordatorios de visita por WhatsApp 24 h antes.'
export const PRDS: Record<string, Prd> = { [PRD_REF]: prdOf(PRD_BODY) }

export const MERGE_REF = 'acme/lh-seller#4861'
/** El PR de la card que espera el merge, listo para preguntarse. */
export const READY: PrFacts = {
  state: 'OPEN',
  head: 'aaaaaaa1',
  checks: { passed: 14, total: 14 },
  approvals: 1,
}

/** Lo que contesta `gh api graphql` (`daemon/prfacts.ts` y `daemon/prdtext.ts`); por omisión, el de `READY` con una persona que aprobó. */
export function prData(pr: Record<string, unknown> = {}) {
  return {
    viewer: { login: 'julianjab' },
    repository: {
      issue: { body: PRD_BODY },
      pullRequest: {
        state: 'OPEN',
        headRefOid: 'aaaaaaa1',
        additions: 212,
        deletions: 40,
        changedFiles: 6,
        author: { login: 'beto' },
        reviewRequests: { nodes: [] },
        latestOpinionatedReviews: { nodes: [review('APPROVED', 'ana')] },
        commits: checksOf('SUCCESS', 14, 14),
        ...pr,
      },
    },
  }
}

export const review = (state: string, login: string, type = 'User') => ({
  state,
  author: { __typename: type, login },
  commit: { oid: 'aaaaaaa1' },
})

export const checksOf = (state: string, passed: number, total: number) => ({
  nodes: [
    {
      commit: {
        statusCheckRollup: {
          state,
          contexts: {
            totalCount: total,
            nodes: Array.from({ length: Math.min(100, total) }, (_, i) => ({
              conclusion: i < passed ? 'SUCCESS' : null,
            })),
          },
        },
      },
    },
  ],
})
