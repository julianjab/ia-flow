/**
 * La regla de la bandeja, pura: con la card del board y lo que el runner sabe de su task (la
 * ejecución viva, la última cerrada, si espera turno), en qué grupo y caso cae, por qué, y qué se
 * puede hacer. Lo que no cae en ninguno (Backlog, Done, una card que nadie tocó) no se muestra.
 *
 * El orden importa: lo que corre gana sobre lo que dice el board (una card en Review cuyo reviewer
 * todavía trabaja está "corriendo", no "para mergear").
 */
import type { BoardCard } from '@ia-flow/github-tools'
import type { ExecutionSummary, InboxGroup, InboxKind, TaskAction } from '@ia-flow/shared'
import type { InboxSettings } from './InboxSection.js'
import { usdText } from './pricing.js'

export type { BoardCard }

/** Lo que el runner sabe de la task de una card. */
export interface TaskActivity {
  /** La ejecución corriendo o pausada. */
  live?: ExecutionSummary
  /** La última que cerró. */
  lastClosed?: ExecutionSummary
  /** Hay una corrida esperando turno. */
  waiting: boolean
  /** El último evento que llegó para la task (ISO). */
  lastEventAt?: string
  /** Si su columna espera a sus blockers (`blockersWait`: lo que diría el engine). `false`: una
   *  card con blockers no está en cola por ellos. Ausente: se asume que sí. */
  blockersWait?: boolean
}

/** Las salidas en las que el agente deja una pregunta para una persona: la del custodio de una
 *  épica (`escalate`) es una decisión que le falta, no un fallo (subscriptions#2028). */
const QUESTION_EXITS = new Set(['doubt', 'escalate'])

export interface Classification {
  group: InboxGroup
  kind: InboxKind
  why: string
  since: string
  actions: TaskAction[]
}

export interface ClassifyOptions {
  settings: Pick<InboxSettings, 'labels' | 'statuses' | 'staleHours'>
  now: Date
}

const HOUR_MS = 3_600_000

function latest(...dates: Array<string | undefined>): string {
  return (
    dates
      .filter((date): date is string => date !== undefined)
      .sort()
      .at(-1) ?? ''
  )
}

function tokens(execution: ExecutionSummary): string {
  const usage = execution.usage
  if (!usage) return ''
  const total = usage.input_tokens + usage.output_tokens + usage.cache_read_tokens
  if (total <= 0) return ''
  const usd = execution.cost?.usd
  return ` · ${Math.round(total / 1000)}k tokens${usd !== undefined && usd > 0 ? ` (${usdText(usd)} estimado)` : ''}`
}

function who(execution: ExecutionSummary): string {
  return execution.agent_id
    ? `${execution.pipeline_id} → ${execution.agent_id}`
    : execution.pipeline_id
}

function excerpt(text: string, max = 160): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** Tomada por una sesión local (`labels.local`): no es del runner mientras tenga el label. Gana
 *  sobre todo —lo que el runner tenía vivo lo soltó al llegar el label— y no ofrece acciones:
 *  relanzarla o comentarle desde acá competiría con la sesión que la trabaja. */
function claimedLocally(
  card: BoardCard,
  { labels }: ClassifyOptions['settings'],
): Classification | undefined {
  if (!labels.local || !card.labels.includes(labels.local)) return undefined
  return {
    group: 'run',
    kind: 'local',
    why: `Tomada por una sesión local (${labels.local})`,
    since: card.updatedAt,
    actions: [],
  }
}

/** Lo que corre o espera: gana sobre lo que dice el board. */
function fromActivity(activity: TaskActivity): Classification | undefined {
  const { live } = activity
  if (live?.status === 'running') {
    return {
      group: 'run',
      kind: 'agent',
      why: `${who(live)} corriendo${tokens(live)}`,
      since: live.started_at,
      actions: ['stop'],
    }
  }
  if (live?.status === 'paused') {
    const pauseId = live.pause?.pause_id ?? 'pausa'
    const until = live.pause?.expires_at ? ` · vence ${live.pause.expires_at}` : ''
    const ci = /ci/i.test(pauseId)
    return {
      group: 'run',
      kind: ci ? 'ci' : 'agent',
      why: ci ? `Esperando el CI (${pauseId})${until}` : `Pausada en ${pauseId}${until}`,
      since: live.started_at,
      // Parar una pausada la cancela: no vence ni despierta, y no aplica ninguna salida.
      actions: ['stop'],
    }
  }
  if (activity.waiting) {
    return { group: 'queue', kind: 'turn', why: 'Espera su turno', since: '', actions: [] }
  }
  return undefined
}

