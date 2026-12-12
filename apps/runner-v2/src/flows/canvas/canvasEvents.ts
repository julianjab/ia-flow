/**
 * Lo que llegó para una pipeline del lienzo: los eventos de su tipo en los que el engine la tuvo
 * en cuenta, con si corrió o por qué no. Las condiciones guardadas se expanden al cargar y el
 * engine no las conoce, así que su razón habla de filas (`actor neq "ia-flow[bot]" (vino …)`);
 * acá cada fila que salió de una condición guardada vuelve a decirse con su nombre
 * («no cumple: No es eco (actor vino "ia-flow[bot]")»). Puro.
 */
import {
  type CanvasEvent,
  type CanvasPipeline,
  canvasUseId,
  type EventLogEntry,
  type SavedCondition,
} from '@ia-flow/shared'
import { CANVAS_ID_PREFIX } from './canvasDocs.js'
import { type ExpandContext, expandUses } from './savedConditions.js'

const NO_MATCH = 'no cumple: '

type Leaf = { field: string; op: string; value?: unknown }

/** Cómo empieza la explicación de una fila en el engine (`Condition.describe`). */
function signature(row: Leaf): string {
  return `${row.field} ${row.op}${row.value === undefined ? '' : ` ${JSON.stringify(row.value)}`}`
}

/** Las hojas de unas filas, también las de adentro de un grupo `any`/`all`. */
function leaves(rows: readonly unknown[]): Leaf[] {
  return rows.flatMap((row): Leaf[] => {
    if (typeof row !== 'object' || row === null) return []
    if ('any' in row || 'all' in row) {
      const group = row as { any?: unknown[]; all?: unknown[] }
      return leaves(group.any ?? group.all ?? [])
    }
    return 'field' in row ? [{ ...(row as Leaf), field: String((row as Leaf).field) }] : []
  })
}

/** Las hojas de cada condición guardada que usa la pipeline, como las explica el engine. */
function usedRows(
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
): { name: string; row: { field: string; signature: string } }[] {
  return pipeline.uses.flatMap((use) => {
    const condition = conditions.find((candidate) => candidate.id === canvasUseId(use))
    if (!condition) return []
    let rows: unknown[]
    try {
      rows = expandUses([use], conditions, context)
    } catch {
      return []
    }
    return leaves(rows).map((leaf) => ({
      name: condition.name,
      row: { field: leaf.field, signature: signature(leaf) },
    }))
  })
}

/** Parte `text` por `; ` fuera de paréntesis y de strings JSON: un grupo (`any(a; b)`) queda
 *  entero. */
function topLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quoted = false
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '\\') i++
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '(') depth++
    else if (char === ')') depth--
    else if (depth === 0 && text.startsWith('; ', i)) {
      parts.push(text.slice(start, i))
      start = i + 2
      i++
    }
  }
  parts.push(text.slice(start))
  return parts
}

/** Una hoja dicha por la condición guardada de la que salió, o `undefined` si no salió de una. */
function namedLeaf(
  part: string,
  rows: ReturnType<typeof usedRows>,
): { name: string; came: string } | undefined {
  const used = rows.find(({ row }) => part.startsWith(`${row.signature} (vino `))
  if (!used) return undefined
  const came = part.slice(used.row.signature.length + ' (vino '.length, -1)
  return { name: used.name, came: `${used.row.field} vino ${came}` }
}

/** Una parte de la razón: una hoja, o un grupo cuyas hojas salieron todas de la misma condición
 *  guardada («No es eco (actor vino …, edad_escritura_runner vino 3)»). */
function namedPart(part: string, rows: ReturnType<typeof usedRows>): string {
  const group = /^(any|all)\((.*)\)$/s.exec(part)
  if (!group) {
    const leaf = namedLeaf(part, rows)
    return leaf ? `${leaf.name} (${leaf.came})` : part
  }
  const inner = topLevel(group[2] as string).map((child) => namedLeaf(child, rows))
  const name = inner[0]?.name
  if (!name || inner.some((leaf) => leaf?.name !== name)) return part
  const came = [...new Set(inner.map((leaf) => leaf?.came))]
  return `${name} (${came.join(', ')})`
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
  const parts = topLevel(reason.slice(NO_MATCH.length))
  return `${NO_MATCH}${parts.map((part) => namedPart(part, rows)).join('; ')}`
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
      ...(decision.notes?.length ? { notes: decision.notes } : {}),
      ...(entry.execution_id ? { execution_id: entry.execution_id } : {}),
      ...(entry.origin_id ? { origin_id: entry.origin_id } : {}),
      ...(entry.parent_id ? { parent_id: entry.parent_id } : {}),
      depth: entry.depth,
    })
    if (out.length >= limit) break
  }
  return out
}
