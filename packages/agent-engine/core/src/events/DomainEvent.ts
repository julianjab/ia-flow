import type { ConditionRow } from '../condition/Condition.js'

/** Un evento crudo del mundo — no sabe nada de negocio, sólo lleva forma. */
export interface DomainEvent<TPayload = Record<string, unknown>> {
  /** Único por evento (un UUID): lo que cita el log de eventos, una ejecución o un replay. */
  id: string
  /** El evento del que se derivó (`deriveEvent`), si alguno: la cadena de causas. */
  parentId?: string
  /** Nombre del evento, ej. "github.issue.opened", "slack.message", "travel.trip.requested". */
  type: string
  payload: TPayload
  /**
   * Filtro opcional para que un Pipeline se restrinja a un subconjunto de eventos del
   * mismo `type` (ej. { workspace: 'acme', channel: 'C123' } o { tripId: 't_1' }).
   * Libre a propósito: a diferencia de engine-v2, acá no asume issueId/projectId/repos —
   * cada dominio (GitHub, Slack, viajes) define sus propias claves de scope.
   */
  scope?: Record<string, unknown>
  occurredAt: string
  /** Profundidad de la cadena de derivación (EmitAction / Agent con emitOn). */
  depth: number
  /** La ejecución adentro de la cual nació (un `EmitAction` de esa corrida), si alguna. El engine
   *  no la hace esperar a esa misma ejecución: sería esperarse a sí misma. */
  executionId?: string
  /** Cuántas veces el engine ya lo re-despachó porque falló por infraestructura (un límite de
   *  tasa, un 5xx): ver `pipeline/transient.ts`. Ausente = el despacho original. */
  transientRetries?: number
  /**
   * Lo que tiene que seguir cumpliéndose para que lo que este evento dispara corra (filas de un
   * `when`, ya sin `ref`): la decisión de quien lo emitió (`EmitStep` con `guard`). Una pipeline
   * que esperó su turno la vuelve a pasar contra los hechos de ahora (`Revalidation`), como su
   * propio `when`. Serializable: viaja con el evento si se persiste. Un derivado no la hereda.
   */
  guard?: ConditionRow[]
}

export interface CreateEventOptions {
  /** Default: un UUID nuevo. Pasarlo es para un replay (el mismo evento otra vez) o un test. */
  id?: string
  parentId?: string
  scope?: Record<string, unknown>
  depth?: number
  occurredAt?: string
  executionId?: string
  guard?: ConditionRow[]
}

export function createEvent<TPayload = Record<string, unknown>>(
  type: string,
  payload: TPayload,
  opts: CreateEventOptions = {},
): DomainEvent<TPayload> {
  return {
    id: opts.id ?? globalThis.crypto.randomUUID(),
    ...(opts.parentId ? { parentId: opts.parentId } : {}),
    type,
    payload,
    scope: opts.scope,
    occurredAt: opts.occurredAt ?? new Date().toISOString(),
    depth: opts.depth ?? 0,
    ...(opts.executionId ? { executionId: opts.executionId } : {}),
    ...(opts.guard && opts.guard.length > 0 ? { guard: opts.guard } : {}),
  }
}

/**
 * Los campos del payload que dicen sobre qué trata un evento (la task: su repo, su issue, su card,
 * su PR) y que un derivado hereda del padre. Son los que lee una acción para saber dónde actuar
 * (`update_issue`, `post_notice`) y un `when` para filtrar (`item.labels`): sin ellos, un flujo
 * sobre `agent.<id>.<salida>` o `pipeline.<id>.exhausted` no sabría de qué task es.
 */
export const INHERITED_PAYLOAD_KEYS = ['owner', 'repo', 'number', 'item', 'task', 'pr'] as const

/**
 * Evento derivado de otro (EmitAction, Agent con emitOn: 'exit') — hereda profundidad + 1
 * y, salvo que se pase un `scope` explícito, también el `scope` del padre. Sin esto, un
 * Pipeline con `scope: { repo: 'x' }` nunca reacciona a un evento derivado de otro Pipeline
 * sobre ESE mismo repo — encadenar pipelines con scope (el caso de uso central) se rompía en
 * silencio. Del payload del padre hereda sólo `INHERITED_PAYLOAD_KEYS`, y un campo propio del
 * derivado gana siempre.
 */
export function deriveEvent<TPayload = Record<string, unknown>>(
  parent: DomainEvent,
  type: string,
  payload: TPayload,
  opts: Omit<CreateEventOptions, 'depth' | 'parentId'> & {
    /** Sin la ejecución del padre: el derivado espera su turno como uno de afuera (`detach`). */
    detached?: boolean
  } = {},
): DomainEvent<TPayload> {
  const { detached, ...rest } = opts
  return createEvent(type, withInherited(parent.payload, payload), {
    ...rest,
    scope: opts.scope ?? parent.scope,
    depth: parent.depth + 1,
    parentId: parent.id,
    ...(detached ? {} : { executionId: opts.executionId ?? parent.executionId }),
  })
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `payload` con los campos heredables de `parent` que no trae. Sólo entre objetos. */
function withInherited<TPayload>(parent: unknown, payload: TPayload): TPayload {
  if (!isRecord(parent) || !isRecord(payload)) return payload
  const inherited: Record<string, unknown> = {}
  for (const key of INHERITED_PAYLOAD_KEYS) {
    if (parent[key] !== undefined && !(key in payload)) inherited[key] = parent[key]
  }
  return Object.keys(inherited).length > 0 ? ({ ...inherited, ...payload } as TPayload) : payload
}