/** Lo que el pipeline dejó en manos de una persona: Review (mergear, o destrabar un review que
 *  no aprobó) o aprobar el PRD. Una card en Review siempre te necesita, pase lo que pase con ella
 *  — salvo mientras algo corre, que gana antes (`fromActivity`). */
function awaitingHuman(card: BoardCard, { labels, statuses }: ClassifyOptions['settings']) {
  if (card.status === statuses.review) {
    const pr = card.pr ? ` · PR #${card.pr.number}` : ' · sin PR abierto'
    if (card.labels.includes(labels.reviewed)) {
      const rerun = card.pr && card.itemId ? (['rerun_review'] as const) : []
      // `reviewed` no dice nada del CI: el gate lo pone sin mirarlo, y un push posterior lo
      // reinicia. Mergear espera a que el head esté en verde.
      if (card.pr && card.ci === 'pending') {
        return {
          group: 'run',
          kind: 'ci',
          why: `Esperando el CI${pr}`,
          since: card.updatedAt,
          actions: [...rerun],
        } satisfies Classification
      }
      if (card.pr && card.ci === 'failure') {
        return {
          group: 'need',
          kind: 'review',
          why: `CI en rojo${pr}: no se puede mergear`,
          since: card.updatedAt,
          actions: [...rerun],
        } satisfies Classification
      }
      return {
        group: 'need',
        kind: 'merge',
        why: `Review + ${labels.reviewed}${pr}`,
        since: card.updatedAt,
        // Re-review también acá: un review aprobado puede haber quedado viejo (otro push, un
        // cambio de alcance).
        actions: card.pr ? ['merge', ...(card.itemId ? (['rerun_review'] as const) : [])] : [],
      } satisfies Classification
    }
    // Sin PR no hay nada que revisar: el pipeline de review no correría.
    return {
      group: 'need',
      kind: 'review',
      why: `Review sin ${labels.reviewed}${pr}`,
      since: card.updatedAt,
      actions: card.pr && card.itemId ? ['rerun_review'] : [],
    } satisfies Classification
  }
  if (card.status === statuses.refined) {
    return {
      group: 'need',
      kind: 'prd',
      why: `PRD listo para aprobar (status ${statuses.refined})`,
      since: card.updatedAt,
      actions: ['approve_prd', 'back_to_refine'],
    } satisfies Classification
  }
  return undefined
}

/** Lo que se trabó por una duda del agente o lo que espera otro issue, en ese orden; después, lo
 *  que se trabó por un error. */
function stuck(
  card: BoardCard,
  activity: TaskActivity,
  { settings }: ClassifyOptions,
): Classification | undefined {
  const { lastClosed } = activity
  const failure = lastClosed?.failure
  const since = lastClosed?.closed_at ?? card.updatedAt
  const blockedLabel = card.labels.includes(settings.labels.blocked)
  // Una pregunta del agente le gana a esperar otro issue: sin respuesta, la task no avanza aunque su
  // prerrequisito cierre, y en la cola no se puede contestar (platform-infrastructure#2004).
  const waitsFor =
    card.blockedBy.length > 0 ? ` · además espera a ${card.blockedBy.join(', ')}` : ''
  // La salida del agente manda sobre el texto de un fallo: `prerequisite` y `doubt` son rutas
  // propias del agente (no un error), y `fail_turn` —que cierra como fallo del agente— sigue
  // siendo una duda para los agentes que todavía no declaran esas salidas.
  if (blockedLabel && lastClosed?.exit === 'prerequisite') {
    return {
      group: 'need',
      kind: 'prerequisite',
      why: `Le falta una pieza: ${excerpt(lastClosed.summary ?? failure?.message ?? '')}${waitsFor}`,
      since,
      actions: ['answer_and_unblock'],
    }
  }
  if (blockedLabel && askedSomething(lastClosed)) {
    return {
      group: 'need',
      kind: 'doubt',
      why: `El agente tiene una duda: ${excerpt(failure?.message ?? lastClosed?.summary ?? '')}${waitsFor}`,
      since,
      actions: ['answer_and_unblock'],
    }
  }
  if (card.blockedBy.length > 0 && activity.blockersWait !== false) {
    return {
      group: 'queue',
      kind: 'dep',
      why: `Bloqueada por ${card.blockedBy.join(', ')}`,
      since: card.updatedAt,
      actions: [],
    }
  }
  if (!blockedLabel && lastClosed?.status !== 'failed' && failure?.by !== 'runtime')
    return undefined
  const reason = failure?.message ?? lastClosed?.close_reason
  return {
    group: 'fail',
    kind: 'crash',
    why: reason
      ? `Falló: ${excerpt(reason)}`
      : `Bloqueada (${settings.labels.blocked}) sin una corrida que diga por qué`,
    since,
    actions: ['retry'],
  }
}

