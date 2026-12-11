import { describe, expect, it } from 'bun:test'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import { alignedAgent, alignedPipeline } from './aligned.js'
import { agentForm, pipelineForm } from './equivalent.js'

const READ: PipelineDoc = {
  id: 'refine',
  on: ['issue.created', 'issue.status_changed'],
  when: [
    { field: 'item.type', op: 'neq', value: 'functional' },
    { field: 'item.blocked', op: 'neq', value: true, logic: 'or' },
    { field: 'item.status', op: 'eq', value: 'Refine' },
  ],
  firstMatch: true,
  do: [
    { agent: 'refiner', brief: 'Refiná.' },
    { agent: 'qa', when: [{ field: 'repo', op: 'eq', value: 'web' }] },
  ],
}

/** Como lo escribe compileCards: grupos en vez de `logic: or`, otro orden, otros eventos. */
const COMPILED: PipelineDoc = {
  id: 'refine',
  on: ['issue.status_changed', 'issue.created'],
  when: [
    { field: 'item.status', op: 'eq', value: 'Refine' },
    {
      any: [
        { field: 'item.type', op: 'neq', value: 'functional' },
        { field: 'item.blocked', op: 'neq', value: true },
      ],
    },
  ],
  firstMatch: true,
  do: [
    { agent: 'refiner', brief: 'Refiná y avisá.' },
    { agent: 'qa', when: [{ field: 'repo', op: 'eq', value: 'web' }] },
  ],
}

describe('alignedPipeline', () => {
  it('writes what means the same as it was read, and keeps what was edited', () => {
    const aligned = alignedPipeline(READ, COMPILED)
    expect(aligned).toEqual({
      ...READ,
      do: [{ agent: 'refiner', brief: 'Refiná y avisá.' }, READ.do[1]],
    })
    expect(pipelineForm(aligned)).toBe(pipelineForm(COMPILED))
  })

  it('keeps the order of the rows that stayed in a conjunction that gained one', () => {
    const read: PipelineDoc = {
      ...READ,
      when: [
        { field: 'a', op: 'eq', value: 1 },
        { field: 'b', op: 'eq', value: 2 },
      ],
    }
    const compiled: PipelineDoc = {
      ...read,
      when: [
        { field: 'c', op: 'eq', value: 3 },
        { field: 'b', op: 'eq', value: 2 },
        { field: 'a', op: 'eq', value: 1 },
      ],
    }
    expect(alignedPipeline(read, compiled).when).toEqual([
      ...(read.when ?? []),
      { field: 'c', op: 'eq', value: 3 },
    ])
  })

  it('keeps the conditions of each level when the compiled moves them between the two', () => {
    const read: PipelineDoc = {
      ...READ,
      when: undefined,
      do: [{ agent: 'refiner', when: READ.when }],
    }
    const compiled: PipelineDoc = { ...READ, firstMatch: undefined, do: [{ agent: 'refiner' }] }
    const aligned = alignedPipeline(read, compiled)
    expect(aligned.when).toBeUndefined()
    expect(aligned.do).toEqual(read.do)
    expect(pipelineForm(aligned)).toBe(pipelineForm(compiled))
  })
})

describe('alignedAgent', () => {
  it('keeps an action written with its key and a destination written as a list', () => {
    const read: AgentDoc = {
      id: 'dev',
      prompt: 'Construí.',
      actions: [{ action: 'post_comment' }],
      routes: { done: { to: [{ action: 'update_issue', with: { status: 'Review' } }] } },
    } as AgentDoc
    const compiled: AgentDoc = {
      id: 'dev',
      prompt: 'Construí y probá.',
      actions: ['post_comment'],
      routes: { done: { to: { action: 'update_issue', with: { status: 'Review' } } } },
    } as AgentDoc
    const aligned = alignedAgent(read, compiled)
    expect(aligned).toEqual({ ...read, prompt: 'Construí y probá.' })
    expect(agentForm(aligned)).toBe(agentForm(compiled))
  })
})
