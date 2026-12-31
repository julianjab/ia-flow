/**
 * Las cards del runner como las ve pulse-iaflow: los hechos de `GET /api/tasks` cruzados con el caso
 * de `GET /api/inbox` (qué te necesita, qué falló) y, si ya se leyó, el detalle de cada una (sus
 * ejecuciones y su costo). Y la pregunta de SPEC-39 §3: ¿quién tiene la pelota? Puro.
 */
import type {
  EpicDetail,
  ExecutionSummary,
  Inbox,
  InboxItem,
  TaskActionDef,
  TaskDetail,
  TaskEpic,
  Tasks,
} from '@ia-flow/shared'

export type Card = {
  ref: string
  repo: string
  number: number
  title: string
  url: string
  project_id: string
  /** La columna del board (Refine, Build…). */
  status?: string
  labels: string[]
  type: string
  /** El caso de la bandeja, si está en ella. */
  group?: InboxItem['group']
  kind?: InboxItem['kind']
  why?: string
  /** Desde cuándo está así (ISO): el `since` de la bandeja o, si no, su última actualización. */
  since: string
  live?: ExecutionSummary
  last?: ExecutionSummary
  pr?: { number: number; url: string }
  epic?: TaskEpic
  blocked_by: string[]
  actions: string[]
  action_defs: TaskActionDef[]
  agent_said?: string
  /** Las respuestas que el agente declaró para su duda. */
  agent_options?: string[]
  /** Las ejecuciones (del detalle), de la más nueva a la más vieja. */
  runs?: ExecutionSummary[]
  /** El cuerpo del issue (el PRD, en Refined). */
  description?: string
  cost_usd: number
}

export type Ball = {
  who: 'runner' | 'ci' | 'you' | 'nobody' | 'queue' | 'local' | 'idle'
  /** El chip (hasta 12 caracteres, SPEC 33). */
  chip: string
  /** La segunda línea: quién y qué. */
  text: string
  /** Lo que se te pide, si es tuya. */
  ask?: 'merge' | 'prd' | 'doubt' | 'prerequisite'
}

const REF = /^([\w.-]+\/[\w.-]+)#(\d+)$/

export function splitRef(ref: string): { repo: string; number: number } {
  const m = REF.exec(ref)
  return m ? { repo: m[1] as string, number: Number(m[2]) } : { repo: ref, number: 0 }
}

/** Las cards abiertas, cruzadas con la bandeja y los detalles que haya. */
export function buildCards(
  tasks: Tasks,
  inbox: Inbox | null,
  details: ReadonlyMap<string, TaskDetail>,
): Card[] {
  const items = new Map((inbox?.items ?? []).map((i) => [i.ref, i]))
  return tasks.tasks.map((t) => {
    const item = items.get(t.ref)
    const detail = details.get(t.ref)
    const runs = detail?.executions
    const { repo, number } = splitRef(t.ref)
    return {
      ref: t.ref,
      repo,
      number,
      title: t.title,
      url: t.url,
      project_id: t.project_id,
      status: t.item.status,
      labels: t.item.labels,
      type: t.item.type,
      group: item?.group,
      kind: item?.kind,
      why: item?.why,
      since: item?.since ?? t.updated_at,
      live: t.live_run,
      last: t.last_run,
      pr: t.pr,
      epic: t.epic,
      blocked_by: t.blocked_by_refs,
      actions: t.actions.length ? t.actions : (item?.actions ?? []),
      action_defs: t.action_defs,
      agent_said: item?.agent_said ?? detail?.item.agent_said,
      agent_options: item?.agent_options ?? detail?.item.agent_options,
      runs,
      description: detail?.description,
      cost_usd: costOf(runs ?? [t.live_run, t.last_run].filter((r) => !!r)),
    } satisfies Card
  })
}

export function costOf(runs: ExecutionSummary[]): number {
  return runs.reduce((sum, r) => sum + (r.cost?.usd ?? 0), 0)
}

