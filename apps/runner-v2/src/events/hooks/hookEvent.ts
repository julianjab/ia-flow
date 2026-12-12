/**
 * Una entrega verificada de un webhook genérico, como evento del engine: `<fuente>.<evento>`
 * (`acme.lead_created`) con el payload tal cual más `actor`, y un `dedupeKey` para que un
 * reintento quede «duplicado». Puro.
 */
import { createEvent, type DomainEvent } from '@ia-flow/agent-engine'
import type { HookSourceInput } from '@ia-flow/shared'

/** El nombre de un evento: el sufijo del tipo. */
const EVENT_NAME = /^[a-z0-9][a-z0-9_.-]{0,63}$/i

export interface HookDelivery {
  source: HookSourceInput & { name: string }
  /** `X-Ia-Flow-Event` y `X-Ia-Flow-Delivery`, si vinieron. */
  event?: string
  delivery?: string
  /** La firma: si no hay id, la entrega se deduplica por ella (un reenvío exacto). */
  signature: string
  payload: Record<string, unknown>
}

function at(payload: Record<string, unknown>, path: string | undefined): unknown {
  if (!path) return undefined
  return path.split('.').reduce<unknown>((value, key) => {
    // Sólo claves propias: `__proto__.x` no sube por el prototipo.
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined
    return (value as Record<string, unknown>)[key]
  }, payload)
}

const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : undefined

/** El evento, o por qué no se puede armar (sin nombre de evento, o uno inválido). */
export function hookEvent(
  delivery: HookDelivery,
): DomainEvent<Record<string, unknown>> | { problem: string } {
  const { source, payload } = delivery
  const name = delivery.event ?? text(at(payload, source.event_field ?? 'event'))
  if (!name) return { problem: 'falta el nombre del evento (X-Ia-Flow-Event)' }
  if (!EVENT_NAME.test(name)) return { problem: 'nombre de evento inválido' }
  const actor = text(at(payload, source.actor_field))
  const id = delivery.delivery ?? text(at(payload, source.id_field))
  return createEvent(
    `${source.name}.${name}`,
    { ...payload, ...(actor ? { actor } : {}) },
    {
      scope: { source: 'hook', hook: source.name, ...(id ? { deliveryId: id } : {}) },
      dedupeKey: `hook:${source.name}:${id ?? delivery.signature}`,
    },
  )
}
