/**
 * Cuándo terminó una revisión que pidió Julián («Volver a revisar», pulse-term/T1480), para preguntarle otra vez por el
 * merge aunque el PR siga en el mismo commit. Nada se deduce por el horario ni por el nombre de la pipeline: se sigue lo
 * que el runner anota de ese pedido.
 *
 * 1. El pedido entra al runner como un evento crudo, con `delivery_id` `rerun-…` y su autor (`/api/ingress`).
 * 2. De ése sale el de la card (`issue.status_changed`, en el detalle de la tarea), con el crudo en `parent_id`.
 * 3. Al terminar, ese evento dice qué ejecución abrió (`execution_id`), y ésta cómo cerró.
 *
 * Va por los avisos del runner: se mira en cada sincronización, sólo mientras hay un pedido pendiente. Las entradas se
 * leen una vez por evento candidato.
 */
import type { EventLogEntry, TaskDetail } from '@ia-flow/shared'

/** Un pedido suyo: los eventos que la card ya tenía, a nombre de quién quedó y, cuando se sabe, cuál es el suyo. */
export type Rerun = { ref: string; known: string[]; login: string; event?: string; tries?: number }

export type RerunEnd = 'done' | 'failed' | 'skipped'

export type RerunReader = {
  /** El detalle de la última lectura. */
  detail: (ref: string) => TaskDetail | undefined
  /** El detalle, leído ahora. */
  read: (ref: string) => Promise<TaskDetail>
  /** Los últimos eventos crudos de GitHub que recibió el runner. */
  ingress: () => Promise<EventLogEntry[]>
}

/** Lo que dice la pregunta que vuelve. */
export const RERUN_TEXT: Record<RerunEnd, string> = {
  done: 'La revisión que pediste terminó.',
  failed: 'La revisión que pediste falló: el PR sigue como estaba.',
  skipped: 'La revisión que pediste no corrió: ninguna pipeline del runner la tomó.',
}

const TRIES = 5

/** Los eventos que la card tiene antes de pedirla: el suyo es uno que no esté. */
export async function eventsBefore(from: RerunReader, ref: string): Promise<string[]> {
  return (await from.read(ref)).events.map((e) => e.id)
}

/**
 * Cómo terminó `w`; `undefined`, todavía no se sabe. Anota en `w` lo que averigua. Lanza si no se pudo saber cuál es su
 * evento: entonces no se adivina.
 */
export async function rerunEnd(w: Rerun, from: RerunReader): Promise<RerunEnd | undefined> {
  const detail = from.detail(w.ref)
  if (!detail) return undefined
  if (!w.event) await findEvent(w, detail, from)
  const event = w.event && detail.events.find((e) => e.id === w.event)
  if (!event) return undefined
  if (event.outcome === 'error') return 'failed'
  if (event.outcome === 'skipped' || event.outcome === 'ignored') return 'skipped'
  const run = detail.executions.find((r) => r.id === event.execution_id)
  // una de antes del pedido no es la suya
  if (!run || run.started_at < event.occurred_at) return undefined
  if (run.status === 'done') return 'done'
  return run.status === 'failed' || run.status === 'superseded' ? 'failed' : undefined
}

async function findEvent(w: Rerun, detail: TaskDetail, from: RerunReader): Promise<void> {
  const fresh = detail.events.filter(
    (e) => e.type === 'issue.status_changed' && e.parent_id && !w.known.includes(e.id),
  )
  if (!fresh.length) return
  let raw: EventLogEntry[]
  try {
    raw = await from.ingress()
  } catch (e) {
    w.tries = (w.tries ?? 0) + 1
    if (w.tries >= TRIES) throw e
    return
  }
  const mine = new Set(
    raw
      .filter(
        (e) =>
          e.delivery_id?.startsWith('rerun-') &&
          String(e.summary.author ?? '').toLowerCase() === w.login.toLowerCase(),
      )
      .map((e) => e.id),
  )
  // van del más nuevo al más viejo: el suyo es el primero que llegó
  w.event = fresh.filter((e) => mine.has(e.parent_id as string)).at(-1)?.id
  if (!w.event) w.known.push(...fresh.map((e) => e.id))
}
