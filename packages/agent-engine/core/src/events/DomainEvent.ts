/** Un evento crudo del mundo — no sabe nada de negocio, sólo lleva forma. */
export interface DomainEvent<TPayload = Record<string, unknown>> {
  /** Único por evento (un UUID): lo que cita el log de eventos, una ejecución o un replay. */
  id: string
  /** El evento del que se derivó (`deriveEvent`), si alguno: la cadena de causas. */
  parentId?: string
  /** El evento crudo que abrió la cadena (el webhook, el mensaje): lo hereda todo derivado. Sin
   *  esto, el evento es su propio origen (`originOf`). Por él se suma el costo de una cadena. */
  originId?: string
  /** Los tipos de los eventos de la cadena, del origen al padre: un tipo que se repite en ella
   *  es un ciclo y se corta (`Limits.ts`). Vacío o ausente en un crudo. */
  lineage?: string[]
  /** Lo que lo identifica en su fuente (en GitHub, el `X-GitHub-Delivery`): si un evento con la
   *  misma clave ya se despachó, éste es un reintento y no se despacha (`Engine.dispatch`). No se
   *  hereda: un derivado es otro evento. */
  dedupeKey?: string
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
}

export interface CreateEventOptions {
  /** Default: un UUID nuevo. Pasarlo es para un replay (el mismo evento otra vez) o un test. */
  id?: string
  parentId?: string
  originId?: string
  lineage?: string[]
  dedupeKey?: string
  scope?: Record<string, unknown>
  depth?: number
  occurredAt?: string
  executionId?: string
}

export function createEvent<TPayload = Record<string, unknown>>(
  type: string,
  payload: TPayload,
  opts: CreateEventOptions = {},
): DomainEvent<TPayload> {
  return {
    id: opts.id ?? globalThis.crypto.randomUUID(),
    ...(opts.parentId ? { parentId: opts.parentId } : {}),
    ...(opts.originId ? { originId: opts.originId } : {}),
    ...(opts.lineage?.length ? { lineage: opts.lineage } : {}),
    ...(opts.dedupeKey ? { dedupeKey: opts.dedupeKey } : {}),
    type,
    payload,
    scope: opts.scope,
    occurredAt: opts.occurredAt ?? new Date().toISOString(),
    depth: opts.depth ?? 0,
    ...(opts.executionId ? { executionId: opts.executionId } : {}),
  }
}

/** El evento crudo que abrió la cadena de `event`: el suyo propio si es crudo. */
export function originOf(event: Pick<DomainEvent, 'id' | 'originId'>): string {
  return event.originId ?? event.id
}

/**
 * Evento derivado de otro (EmitAction, Agent con emitOn: 'exit') — hereda profundidad + 1, el
 * origen de la cadena y sus tipos (con el del padre al final),
 * y, salvo que se pase un `scope` explícito, también el `scope` del padre. Sin esto, un
 * Pipeline con `scope: { repo: 'x' }` nunca reacciona a un evento derivado de otro Pipeline
 * sobre ESE mismo repo — encadenar pipelines con scope (el caso de uso central) se rompía en
 * silencio.
 */
export function deriveEvent<TPayload = Record<string, unknown>>(
  parent: DomainEvent,
  type: string,
  payload: TPayload,
  opts: Omit<CreateEventOptions, 'depth' | 'parentId' | 'originId' | 'lineage' | 'dedupeKey'> = {},
): DomainEvent<TPayload> {
  return createEvent(type, payload, {
    ...opts,
    scope: opts.scope ?? parent.scope,
    depth: parent.depth + 1,
    parentId: parent.id,
    originId: originOf(parent),
    lineage: [...(parent.lineage ?? []), parent.type],
    executionId: opts.executionId ?? parent.executionId,
  })
}
