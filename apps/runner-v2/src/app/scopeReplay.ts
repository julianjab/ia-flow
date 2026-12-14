/**
 * Los eventos guardados de un ámbito, otra vez y en seco (T180 B6): antes de guardar un cambio, qué
 * habría cambiado en la última semana. Cada evento con payload de `event_log` (los de task, los
 * derivados) se pide en seco (`Engine.explain`) a engines efímeros armados como el dry-run
 * (`dryRunEngine`): sin borrador, la fuente guardada contra lo que se decidió de verdad (como
 * `--replay-events`); con borrador, la guardada contra la del borrador. La comparación por evento
 * es la de `replay/replay.ts` (`diffDecisions`). Puro: los eventos llegan por el puerto
 * `ScopeEvents`.
 */
import type { DispatchDecision } from '@ia-flow/agent-engine'
import type { StoredEvent } from '@ia-flow/agent-engine-datasource-sqlite'
import type { Catalogs, SourceDocs } from '@ia-flow/agent-engine-definitions'
import type { ReplayEvent } from '@ia-flow/shared'
import { diffDecisions, storedDomainEvent } from '../replay/replay.js'
import { dryRunEngine } from './dryRun.js'

/** Los eventos guardados de una fuente (`storage/SqliteScopeEvents.ts`). */
export interface ScopeEvents {
  /** Los de `project_id` = `sourceId` desde `since` (ISO), los `limit` más nuevos, del más nuevo
   *  al más viejo; los que no guardaron su payload sólo se cuentan. */
  stored(
    sourceId: string,
    opts: { since: string; limit: number },
  ): { events: StoredEvent[]; withoutPayload: number }
}

export interface ScopeReplayInput {
  /** La fuente guardada del ámbito. */
  saved: SourceDocs
  /** La fuente con el borrador aplicado; sin él, la guardada contra lo que se decidió. */
  draft?: SourceDocs
  catalogs: Catalogs
  /** Con payload, del más nuevo al más viejo. */
  events: readonly StoredEvent[]
}

const ran = (decisions: readonly DispatchDecision[]) =>
  decisions.filter((d) => d.verdict === 'ran').map((d) => d.pipelineId)

export async function replayScope(input: ScopeReplayInput): Promise<ReplayEvent[]> {
  const sourceId = input.saved.id
  const saved = dryRunEngine(input.saved, input.catalogs)
  const draft = input.draft ? dryRunEngine(input.draft, input.catalogs) : undefined
  const out: ReplayEvent[] = []
  for (const stored of input.events) {
    const event = storedDomainEvent(stored)
    const now = await saved.explain(event)
    // Lo decidido de verdad, sólo de esta fuente: las demás (la global) no están en el engine.
    const before = draft ? now : stored.decisions.filter((d) => d.sourceId === sourceId)
    const after = draft ? await draft.explain(event) : now
    const { diffs, indeterminate } = diffDecisions(stored, before, after)
    out.push({
      event_id: stored.id,
      type: stored.type,
      ...(stored.taskRef ? { task_ref: stored.taskRef } : {}),
      occurred_at: stored.occurredAt,
      before: ran(before),
      after: ran(after),
      changed: diffs.length > 0,
      changes: diffs.map((diff) => ({
        flow_id: diff.pipeline.slice(sourceId.length + 1),
        ...(diff.before ? { before: diff.before } : {}),
        ...(diff.after ? { after: diff.after } : {}),
        ...(diff.reason ? { reason: diff.reason } : {}),
      })),
      indeterminate,
    })
  }
  return out
}
