/**
 * Cuánto de una config entra como tarjetas, en texto: qué pipelines y agentes se editan desde la
 * web y por qué el resto queda a mano. Puro; `coverageCli.ts` lo corre sobre una carpeta.
 */
import type { CardAgent, CardPlace, CardRun, ReadCards } from './card.js'

/** Lo de "Avanzado" que no cambia cómo corre: el nombre, el orden, el proyecto. */
const IDENTITY = new Set(['name', 'position', 'scope'])

const place = (where: CardPlace) => ('column' in where ? where.column : '(cualquier columna)')

function runLine(run: CardRun): string {
  const advanced = Object.keys(run.advanced).filter((key) => !IDENTITY.has(key))
  const conditions = run.conditions.pipeline.length + run.conditions.step.length
  const notes = [
    `${conditions} condiciones`,
    run.judge.pipeline !== undefined || run.judge.step !== undefined ? 'juez' : '',
    run.grouped ? 'necesita grupos (D1)' : '',
    advanced.length > 0 ? `avanzado: ${advanced.join(', ')}` : '',
  ].filter(Boolean)
  return `    ${run.pipeline ?? '(nueva)'} #${run.order} ante ${run.triggers.join('/')} · ${notes.join(' · ')}`
}

function agentLine(agent: CardAgent): string {
  const advanced = Object.keys(agent.advanced)
  const manualExits = agent.exits.filter((exit) => exit.manual)
  const configured = agent.uses.filter((use) => use.configured).map((use) => use.action)
  const notes = [
    `dónde corre: ${agent.runsWhere}`,
    `${agent.exits.length - manualExits.length}/${agent.exits.length} salidas básicas`,
    ...manualExits.map((exit) => `${exit.name} a mano (${exit.manual})`),
    configured.length > 0 ? `acciones con config: ${configured.join(', ')}` : '',
    advanced.length > 0 ? `avanzado: ${advanced.join(', ')}` : '',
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
      `- ${card.agent} @ ${place(card.place)}`,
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