/** El agente de la corrida viva (el que sigue trabajando, en un grupo paralelo). */
function liveAgent(run: ExecutionSummary): string {
  const working = run.agents?.find((a) => a.state === 'running' || a.state === 'waiting')
  return working?.agent_id ?? run.agent_id ?? run.pipeline_id
}

/** Quién tiene la pelota. */
export function ballOf(c: Card): Ball {
  if (c.kind === 'local') return { who: 'local', chip: 'aquí', text: 'una sesión local la tomó' }
  if (c.live?.status === 'running') {
    const agent = liveAgent(c.live)
    return { who: 'runner', chip: 'runner', text: `runner: ${agent}` }
  }
  if (c.live?.status === 'paused' || c.kind === 'ci') {
    return { who: 'ci', chip: 'CI', text: 'CI: esperando checks' }
  }
  switch (c.kind) {
    case 'merge':
      return { who: 'you', chip: 'tú: merge', text: 'tú: merge', ask: 'merge' }
    case 'prd':
      return { who: 'you', chip: 'tú: PRD', text: 'tú: PRD', ask: 'prd' }
    case 'doubt':
      return {
        who: 'you',
        chip: 'tú: duda',
        text: `tú: duda ${c.last?.agent_id ?? ''}`.trim(),
        ask: 'doubt',
      }
    case 'prerequisite':
      return { who: 'you', chip: 'tú: pieza', text: 'tú: le falta una pieza', ask: 'prerequisite' }
    case 'crash':
    case 'stale':
    case 'review':
      return { who: 'nobody', chip: 'nadie', text: `nadie · ${nobodyWhy(c)}` }
    case 'turn':
      return { who: 'queue', chip: 'en cola', text: 'en cola' }
    case 'dep':
      return {
        who: 'queue',
        chip: 'espera',
        text: c.blocked_by[0] ? `espera a ${short(c.blocked_by[0])}` : 'espera a otra',
      }
  }
  if (c.group === 'fail') return { who: 'nobody', chip: 'nadie', text: `nadie · ${nobodyWhy(c)}` }
  return { who: 'idle', chip: '—', text: 'sin movimiento' }
}

function nobodyWhy(c: Card): string {
  if (c.kind === 'review') return 'sin review'
  if (c.last?.exit && failed(c)) return `${c.last.exit} sin reintento`
  if (c.kind === 'stale') return 'sin movimiento'
  return (c.why ?? 'trabada').slice(0, 60)
}

/** La última corrida terminó en falla. */
export function failed(c: Card): boolean {
  if (c.group === 'fail') return true
  const last = c.last
  if (!last) return false
  return last.status === 'failed' || !!last.failure || /fail|error/i.test(last.exit ?? '')
}

/** `#n` si es el único repo, si no `repo#n` corto (sin el dueño). */
export function short(ref: string): string {
  const m = /^[\w.-]+\/([\w.-]+)#(\d+)$/.exec(ref)
  return m ? `${m[1]}#${m[2]}` : ref
}

/** Cuántas veces seguidas salió con el mismo `exit` (la de ahora primero). */
export function streak(c: Card): number {
  const runs = c.runs ?? []
  const first = runs[0]?.exit
  if (!first) return c.last ? 1 : 0
  let n = 0
  for (const r of runs) {
    if (r.exit !== first) break
    n++
  }
  return n
}

/** El orden de merge de una épica: el de `blocked_by` (los que no esperan, primero). */
export function mergeOrder(epic: EpicDetail): EpicDetail['children'] {
  const left = [...epic.children]
  const out: EpicDetail['children'] = []
  const placed = new Set<string>()
  while (left.length) {
    const i = left.findIndex((c) =>
      (c.blocked_by ?? []).every((b) => placed.has(b) || !left.some((o) => o.ref === b)),
    )
    const next = left.splice(i < 0 ? 0 : i, 1)[0] as EpicDetail['children'][number]
    out.push(next)
    placed.add(next.ref)
  }
  return out
}
