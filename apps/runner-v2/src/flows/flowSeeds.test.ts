import { describe, expect, it } from 'bun:test'
import { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import {
  type AgentCard,
  type CardAgent,
  type CardCondition,
  type CardTrigger,
  TASK_EVENTS,
  TASK_FIELDS,
} from '@ia-flow/shared'
import { compileCards } from './cards/compileCards.js'
import { FLOW_ACTIONS, FLOW_AGENTS } from './flowCatalog.js'

const columnOf = (id: string) =>
  FLOW_AGENTS.find((agent) => agent.id === id)?.default_column.issue_status ?? id

/** Lo que hace la web al sembrar: la columna de otro agente, resuelta. */
function resolved(agent: CardAgent): CardAgent {
  const column = (value: string) =>
    value.startsWith('agent:') ? columnOf(value.slice('agent:'.length)) : value
  return {
    ...agent,
    exits: agent.exits.map((exit) => ({
      ...exit,
      effects: exit.effects.map((effect) => {
        if (effect.kind === 'move') return { ...effect, column: column(effect.column) }
        if (effect.kind === 'deliver_pr') return { ...effect, then: column(effect.then) }
        return effect
      }),
    })),
  }
}

const run = (order: number, triggers: CardTrigger[], conditions: CardCondition[]) => ({
  order,
  triggers,
  conditions: { pipeline: [], step: conditions },
  grouped: false,
  judge: {},
  filters: { column: 'item.status' as const },
  advanced: {},
})

const cards: AgentCard[] = FLOW_AGENTS.flatMap((seed, i) => [
  {
    agent: seed.id,
    place: { column: seed.default_column.issue_status },
    runs: [run(i, ['arrive'], seed.arrive.conditions)],
  },
  ...seed.anywhere.map((extra) => ({
    agent: seed.id,
    place: { anywhere: true as const },
    runs: [run(i, extra.triggers, extra.conditions)],
  })),
])

const fieldsOf = (triggers: CardTrigger[]) =>
  new Set([
    ...TASK_FIELDS.map((field) => field.path),
    ...TASK_EVENTS.filter((event) => triggers.includes(event.trigger)).flatMap((event) =>
      event.fields.map((field) => field.path),
    ),
  ])

const leaves = (conditions: CardCondition[]): string[] =>
  conditions.flatMap((condition) =>
    'field' in condition
      ? [condition.field]
      : 'all' in condition || 'any' in condition
        ? leaves(condition.all ?? condition.any ?? [])
        : [],
  )

describe('FLOW_AGENTS', () => {
  it('compiles every seed to agents and pipelines the engine accepts', () => {
    const writes = (action: string) => FLOW_ACTIONS.find((a) => a.id === action)?.writes ?? true
    const compiled = compileCards(
      { cards, agents: FLOW_AGENTS.map((s) => resolved(s.agent)) },
      writes,
    )
    for (const agent of compiled.agents) expect(AgentDoc.safeParse(agent).success).toBe(true)
    for (const pipeline of compiled.pipelines) {
      expect(PipelineDoc.safeParse(pipeline).success).toBe(true)
    }
    expect(compiled.pipelines.length).toBeGreaterThan(0)
  })

  it('uses only catalog actions, writing exactly the ones that write', () => {
    for (const seed of FLOW_AGENTS) {
      for (const use of seed.agent.uses) {
        expect(FLOW_ACTIONS.find((action) => action.id === use.action)?.writes).toBe(use.write)
      }
    }
  })

  it('asks only about fields the events of its triggers bring', () => {
    for (const seed of FLOW_AGENTS) {
      for (const field of leaves(seed.arrive.conditions)) {
        expect(fieldsOf(['arrive']).has(field)).toBe(true)
      }
      for (const extra of seed.anywhere) {
        for (const field of leaves(extra.conditions)) {
          expect(fieldsOf(extra.triggers).has(field)).toBe(true)
        }
      }
    }
  })

  it('moves only to the column of another catalog agent', () => {
    const ids = new Set(FLOW_AGENTS.map((seed) => `agent:${seed.id}`))
    for (const seed of FLOW_AGENTS) {
      for (const effect of seed.agent.exits.flatMap((exit) => exit.effects)) {
        if (effect.kind === 'move') expect(ids.has(effect.column)).toBe(true)
        if (effect.kind === 'deliver_pr') expect(ids.has(effect.then)).toBe(true)
      }
    }
  })
})
