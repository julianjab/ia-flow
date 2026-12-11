/**
 * Cuánto de una config entra como tarjetas, en texto: qué pipelines y agentes se editan desde la
 * web y por qué el resto queda a mano. Puro; `coverageCli.ts` lo corre sobre una carpeta.
 */
import type { CardAgent, CardRun, ReadCards } from './card.js'

function runLine(run: CardRun): string {
  const conditions = run.conditions.pipeline.length + run.conditions.step.length
  const notes = [
    `${conditions} condiciones`,
    run.judge ? 'juez' : '',
    run.grouped ? 'necesita grupos (D1)' : '',
    run.advanced.length > 0 ? `avanzado: ${run.advanced.join(', ')}` : '',
  ].filter(Boolean)
  return `    ${run.pipeline} #${run.order} ante ${run.triggers.join('/')} · ${notes.join(' · ')}`
}

function agentLine(agent: CardAgent): string {
  const manualExits = agent.exits.filter((exit) => exit.manual)
  const configured = agent.uses.filter((use) => use.configured).map((use) => use.action)
  const notes = [
    `dónde corre: ${agent.runsWhere}`,
    `${agent.exits.length - manualExits.length}/${agent.exits.length} salidas básicas`,
    ...manualExits.map((exit) => `${exit.name} a mano (${exit.manual})`),
    configured.length > 0 ? `acciones con config: ${configured.join(', ')}` : '',
    agent.advanced.length > 0 ? `avanzado: ${agent.advanced.join(', ')}` : '',
  ].filter(Boolean)
  return `- ${agent.id}: ${notes.join(' · ')}`
}

export function coverageReport(read: ReadCards, pipelineCount: number): string {
  const covered = new Set(read.cards.flatMap((card) => card.runs.map((run) => run.pipeline)))
  return [
    `Pipelines: ${covered.size}/${pipelineCount} como tarjetas, ${read.manual.length} a mano`,
    '',
    '## Tarjetas (agente @ columna)',
    ...read.cards.flatMap((card) => [
      `- ${card.agent} @ ${card.column ?? '(cualquier columna)'}`,
      ...card.runs.map(runLine),
    ]),
    '',
    '## A mano',
    ...read.manual.map((piece) => `- ${piece.id}: ${piece.reasons.join('; ')}`),
    '',
    '## Agentes',
    ...read.agents.map(agentLine),
  ].join('\n')
}
