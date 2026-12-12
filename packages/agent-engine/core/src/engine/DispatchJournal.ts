import type { DomainEvent } from '../events/DomainEvent.js'
import type { StepNote } from '../pipeline/actions/NoteStep.js'
import type { DispatchPlan } from './DispatchPlanner.js'
import type { DispatchOutcome } from './RunLauncher.js'

/**
 * Qué hizo una pipeline con un evento:
 * - `ran`: corrió (o se resolvió contra la ejecución de su task: esperó, se inyectó, reanudó).
 * - `mismatch`: no pasó su filtro (el de la fuente, `on`, scope, `when`, `whenText`) — `reason`.
 * - `lost_to_exclusive`: pasó, pero la tapó una `exclusive` de mayor prioridad — `reason` la nombra.
 * - `exhausted`: pasó, pero agotó su `maxRuns` y corrió su `onExhausted` — `reason` dice el tope.
 */
export interface DispatchDecision {
  pipelineId: string
  /** El `id` de su `PipelineSource` (el proyecto), o `''` si la fuente no tiene. */
  sourceId: string
  verdict: 'ran' | 'mismatch' | 'lost_to_exclusive' | 'exhausted'
  reason?: string
  /** Lo que su corrida dejó dicho (`ignore`, `log`), en orden. */
  notes?: StepNote[]
}

/** Un evento despachado y qué se decidió con él — una entrada por `Engine.dispatch`. */
export interface DispatchRecord {
  event: DomainEvent<any>
  decisions: DispatchDecision[]
  /** `error`: el despacho tiró (leer las reglas, o alguna corrida que esperaba) — ver `error`. */
  outcome: DispatchOutcome | 'error'
  error?: string
  /** La ejecución que el evento abrió, alimentó o reanudó, si se sabe. */
  executionId?: string
}

/**
 * Dónde anota el engine cada evento que despacha (`EngineOptions.dispatchJournal`), para
 * contestar después "¿qué pasó con este evento?". Se anota una vez, cuando el despacho termina —
 * con el resultado real —, también si lo descartó el tope de profundidad o si tiró. Uno que tira no
 * corta el despacho: se loguea y sigue.
 */
/** Quién dejó una nota: la pipeline y su fuente, como en su `DispatchDecision`. */
export interface NoteAuthor {
  pipelineId: string
  sourceId: string
}

export interface DispatchJournal {
  record(entry: DispatchRecord): void
  /** Una nota de una corrida que terminó DESPUÉS de anotarse el despacho de su evento: una pausa
   *  que se reanudó (por otro evento o porque venció) o una corrida desacoplada. Va a la decisión
   *  de su pipeline en la entrada del evento; si el evento no tiene entrada (`execution.expired`
   *  no pasa por `dispatch`), la crea como `resumed`. Sin esto, esas notas se pierden. */
  note?(event: DomainEvent<any>, by: NoteAuthor, note: StepNote): void
  /** Si ya se despachó un evento con esta `dedupeKey` (uno anotado `duplicate` o `error` no
   *  cuenta: un reintento de uno que falló vuelve a correr). Sin esto, no se deduplica. */
  dispatched?(dedupeKey: string): boolean
}

/** Las notas de las corridas de un evento, por id de pipeline. */
export type RunNotes = ReadonlyMap<string, { by: NoteAuthor; notes: StepNote[] }>

/**
 * Las decisiones de un plan, sólo de las pipelines que escuchan el tipo del evento — las que
 * escuchan otros tipos serían ruido (el mismo criterio que el span event `pipeline.match`). La
 * excepción: una pipeline que no lo escucha pero dejó notas al correr por él (una pausa que el
 * evento reanudó) va como `ran`, para que sus notas no se pierdan.
 */
export function dispatchDecisions(
  plan: DispatchPlan,
  event: DomainEvent<any>,
  notes?: RunNotes,
): DispatchDecision[] {
  const running = new Set(plan.toRun.map(({ pipeline }) => pipeline))
  const decisions: DispatchDecision[] = []
  for (const { pipeline, source, mismatch } of plan.candidates) {
    if (!pipeline.on.includes(event.type)) continue
    const base = { pipelineId: pipeline.id, sourceId: source.id ?? '' }
    if (running.has(pipeline)) decisions.push(ran(base, notes?.get(pipeline.id)?.notes))
    else if (mismatch) decisions.push({ ...base, verdict: 'mismatch', reason: mismatch })
    else {
      decisions.push({
        ...base,
        verdict: 'lost_to_exclusive',
        reason: `la tapa la exclusive "${plan.winningExclusive?.id}"`,
      })
    }
  }
  for (const [pipelineId, { by, notes: own }] of notes ?? []) {
    if (!decisions.some((decision) => decision.pipelineId === pipelineId))
      decisions.push(ran(by, own))
  }
  return decisions
}

/** La decisión de una que corrió: `exhausted` si lo que corrió fue su `onExhausted` (la nota que
 *  deja el engine pasa a ser el motivo), `ran` si no. */
function ran(base: NoteAuthor, notes: StepNote[] | undefined): DispatchDecision {
  const cap = notes?.find((note) => note.kind === 'exhausted')
  const rest = notes?.filter((note) => note !== cap) ?? []
  return {
    ...base,
    verdict: cap ? 'exhausted' : 'ran',
    ...(cap ? { reason: cap.text } : {}),
    ...(rest.length ? { notes: rest } : {}),
  }
}
