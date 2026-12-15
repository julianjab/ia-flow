/**
 * Paridad entre los bloques de la web (`@ia-flow/shared`, laxos) y los documentos del engine
 * (`@ia-flow/agent-engine-definitions`, estrictos).
 *
 * La regla: un documento que el estricto acepta, el bloque de shared también — shared puede ser
 * más laxo, nunca más estricto (si no, la web rechazaría algo que el runner guarda y corre). Al
 * revés no hace falta: lo que shared deja pasar y el estricto no, el runner lo rechaza con un 422
 * ubicado. Sí se verifica que lo que shared rechaza, el estricto también lo rechace.
 */
import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import {
  AgentDoc,
  ConditionDoc,
  EventDoc,
  PipelineDoc,
  PolicyDoc,
  SourceDoc,
  StepsDoc,
} from '@ia-flow/agent-engine-definitions'
import {
  AgentBlockSchema,
  ConditionBlockSchema,
  EventBlockSchema,
  FlowBlockSchema,
  PolicyBlockSchema,
  SourceBlockSchema,
  StepsBlockSchema,
} from '@ia-flow/shared'
import { readTemplate } from '../config/RunnerConfig.js'
import { templatesDir } from '../config/templatesDir.js'
import { templateDocs } from './seedScope.js'

const docs = templateDocs('parity', readTemplate(join(templatesDir(), 'desarrollo')), {
  reviewers: ['someone'],
})

type Schema = { safeParse(input: unknown): { success: boolean } }
const PAIRS: {
  name: string
  strict: Schema
  block: Schema
  valid: unknown[]
  invalid: unknown[]
}[] = [
  {
    name: 'AgentBlock ↔ AgentDoc',
    strict: AgentDoc,
    block: AgentBlockSchema,
    valid: [
      ...docs.agents.map(({ doc }) => doc),
      { id: 'tiny', prompt: '' },
      { id: 'exits', prompt: 'p', exits: { approved: { description: 'ok', default: 'end' } } },
    ],
    invalid: [{ prompt: 'sin id' }, { id: 'sin-prompt' }, { id: '', prompt: 'p' }],
  },
  {
    name: 'FlowBlock ↔ PipelineDoc',
    strict: PipelineDoc,
    block: FlowBlockSchema,
    valid: [
      ...docs.pipelines.map(({ doc }) => doc),
      { id: 'min', on: ['x'], do: [{ agent: 'a' }], outcomes: { 'a.done': 'end' } },
    ],
    invalid: [
      { id: 'sin-do', on: ['x'] },
      { on: ['x'], do: [{ agent: 'a' }] },
    ],
  },
  {
    name: 'EventBlock ↔ EventDoc',
    strict: EventDoc,
    block: EventBlockSchema,
    valid: [
      { id: 'deploy.done', fields: { env: 'string', 'build.id': { type: 'number' } } },
      { id: 'raw', open: true },
      { id: 'more', extends: 'issue.status_changed', description: 'd' },
    ],
    invalid: [{ fields: {} }, { id: 'x', open: 'yes' }],
  },
  {
    name: 'ConditionBlock ↔ ConditionDoc (T241)',
    strict: ConditionDoc,
    block: ConditionBlockSchema,
    valid: [
      { id: 'epic', field: 'item.type', op: 'eq', value: 'functional', description: 'd' },
      { id: 'busy', any: [{ field: 'item.blocked', op: 'eq', value: true }, { ref: 'epic' }] },
      { id: 'not-epic', not: { ref: 'epic' }, on: ['issue.status_changed'] },
    ],
    invalid: [
      { field: 'x', op: 'eq', value: 1 },
      { id: '', ref: 'epic' },
      { id: 'x', on: 'y' },
    ],
  },
  {
    name: 'PolicyBlock ↔ PolicyDoc (T241)',
    strict: PolicyDoc,
    block: PolicyBlockSchema,
    valid: [
      { id: 'calm', description: 'd', ifRunning: 'wait', ifQueued: 'keep', exclusive: true },
      { id: 'capped', maxRuns: { max: 3 } },
    ],
    invalid: [{ ifRunning: 'wait' }, { id: 'x', ifRunning: 3 }, { id: 'x', maxRuns: 3 }],
  },
  {
    name: 'StepsBlock ↔ StepsDoc (T254)',
    strict: StepsDoc,
    block: StepsBlockSchema,
    valid: [
      { id: 'ask', steps: [{ action: 'comment' }] },
      { id: 'two', name: 'Dos', description: 'd', steps: [{ agent: 'a' }, { emit: 'x' }] },
    ],
    invalid: [{ steps: [{ action: 'a' }] }, { id: 'x', steps: [] }, { id: 'x', steps: 'no' }],
  },
  {
    name: 'SourceBlock ↔ SourceDoc',
    strict: SourceDoc,
    block: SourceBlockSchema,
    valid: [docs.source.doc, {}, { vars: { a: 1 }, onError: null }],
    invalid: [{ vars: 'no' }],
  },
]

describe('blocks parity (shared ↔ definitions)', () => {
  it('the template has an example of each list', () => {
    expect(docs.agents.length).toBeGreaterThan(0)
    expect(docs.pipelines.length).toBeGreaterThan(0)
  })

  for (const pair of PAIRS) {
    it(`${pair.name}: what the strict accepts, the block accepts`, () => {
      for (const doc of pair.valid) {
        expect(pair.strict.safeParse(doc).success).toBe(true)
        expect(pair.block.safeParse(doc).success).toBe(true)
      }
    })

    it(`${pair.name}: what the block rejects, the strict rejects too`, () => {
      for (const doc of pair.invalid) {
        expect(pair.block.safeParse(doc).success).toBe(false)
        expect(pair.strict.safeParse(doc).success).toBe(false)
      }
    })
  }
})
