/**
 * Las muestras de eventos de la App (T180 B5): los últimos payloads de cada evento de task, por
 * instalación, para probar un flujo en seco (`…/dry-run` con `sample`) y sugerir valores. Se
 * guardan al pasar por el bus: un evento de task con `scope.projectId` de un ámbito de la App
 * (`app-<instalación>-<kind>-<id>`) es de esa instalación. Lo demás (crudos, eventos del engine,
 * proyectos del YAML) no se guarda.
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
        payload: (event.payload ?? {}) as Record<string, unknown>,
      })
    } catch (error) {
      log.warn(`muestra de ${event.type} no guardada — ${(error as Error).message}`)
    }
  }
}
