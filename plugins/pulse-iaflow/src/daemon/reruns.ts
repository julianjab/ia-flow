/**
 * Cuándo terminó una revisión que pidió Julián («Volver a revisar», pulse-term/T1480), para preguntarle otra vez por el
 * merge aunque el PR siga en el mismo commit. Nada se deduce por el horario ni por el nombre de la pipeline: se sigue lo
 * que el runner anota de ese pedido.
 *
 * 1. El pedido entra al runner como un evento crudo, con `delivery_id` `rerun-…` y su autor (`/api/ingress`).
 * 2. De ése sale el de la card (`issue.status_changed`, en el detalle de la tarea), con el crudo en `parent_id`.
 * 3. Al terminar, ese evento dice qué ejecución abrió (`execution_id`), y ésta cómo cerró.
 *
 * Si en `LIMIT_MS` no se supo —el evento salió de la lista de la card, el runner no da los crudos, el pedido cayó en una
 * revisión que ya corría—, la pregunta vuelve igual y lo dice.
 *
 * Va por los avisos del runner: se mira en cada sincronización, sólo mientras hay un pedido pendiente. Las entradas se
 * leen una vez por evento candidato.
 */
import type { EventLogEntry, TaskDetail } from '@ia-flow/shared'

/** Un pedido suyo, y lo que se va sabiendo de él. */
export type Rerun = {
  ref: string
  /** Cuándo lo pidió. */
  at: number
  /** Los eventos que la card ya tenía y a nombre de quién quedó; sin eso no se puede buscar el suyo. */
  known?: string[]
  login?: string
  /** Su evento en la card, y de cuándo es. */
  event?: { id: string; at: string }
  /** La ejecución que abrió. */
  run?: string
  /** Cuántas veces falló leer los crudos. */
  tries?: number
}

export type RerunEnd = 'done' | 'failed' | 'skipped' | 'unknown'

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
  unknown: 'No supe cómo terminó la revisión que pediste: míralo en el PR.',
  skipped: 'La revisión que pediste no corrió: ninguna pipeline del runner la tomó.',
}

const TRIES = 5

/** Hasta cuándo se espera: el runner corta una corrida a los 120 min (`timeoutMinutes`), y un margen por la cola. */
export const LIMIT_MS = 130 * 60_000

/** Los eventos que la card tiene antes de pedirla: el suyo es uno que no esté. */
export async function eventsBefore(from: RerunReader, ref: string): Promise<string[]> {
  return (await from.read(ref)).events.map((e) => e.id)
}

/** Cómo terminó `w`; `undefined`, todavía no se sabe. Anota en `w` lo que averigua. */
export async function rerunEnd(
  w: Rerun,
  from: RerunReader,
  now: number,
): Promise<RerunEnd | undefined> {
  const detail = from.detail(w.ref)
  const end = detail && (await endOf(w, detail, from))
  return end ?? (now - w.at >= LIMIT_MS ? 'unknown' : undefined)
}

async function endOf(
  w: Rerun,
  detail: TaskDetail,
  from: RerunReader,
): Promise<RerunEnd | undefined> {
  if (!w.event) await findEvent(w, detail, from)
  if (!w.event) return undefined
  const { id, at } = w.event
  const event = detail.events.find((e) => e.id === id)
  if (event?.execution_id) w.run = event.execution_id
  // por la ejecución ya anotada: el evento puede haber salido de los 30 que da el runner
  const run = detail.executions.find((r) => r.id === w.run)
  // una que ya corría antes del pedido no es la suya
  if (run && run.started_at >= at) {
    if (run.status === 'done') return 'done'
    if (run.status === 'failed' || run.status === 'superseded') return 'failed'
  }
  if (event?.outcome === 'error') return 'failed'
  if (event?.outcome === 'skipped' || event?.outcome === 'ignored') return 'skipped'
  return undefined
}

async function findEvent(w: Rerun, detail: TaskDetail, from: RerunReader): Promise<void> {
  const { known, login } = w
  if (!known || !login || (w.tries ?? 0) >= TRIES) return
  const fresh = detail.events.filter(
    (e) => e.type === 'issue.status_changed' && e.parent_id && !known.includes(e.id),
  )
  if (!fresh.length) return
  let raw: EventLogEntry[]
  try {
    raw = await from.ingress()
  } catch {
    w.tries = (w.tries ?? 0) + 1
    return
  }
  const mine = new Set(
    raw
      .filter(
        (e) =>
          e.delivery_id?.startsWith('rerun-') &&
          String(e.summary.author ?? '').toLowerCase() === login.toLowerCase(),
      )
      .map((e) => e.id),
  )
  // van del más nuevo al más viejo: el suyo es el primero que llegó
  const own = fresh.filter((e) => mine.has(e.parent_id as string)).at(-1)
  if (own) w.event = { id: own.id, at: own.occurred_at }
  else known.push(...fresh.map((e) => e.id))
}