/** Si la corrida cerró dejándole una pregunta a una persona: por una salida de pregunta, o
 *  declarando que falló (`fail_turn`) — una duda para los agentes que no declaran esas salidas. */
function askedSomething(lastClosed: ExecutionSummary | undefined): boolean {
  if (lastClosed?.failure?.by === 'agent') return true
  return lastClosed?.exit !== undefined && QUESTION_EXITS.has(lastClosed.exit)
}

/** Refine o Build sin nada que la mueva hace más de `staleHours`. */
function stale(
  card: BoardCard,
  activity: TaskActivity,
  { settings, now }: ClassifyOptions,
): Classification | undefined {
  const { statuses } = settings
  if (card.status !== statuses.refine && card.status !== statuses.build) return undefined
  const last = latest(card.updatedAt, activity.lastEventAt, activity.lastClosed?.closed_at)
  const idleHours = (now.getTime() - Date.parse(last)) / HOUR_MS
  if (idleHours < settings.staleHours) return undefined
  return {
    group: 'need',
    kind: 'stale',
    why: `${card.status} sin movimiento hace ${Math.floor(idleHours)} h`,
    since: last,
    actions: ['relaunch'],
  }
}

/**
 * Lo que se ofrece sobre CUALQUIER tarea del board, caiga o no en la bandeja: comentar (lo lee el
 * pipeline de comentarios, también con un agente trabajando), cerrar un PR suyo si tiene (un
 * duplicado) y, si nada corre ni espera, volver a correr la etapa en la que está. Va después de las
 * del caso: la principal es la del caso.
 */
export function anytimeActions(
  card: BoardCard,
  activity: TaskActivity,
  { labels, statuses }: ClassifyOptions['settings'],
): TaskAction[] {
  // Tomada en local: ninguna, ni comentar (el intake lo retiene y no lo re-entrega al soltarla).
  if (labels.local && card.labels.includes(labels.local)) return []
  const idle = !activity.waiting && !activity.live
  // Una card con `blocked` no corre nada: el intake descarta sus eventos (para eso, `retry`).
  const rerunnable =
    idle &&
    !card.labels.includes(labels.blocked) &&
    (card.status === statuses.refine || card.status === statuses.build)
  return [
    ...(rerunnable ? (['rerun_stage'] as const) : []),
    'comment',
    ...(card.pr ? (['close_pr'] as const) : []),
  ]
}

export function classify(
  card: BoardCard,
  activity: TaskActivity,
  options: ClassifyOptions,
): Classification | undefined {
  const found = classifyCase(card, activity, options)
  if (!found) return undefined
  const extra = anytimeActions(card, activity, options.settings).filter(
    (action) => !found.actions.includes(action),
  )
  return { ...found, actions: [...found.actions, ...extra] }
}

function classifyCase(
  card: BoardCard,
  activity: TaskActivity,
  options: ClassifyOptions,
): Classification | undefined {
  const local = claimedLocally(card, options.settings)
  if (local) return local
  const running = fromActivity(activity)
  if (running) return { ...running, since: running.since || card.updatedAt }
  return (
    awaitingHuman(card, options.settings) ??
    stuck(card, activity, options) ??
    stale(card, activity, options)
  )
}

const GROUP_ORDER: Record<InboxGroup, number> = { need: 0, fail: 1, run: 2, queue: 3, idle: 4 }

/** El orden de lo que no es una decisión (corre, espera turno): por grupo y, dentro de cada uno, lo
 *  más viejo arriba. Las decisiones las ordena `prioritize` por palanca. */
export function inboxOrder(
  a: { group: InboxGroup; since: string },
  b: { group: InboxGroup; since: string },
): number {
  return GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || a.since.localeCompare(b.since)
}
