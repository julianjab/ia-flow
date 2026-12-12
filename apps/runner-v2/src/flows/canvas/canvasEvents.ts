/**
 * Lo que llegó para una pipeline del lienzo: los eventos de su tipo en los que el engine la tuvo
 * en cuenta, con si corrió o por qué no. Las condiciones guardadas se expanden al cargar y el
 * engine no las conoce, así que su razón habla de filas (`actor neq "ia-flow[bot]" (vino …)`);
 * acá cada fila que salió de una condición guardada vuelve a decirse con su nombre
 * («no cumple: No es eco (actor vino "ia-flow[bot]")»). Puro.
 */
import type { CanvasEvent, CanvasPipeline, EventLogEntry, SavedCondition } from '@ia-flow/shared'
import { CANVAS_ID_PREFIX } from './canvasDocs.js'
import { type ExpandContext, expandUses } from './savedConditions.js'

const NO_MATCH = 'no cumple: '

/** Cómo empieza la explicación de una fila en el engine (`Condition.describe`). */
function signature(row: { field: string; op: string; value?: unknown }): string {
  return `${row.field} ${row.op}${row.value === undefined ? '' : ` ${JSON.stringify(row.value)}`}`
}

/** Las filas de cada condición guardada que usa la pipeline, como las explica el engine. */
function usedRows(
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
): { name: string; row: { field: string; signature: string } }[] {
  return pipeline.uses.flatMap((id) => {
    const condition = conditions.find((candidate) => candidate.id === id)
    if (!condition) return []
    let rows: unknown[]
    try {
      rows = expandUses([id], conditions, context)
    } catch {
      return []
    }
    return rows.flatMap((row) =>
      typeof row === 'object' && row !== null && 'field' in row
        ? [
            {
              name: condition.name,
              row: {
                field: String((row as { field: unknown }).field),
                signature: signature(row as { field: string; op: string; value?: unknown }),
              },
            },
          ]
        : [],
    )
  })
}

/** La razón del engine con las filas de una condición guardada dichas por su nombre. */
export function namedReason(
  reason: string,
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
): string {
  if (!reason.startsWith(NO_MATCH)) return reason
  const rows = usedRows(pipeline, conditions, context)
  if (!rows.length) return reason
  const parts = reason.slice(NO_MATCH.length).split('; ')
  const named = parts.map((part) => {
    const used = rows.find(({ row }) => part.startsWith(`${row.signature} (vino `))
    if (!used) return part
    const came = part.slice(used.row.signature.length + ' (vino '.length, -1)
    return `${used.name} (${used.row.field} vino ${came})`
  })
  return `${NO_MATCH}${named.join('; ')}`
}

/** Los eventos (del más nuevo) en los que el engine decidió sobre esta pipeline. */
export function canvasEvents(
  entries: readonly EventLogEntry[],
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
  limit: number,
): CanvasEvent[] {
  const id = `${CANVAS_ID_PREFIX}${pipeline.id}`
  const out: CanvasEvent[] = []
  for (const entry of entries) {
    const decision = entry.decisions.find((candidate) => candidate.pipeline_id === id)
    if (!decision) continue
    out.push({
      id: entry.id,
      type: entry.type,
      occurred_at: entry.occurred_at,
      summary: entry.summary,
      verdict: decision.verdict,
      ...(decision.reason
        ? { reason: namedReason(decision.reason, pipeline, conditions, context) }
        : {}),
      ...(entry.execution_id ? { execution_id: entry.execution_id } : {}),
      ...(entry.origin_id ? { origin_id: entry.origin_id } : {}),
      ...(entry.parent_id ? { parent_id: entry.parent_id } : {}),
      depth: entry.depth,
    })
    if (out.length >= limit) break
  }
  return out
}
