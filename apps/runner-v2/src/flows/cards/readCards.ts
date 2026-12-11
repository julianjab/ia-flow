/**
 * Una config del engine (agentes + pipelines) → las tarjetas de la web y lo que queda a mano. Puro:
 * quien llama lee los YAML y sabe qué acciones escriben.
 *
 * Un agente en una columna es una tarjeta, venga de una pipeline o de varias (llegar a Build,
 * CI rojo, comentario): cada pipeline es una de sus vías (`runs`).
 */
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { AgentCard, ReadCards } from './card.js'
import { readAgent } from './readAgent.js'
import { readPipeline } from './readPipeline.js'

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
    for (const card of read.cards) {
      const key = `${card.agent}\u0000${card.column ?? ''}`
      const known = byKey.get(key)
      if (known) known.runs.push(...card.runs)
      else byKey.set(key, card)
    }
  }
  return {
    cards: [...byKey.values()],
    agents: agents.map((doc) => readAgent(doc, writes)),
    manual,
  }
}
