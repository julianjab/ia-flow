/**
 * Una config del engine (agentes + pipelines) → las tarjetas de la web y lo que queda a mano. Puro:
 * quien llama lee los YAML y sabe qué acciones escriben.
 *
 * Un agente en un lugar es una tarjeta, venga de una pipeline o de varias (llegar a Build, CI
 * rojo, comentario): cada pipeline es una de sus vías (`runs`). Lo que entra se vuelve a escribir
 * y se compara (`equivalent.ts`): si la vuelta no significa lo mismo, queda a mano.
 */
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import { type AgentCard, type CardAgent, placeKey, type ReadCards } from './card.js'
import { compileAgent } from './compileAgent.js'
import { compilePipelines } from './compilePipelines.js'
import { agentForm, pipelineForm } from './equivalent.js'
import { readAgent } from './readAgent.js'
import { readPipeline } from './readPipeline.js'

const ROUND_TRIP = 'al volver a escribirla no significaría lo mismo'

function roundTrips(doc: PipelineDoc, cards: AgentCard[]): boolean {
  try {
    const [back] = compilePipelines(cards)
    return back !== undefined && pipelineForm(back) === pipelineForm(doc)
  } catch {
    // El generador no la sabe escribir (sus pasos no coinciden en lo que es de la pipeline).
    return false
  }
}

export function readCards(
  agents: AgentDoc[],
  pipelines: PipelineDoc[],
  writes: (action: string) => boolean,
): ReadCards {
  const byKey = new Map<string, AgentCard>()
  const manual: ReadCards['manual'] = []
  for (const doc of pipelines) {
    const read = readPipeline(doc)
    if ('manual' in read) {
      manual.push(read.manual)
      continue
    }
    if (!roundTrips(doc, read.cards)) {
      manual.push({ kind: 'pipeline', id: doc.id, reasons: [ROUND_TRIP] })
      continue
    }
    for (const card of read.cards) {
      const key = `${card.agent}\u0000${placeKey(card.place)}`
      const known = byKey.get(key)
      if (known) known.runs.push(...card.runs)
      else byKey.set(key, card)
    }
  }
  const cardAgents: CardAgent[] = []
  for (const doc of agents) {
    const agent = readAgent(doc, writes)
    if (agentForm(compileAgent(agent, writes)) === agentForm(doc)) cardAgents.push(agent)
    else manual.push({ kind: 'agent', id: doc.id, reasons: [ROUND_TRIP] })
  }
  return { cards: [...byKey.values()], agents: cardAgents, manual }
}
