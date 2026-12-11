/**
 * Las tarjetas → la config del engine (agentes + pipelines). Puro; el inverso de `readCards`. Lo
 * que quedó a mano no pasa por acá: quien escribe la config lo conserva tal cual.
 */
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { AgentCard, CardAgent } from './card.js'
import { compileAgent } from './compileAgent.js'
import { type CompileOptions, compilePipelines } from './compilePipelines.js'

export type { CompileOptions } from './compilePipelines.js'

export function compileCards(
  read: { cards: AgentCard[]; agents: CardAgent[] },
  writes: (action: string) => boolean,
  options: CompileOptions = {},
): { agents: AgentDoc[]; pipelines: PipelineDoc[] } {
  return {
    agents: read.agents.map((agent) => compileAgent(agent, writes, options.provider)),
    pipelines: compilePipelines(read.cards, options),
  }
}
