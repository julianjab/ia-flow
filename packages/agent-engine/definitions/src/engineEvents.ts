import {
  agentEventType,
  DONE_EXIT,
  exhaustedEventType,
  FAILED_EXIT,
  INTERRUPTED_EXIT,
} from '@ia-flow/agent-engine'
import type { EventFieldSchema, EventSchema } from './EventCatalog.js'

/**
 * Los eventos que publica el engine por cómo terminó un agente o por una pipeline que agotó su
 * `maxRuns` (`ExitEvents` del core): su forma sale del payload que arma el core, y sus tipos, de
 * los agentes y pipelines de la fuente. Con ellos en el catálogo, un `when` sobre
 * `agent.reviewer.approved` que mira un campo que el evento no trae no carga.
 */

/** Lo que trae todo evento de una corrida. */
const RUN: readonly EventFieldSchema[] = [
  { path: 'pipeline', type: 'string' },
  { path: 'execution', type: 'string' },
]

const AGENT: readonly EventFieldSchema[] = [
  ...RUN,
  { path: 'agent', type: 'string' },
  { path: 'exit', type: 'string' },
]

/** `agent.<id>.<salida>`: lo que entregó en `submit_<salida>` va en `payload`. */
const EXIT: readonly EventFieldSchema[] = [
  ...AGENT,
  { path: 'payload', type: 'object' },
  { path: 'summary', type: 'string' },
  { path: 'claimed', type: 'boolean' },
]

/** `agent.<id>.failed`. */
const FAILED: readonly EventFieldSchema[] = [
  ...AGENT,
  { path: 'error', type: 'string' },
  { path: 'handledBy', type: 'string' },
  { path: 'origin', type: 'string' },
]

/** `agent.<id>.interrupted`: `interruption` es el `InterruptionReport`. */
const INTERRUPTED: readonly EventFieldSchema[] = [
  ...AGENT,
  { path: 'interruption', type: 'object' },
  { path: 'origin', type: 'string' },
]

/** `pipeline.<id>.exhausted`. */
const EXHAUSTED: readonly EventFieldSchema[] = [
  ...RUN,
  { path: 'counter', type: 'string' },
  { path: 'max', type: 'number' },
  { path: 'trigger.type', type: 'string' },
  // Lo que traía el evento que agotó el tope: su forma depende del tipo.
  { path: 'trigger.payload', type: 'object' },
]

export interface EngineEventSources {
  /** Cada agente de la fuente con las salidas que declara (sin ninguna, tiene `done`). */
  agents: Iterable<{ id: string; exits: readonly string[] }>
  /** Las pipelines con `maxRuns`: las únicas que pueden agotarse. */
  exhaustible: Iterable<string>
  /** Lo que heredan del evento que los originó (`Catalogs.inheritedFields`). */
  inherited?: readonly EventFieldSchema[]
}

export function engineEventSchemas({
  agents,
  exhaustible,
  inherited = [],
}: EngineEventSources): EventSchema[] {
  const withInherited = (fields: readonly EventFieldSchema[]) => [...fields, ...inherited]
  const schemas: EventSchema[] = []
  for (const { id, exits } of agents) {
    for (const exit of exits.length > 0 ? exits : [DONE_EXIT]) {
      schemas.push({ type: agentEventType(id, exit), fields: withInherited(EXIT) })
    }
    schemas.push({ type: agentEventType(id, FAILED_EXIT), fields: withInherited(FAILED) })
    schemas.push({ type: agentEventType(id, INTERRUPTED_EXIT), fields: withInherited(INTERRUPTED) })
  }
  for (const pipelineId of exhaustible) {
    schemas.push({ type: exhaustedEventType(pipelineId), fields: withInherited(EXHAUSTED) })
  }
  return schemas
}
