import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { PipelineDoc, SourceDoc } from '../schema.js'
import { MemorySource, pipelineDoc } from './memory.js'

const interruptOnMove = {
  description: 'una regla nueva corta al agente si la card se movió',
  exclusive: true,
  ifRunning: 'interrupt',
  interruptOn: [{ on: ['issue.status_changed'] }],
  ifQueued: 'keep',
  maxRuns: { max: 3, onExhausted: [{ emit: 'exhausted' }] },
}

function load(source: Record<string, unknown>, pipelines: Record<string, unknown>[]) {
  return new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      source: { path: 'mem:source.yaml', doc: source as never },
      agents: [],
      pipelines: pipelines.map((doc) => pipelineDoc(doc)),
    }),
  )
}

describe('políticas con nombre', () => {
  it('el schema acepta policies en la fuente y policy (id o inline) en la pipeline', () => {
    expect(SourceDoc.safeParse({ policies: { x: interruptOnMove } }).success).toBe(true)
    expect(SourceDoc.safeParse({ policies: { x: { nope: 1 } } }).success).toBe(false)
    const base = { id: 'p', on: ['a'], do: [{ emit: 'b' }] }
    expect(PipelineDoc.safeParse({ ...base, policy: 'x' }).success).toBe(true)
    expect(PipelineDoc.safeParse({ ...base, policy: { ifQueued: 'keep' } }).success).toBe(true)
    expect(PipelineDoc.safeParse({ ...base, policy: { do: [] } }).success).toBe(false)
  })

  it('el motivo de la interrupción: interruptReason y el reason de cada interruptOn', () => {
    const base = { id: 'p', on: ['issue.labeled'], do: [{ emit: 'b' }] }
    const doc = {
      ...base,
      ifRunning: 'interrupt',
      interruptReason: 'cambió la card',
      interruptOn: [{ on: ['issue.labeled'], reason: 'le pusieron {{label}}' }],
    }
    expect(PipelineDoc.safeParse(doc).success).toBe(true)
    expect(
      PipelineDoc.safeParse({ ...base, interruptOn: [{ on: ['a'], reason: '' }] }).success,
    ).toBe(false)
    const [own, fromPolicy] = load(
      { policies: { block: { ifRunning: 'interrupt', interruptReason: 'desde la política' } } },
      [doc, { ...base, id: 'q', policy: 'block' }],
    ).list()
    const labeled = { type: 'issue.labeled', payload: { label: 'blocked' } } as never
    expect(own?.interruptReasonFor(labeled)).toBe('le pusieron blocked')
    expect(fromPolicy?.interruptReasonFor(labeled)).toBe('desde la política')
  })

  it('ifQueued acepta merge (suelto o en una política), y nada que no sea replace|keep|merge', () => {
    const base = { id: 'p', on: ['a'], do: [{ emit: 'b' }] }
    expect(PipelineDoc.safeParse({ ...base, ifQueued: 'merge' }).success).toBe(true)
    expect(PipelineDoc.safeParse({ ...base, policy: { ifQueued: 'merge' } }).success).toBe(true)
    expect(PipelineDoc.safeParse({ ...base, ifQueued: 'join' }).success).toBe(false)
    const [merged] = load({}, [{ ...base, ifQueued: 'merge' }]).list()
    expect(merged?.ifQueued).toBe('merge')
  })

  it('una pipeline con policy: <id> toma lo de la política, y lo suyo suelto gana campo por campo', () => {
    const [plain, overriding] = load({ policies: { 'interrupt-on-move': interruptOnMove } }, [
      { id: 'plain', on: ['a'], policy: 'interrupt-on-move', do: [{ emit: 'b' }] },
      {
        id: 'overriding',
        on: ['a'],
        policy: 'interrupt-on-move',
        ifQueued: 'replace',
        maxRuns: { max: 1, onExhausted: [{ emit: 'c' }] },
        do: [{ emit: 'b' }],
      },
    ]).list()

    expect(plain?.exclusive).toBe(true)
    expect(plain?.ifRunning).toBe('interrupt')
    expect(plain?.ifQueued).toBe('keep')
    expect(plain?.maxRuns?.max).toBe(3)
    expect(plain?.interrupts({ type: 'issue.status_changed', payload: {} } as never)).toBe(true)
    expect(plain?.interrupts({ type: 'issue_comment', payload: {} } as never)).toBe(false)

    expect(overriding?.exclusive).toBe(true)
    expect(overriding?.ifQueued).toBe('replace')
    expect(overriding?.maxRuns?.max).toBe(1)
  })

  it('una política inline vale igual, y una que no existe no carga diciendo cuáles hay', () => {
    const [inline] = load({}, [
      {
        id: 'i',
        on: ['a'],
        policy: { ifRunning: 'skip', supersedes: ['other'] },
        do: [{ emit: 'b' }],
      },
    ]).list()
    expect(inline?.ifRunning).toBe('skip')
    expect(inline?.supersedes).toEqual(['other'])

    expect(() =>
      load({ policies: { a: {}, b: {} } }, [
        { id: 'p', on: ['a'], policy: 'nope', do: [{ emit: 'b' }] },
      ]).list(),
    ).toThrow(/mem:pipelines\/p: policy "nope" no está en las políticas de la fuente — hay: a, b/)
  })

  it('sin policy, todo sigue como antes: los campos sueltos de la pipeline', () => {
    const [p] = load({}, [
      { id: 'p', on: ['a'], ifRunning: 'skip', exclusive: true, do: [{ emit: 'b' }] },
    ]).list()
    expect(p?.ifRunning).toBe('skip')
    expect(p?.exclusive).toBe(true)
    expect(p?.ifQueued).toBe('replace')
  })
})
