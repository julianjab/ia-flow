/**
 * Las muestras de eventos de la App (T180 B5): los últimos payloads de cada evento de task, por
 * instalación, para probar un flujo en seco (`…/dry-run` con `sample`) y sugerir valores. Se
 * guardan al pasar por el bus: un evento de task con `scope.projectId` de un ámbito de la App
 * (`app-<instalación>-<kind>-<id>`) es de esa instalación. Lo demás (crudos, eventos del engine,
 * proyectos del YAML) no se guarda.
 *
 * Una muestra no expone contenido de issues (T213): se recorta al guardar y otra vez al leer
 * (`redactSample`, idempotente: las guardadas antes del recorte también salen recortadas), y a una
 * persona sólo le llegan las de los repos que ve en la instalación (`visibleTo`).
 */
import type { DomainEvent } from '@ia-flow/agent-engine'
import { TASK_EVENTS } from '@ia-flow/shared'
import { createLogger } from '@ia-flow/telemetry'

/** Cuántas se guardan por (instalación, tipo): al escribir se poda el resto. */
export const SAMPLES_PER_TYPE = 20

export interface StoredSample {
  type: string
  recordedAt: string
  payload: Record<string, unknown>
}

/** Dónde se guardan (`storage/SqliteEventSamples.ts`). */
export interface EventSamples {
  /** Guarda una y deja sólo las últimas `SAMPLES_PER_TYPE` de ese (instalación, tipo). */
  record(installationId: number, sample: StoredSample): void
  /** Las de un tipo, de la más nueva a la más vieja. */
  list(installationId: number, type: string): StoredSample[]
  /** Cuántas hay de cada tipo. */
  counts(installationId: number): Record<string, number>
}

const SCOPE_PROJECT = /^app-(\d+)-(?:repo|project)-.+$/
const TASK_TYPES = new Set(TASK_EVENTS.map((event) => event.type))

/** La instalación de un evento de task de un ámbito de la App; `undefined` si no es uno. */
export function sampleInstallationOf(event: DomainEvent<any>): number | undefined {
  if (!TASK_TYPES.has(event.type)) return undefined
  const projectId = event.scope?.projectId
  if (typeof projectId !== 'string') return undefined
  const match = SCOPE_PROJECT.exec(projectId)
  return match ? Number(match[1]) : undefined
}

/**
 * Lo que se saca de una muestra, ruta por ruta (en el payload y en su espejo `event.payload`). Es
 * el texto que escribió alguien en un issue o un PR, o lo que puede ser de un repo que quien lee
 * la muestra no ve; para probar un flujo en seco alcanza con la card (`item.*`) y los datos del
 * evento. Lo que no está acá se queda (`task.title` incluido: sirve para reconocer la muestra y es
 * del mismo repo que filtra `visibleTo`).
 */
export const REDACTED_PATHS: readonly (readonly string[])[] = [
  // El body del issue.
  ['task', 'description'],
  // La conversación del issue y de su PR (comentarios, reviews, hilos).
  ['task', 'comments'],
  // Lo mismo que `task.comments`, desde la última corrida.
  ['task', 'news'],
  // Las notas de los repos de la config: instrucciones internas, no del evento.
  ['task', 'repo_prompts'],
  // Títulos de los prerrequisitos: pueden ser issues de otros repos de la instalación.
  ['task', 'blockers'],
  // El texto del comentario (`issue_comment`) o del review (`pull_request_review`).
  ['body'],
  // Lo mismo en los hechos del review, y los textos de los hilos del PR.
  ['review', 'body'],
  ['threads', 'list'],
  // El PRD (body) y el título de un hijo (`issue.child_status_changed`): puede ser de otro repo.
  ['childPrd'],
  ['childTitle'],
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function without(payload: Record<string, unknown>, path: readonly string[]): void {
  let node: unknown = payload
  for (const key of path.slice(0, -1)) {
    if (!isRecord(node)) return
    node = node[key]
  }
  if (isRecord(node)) delete node[path.at(-1) as string]
}

/** El payload de una muestra sin lo de `REDACTED_PATHS`. Puro (copia) e idempotente. */
export function redactSample(payload: Record<string, unknown>): Record<string, unknown> {
  const copy = structuredClone(payload)
  const mirror = isRecord(copy.event) ? copy.event.payload : undefined
  for (const target of isRecord(mirror) ? [copy, mirror] : [copy]) {
    for (const path of REDACTED_PATHS) without(target, path)
  }
  return copy
}

/** El repo de una muestra (`owner/repo`, en minúsculas); `undefined` si no trae uno. */
export function sampleRepoOf(payload: Record<string, unknown>): string | undefined {
  const { owner, repo } = payload
  if (typeof owner !== 'string' || typeof repo !== 'string' || !owner || !repo) return undefined
  return `${owner}/${repo}`.toLowerCase()
}

/**
 * Si una muestra se le muestra a quien pide: `repos` son los que ve (`owner/repo` en minúsculas);
 * sin `repos` (el operador), todas. Una sin repo identificable no se le muestra a una persona.
 */
export function visibleTo(
  payload: Record<string, unknown>,
  repos: ReadonlySet<string> | undefined,
): boolean {
  if (!repos) return true
  const repo = sampleRepoOf(payload)
  return repo !== undefined && repos.has(repo)
}

const log = createLogger('ia-flow-runner-v2.app')

/** El handler del bus que guarda las muestras. Uno que falla se loguea: nunca corta el despacho. */
export function recordSamples(samples: EventSamples): (event: DomainEvent<any>) => void {
  return (event) => {
    const installationId = sampleInstallationOf(event)
    if (installationId === undefined) return
    try {
      samples.record(installationId, {
        type: event.type,
        recordedAt: event.occurredAt,
        payload: redactSample((event.payload ?? {}) as Record<string, unknown>),
      })
    } catch (error) {
      log.warn(`muestra de ${event.type} no guardada — ${(error as Error).message}`)
    }
  }
}
