import { describe, expect, it } from 'bun:test'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import { ANY_ACTION_CATALOGS, loadError } from '../loadDefinitions.js'
import type { CardAgent } from './card.js'
import { type CompileOptions, compileCards } from './compileCards.js'
import { readCards } from './readCards.js'

// Lo que escribe compileCards tiene que cargar en el engine: el schema no ve que una salida no
// tenga destino, que un agente no diga dónde corre ni que esté dos veces en una pipeline.

const writes = () => false

function load(agents: AgentDoc[], pipelines: PipelineDoc[]) {
  const error = loadError(
    {
      agents: agents.map((doc) => ({ path: `agents/${doc.id}.yaml`, doc })),
      pipelines: pipelines.map((doc) => ({ path: `pipelines/${doc.id}.yaml`, doc })),
    },
    ANY_ACTION_CATALOGS,
  )
  if (error) throw new Error(error)
}

const dev: AgentDoc = {
  id: 'dev',
  provider: 'anthropic-api',
  prompt: 'Construí.',
  routes: {
    done: { when: 'Listo.', to: { action: 'update_issue', with: { status: 'Review' } } },
    skip: { when: 'No hay nada que hacer.', to: 'end' },
  },
}

/** Un agente en dos columnas, en una sola pipeline. */
const build: PipelineDoc = {
  id: 'build',
  on: ['issue.status_changed'],
  when: [{ field: 'item.status', op: 'in', value: ['Build', 'Fix'] }],
  exclusive: true,
  do: [{ agent: 'dev' }],
}

const compiled = (read: ReturnType<typeof readCards>, options: CompileOptions = {}) =>
  compileCards(read, writes, options)

describe('lo compilado carga en el engine', () => {
  it('una salida «nada» vuelve a ser end', () => {
    const read = readCards([dev], [build], writes)
    expect(read.agents[0]?.exits[1]?.effects).toEqual([{ kind: 'nothing' }])
    const back = compiled(read)
    expect(back.agents[0]?.routes?.skip).toEqual({ when: 'No hay nada que hacer.', to: 'end' })
    expect(() => load(back.agents, back.pipelines)).not.toThrow()
  })

  it('una salida sin to se lee sin efectos y vuelve sin to', () => {
    const open: AgentDoc = { ...dev, routes: { done: { when: 'Listo.' } } }
    const read = readCards([open], [build], writes)
    expect(read.agents[0]?.exits[0]?.effects).toEqual([])
    expect(compiled(read).agents[0]?.routes?.done).toEqual({ when: 'Listo.' })
  })

  it('el agente sin provider hereda el del flujo', () => {
    const { provider: _provider, ...bare } = dev
    const read = readCards([bare as AgentDoc], [build], writes)
    expect(() => load(compiled(read).agents, compiled(read).pipelines)).toThrow(/provider/)
    const back = compiled(read, { provider: 'claude-cli' })
    expect(back.agents[0]?.provider).toBe('claude-cli')
    expect(() => load(back.agents, back.pipelines)).not.toThrow()
    const own: CardAgent = { ...(read.agents[0] as CardAgent), where: { provider: 'other' } }
    expect(
      compileCards({ ...read, agents: [own] }, writes, { provider: 'x' }).agents[0]?.provider,
    ).toBe('other')
  })

  it('editar las condiciones de una de sus columnas deja al agente en un solo paso', () => {
    const read = readCards([dev], [build], writes)
    expect(read.cards.map((card) => card.place)).toEqual([{ column: 'Build' }, { column: 'Fix' }])
    const urgent = { field: 'item.labels', op: 'contains' as const, value: 'urgent' }
    const [first, second] = read.cards
    const edited = {
      ...read,
      cards: [
        first,
        {
          ...second,
          runs: second.runs.map((run) => ({
            ...run,
            conditions: { ...run.conditions, step: [urgent] },
          })),
        },
      ],
    } as typeof read
    const back = compiled(edited)
    expect(back.pipelines).toHaveLength(1)
    expect(back.pipelines[0]?.do).toEqual([
      {
        agent: 'dev',
        when: [
          {
            any: [
              { field: 'item.status', op: 'eq', value: 'Build' },
              { all: [{ field: 'item.status', op: 'eq', value: 'Fix' }, urgent] },
            ],
          },
        ],
      },
    ])
    expect(() => load(back.agents, back.pipelines)).not.toThrow()
  })

  it('con otro brief en una columna, esa tarjeta pasa a su propia pipeline', () => {
    const read = readCards([dev], [build], writes)
    const [first, second] = read.cards
    const edited = {
      ...read,
      cards: [
        first,
        { ...second, runs: second.runs.map((run) => ({ ...run, brief: 'Arreglá.' })) },
      ],
    } as typeof read
    const back = compiled(edited)
    expect(back.pipelines.map((p) => p.id)).toEqual(['build', 'build-2'])
    expect(back.pipelines[1]?.do).toEqual([{ agent: 'dev', brief: 'Arreglá.' }])
    expect(() => load(back.agents, back.pipelines)).not.toThrow()
  })
})
