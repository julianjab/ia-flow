import type { ReplayReport, Route } from './replay.js'

const route = (r: Route | undefined) =>
  r ? `${r.report ? `report ${r.report} → ` : ''}${r.targets.join(' → ') || 'fin'}` : '—'

/** El informe para leer en la terminal: el resumen y cada diferencia, una por línea. */
export function formatReport(report: ReplayReport, withoutPayload: number): string {
  const lines = [
    `eventos reproducidos: ${report.replayed} (sin payload, no reproducibles: ${withoutPayload})`,
    `decisiones comparadas: ${report.decisions} · distintas: ${report.decisionDiffs.length} · indeterminadas (whenText): ${report.indeterminate}`,
    `salidas comparadas: ${report.exits} · distintas: ${report.routeDiffs.length}`,
  ]
  for (const diff of report.decisionDiffs) {
    lines.push(
      `✗ ${diff.type} ${diff.taskRef ?? diff.eventId} · ${diff.pipeline}: ${diff.before ?? '(no existía)'} → ${diff.after ?? '(ya no escucha)'}${diff.reason ? ` — ${diff.reason}` : ''}`,
    )
  }
  for (const diff of report.routeDiffs) {
    lines.push(
      `✗ ${diff.pipeline} · ${diff.agentId}.${diff.exit} (${diff.executionId}): ${route(diff.before)} → ${route(diff.after)}`,
    )
  }
  lines.push(
    report.decisionDiffs.length + report.routeDiffs.length === 0
      ? '✓ sin diferencias'
      : `${report.decisionDiffs.length + report.routeDiffs.length} diferencia(s)`,
  )
  return lines.join('\n')
}
