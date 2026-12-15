import { AxiosError, AxiosHeaders } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/useServerTarget', () => ({
  serverTarget: () => ({ base: 'https://runner.example' }),
}))
vi.mock('../api', () => ({
  getAppInfo: vi.fn(),
  exchangeCode: vi.fn(),
  getInstallations: vi.fn(),
  getRepos: vi.fn(),
  getScopes: vi.fn(),
  setFlow: vi.fn(),
  getBlocks: vi.fn(),
  getBlock: vi.fn(),
  putBlock: vi.fn(),
  getEventTypes: vi.fn(),
  getSamples: vi.fn(),
  getActions: vi.fn(),
  validate: vi.fn(),
  dryRun: vi.fn(),
}))

import * as api from '../api'
import { newFlow, slugOf, useRuleStore } from '../ruleStore'

const mocked = vi.mocked(api)
const scope = { installationId: 7, kind: 'repo' as const, id: '10' }

function failure(status: number, data: unknown = {}): AxiosError {
  const headers = new AxiosHeaders()
  return new AxiosError('falló', String(status), { headers }, undefined, {
    status,
    statusText: '',
    headers,
    config: { headers },
    data,
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.setItem('ia-flow:app-token:https://runner.example', 'ghu_1')
  mocked.getBlocks.mockResolvedValue({
    source_id: 'app-7-repo-10',
    rev: 4,
    blocks: [
      { kind: 'source', id: 'source' },
      { kind: 'flows', id: 'review', name: 'Al llegar: revisar' },
      { kind: 'agents', id: 'reviewer' },
      { kind: 'conditions', id: 'owned' },
    ],
    problems: [],
  })
  mocked.getEventTypes.mockResolvedValue({ source_id: 'app-7-repo-10', types: [] })
  mocked.getActions.mockResolvedValue({ actions: [] })
})
afterEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})

describe('useRuleStore', () => {
  it('el id de una regla nueva sale de su nombre', () => {
    expect(slugOf('Al llegar: revisar ¡ya!')).toBe('al-llegar-revisar-ya')
    expect(newFlow().when).toEqual([{ field: 'author', op: 'matches', value: '^(?!.*\\[bot\\]$)' }])
  })

  it('carga el índice: reglas, agentes y condiciones guardadas', async () => {
    const store = useRuleStore()
    await store.load(scope)
    expect(store.flows.map((f) => f.id)).toEqual(['review'])
    expect(store.agents).toEqual(['reviewer'])
    expect(store.conditions).toEqual(['owned'])
  })

  it('guarda una regla nueva con el id de su nombre y el rev del índice', async () => {
    const store = useRuleStore()
    await store.load(scope)
    await store.open('nueva')
    expect(store.dirty).toBe(false)
    store.draft = {
      ...newFlow(),
      name: 'Al llegar',
      on: ['task.column'],
      do: [{ action: 'comment' }],
    }
    expect(store.dirty).toBe(true)
    mocked.putBlock.mockResolvedValue({ rev: 5, problems: [] })
    expect(await store.save()).toBe(true)
    const [, , kind, id, body] = mocked.putBlock.mock.calls[0] ?? []
    expect([kind, id, body?.if_rev, body?.doc.id]).toEqual(['flows', 'al-llegar', 4, 'al-llegar'])
    expect(store.isNew).toBe(false)
    expect(store.rev).toBe(5)
    expect(store.dirty).toBe(false)
  })

  it('una regla nueva sin nombre no se manda', async () => {
    const store = useRuleStore()
    await store.load(scope)
    await store.open('nueva')
    expect(await store.save()).toBe(false)
    expect(mocked.putBlock).not.toHaveBeenCalled()
    expect(store.problems[0]?.path).toBe('name')
  })

  it('un 409 es un conflicto; un 422, sus problemas', async () => {
    const store = useRuleStore()
    await store.load(scope)
    mocked.getBlock.mockResolvedValue({
      kind: 'flows',
      id: 'review',
      rev: 4,
      doc: { id: 'review', on: ['x'], do: [] },
    })
    await store.open('review')
    mocked.putBlock.mockRejectedValueOnce(failure(409))
    expect(await store.save()).toBe(false)
    expect(store.conflict).toBe(true)

    const problem = {
      ref: { kind: 'flows', id: 'review' },
      path: 'do',
      message: 'falta un paso',
      severity: 'error',
    }
    mocked.putBlock.mockRejectedValueOnce(
      failure(422, { error: 'la fuente no arma', problems: [problem] }),
    )
    expect(await store.save()).toBe(false)
    expect(store.conflict).toBe(false)
    expect(store.problems).toEqual([problem])
    expect(store.error).toBe('la fuente no arma')
  })

  it('las salidas de un agente se piden una vez; sin exits, done', async () => {
    const store = useRuleStore()
    await store.load(scope)
    mocked.getBlock.mockResolvedValue({
      kind: 'agents',
      id: 'reviewer',
      rev: 4,
      doc: { id: 'reviewer', prompt: '' },
    })
    await store.loadExits('reviewer')
    await store.loadExits('reviewer')
    expect(mocked.getBlock).toHaveBeenCalledTimes(1)
    expect(store.exits.reviewer).toEqual(['done'])
  })

  it('sin activar guarda enabled: false; con un agente, primero el agente y sobre su rev', async () => {
    const store = useRuleStore()
    await store.load(scope)
    mocked.getBlock.mockResolvedValue({
      kind: 'flows',
      id: 'review',
      rev: 4,
      doc: { id: 'review', on: ['x'], do: [], enabled: false },
    })
    await store.open('review')
    mocked.putBlock
      .mockResolvedValueOnce({ rev: 5, problems: [] })
      .mockResolvedValueOnce({ rev: 6, problems: [] })
    const agent = {
      kind: 'agents' as const,
      id: 'reviewer',
      doc: { id: 'reviewer', prompt: '', exits: { done: {}, stuck: {} } },
    }
    expect(await store.save(true, [agent])).toBe(true)
    const calls = mocked.putBlock.mock.calls
    expect(calls.map((c) => [c[2], c[4].if_rev])).toEqual([
      ['agents', 4],
      ['flows', 5],
    ])
    expect(calls[1]?.[4].doc.enabled).toBeUndefined()
    expect(store.exits.reviewer).toEqual(['done', 'stuck'])

    mocked.putBlock.mockResolvedValueOnce({ rev: 7, problems: [] })
    store.draft = { ...(store.draft as NonNullable<typeof store.draft>), name: 'otra' }
    await store.save(false)
    expect(mocked.putBlock.mock.calls.at(-1)?.[4]).toMatchObject({
      if_rev: 6,
      doc: { enabled: false },
    })
  })

  it('valida el borrador con los bloques que van con él', async () => {
    const store = useRuleStore()
    await store.load(scope)
    await store.open('nueva')
    store.draft = { ...newFlow(), name: 'Nueva regla', on: ['x'], do: [{ action: 'a' }] }
    mocked.validate.mockResolvedValue({ ok: false, problems: [], waiting_runs: 2 })
    expect(await store.check()).toBe(false)
    expect(mocked.validate.mock.calls[0]?.[2]).toEqual([
      { op: 'put', kind: 'flows', id: 'nueva-regla', doc: { ...store.draft, id: 'nueva-regla' } },
    ])
    expect(store.waitingRuns).toBe(2)
  })

  it('prueba una muestra con el borrador aplicado', async () => {
    const store = useRuleStore()
    await store.load(scope)
    await store.open('nueva')
    store.draft = { ...newFlow(), name: 'Revisar', on: ['task.column'], do: [] }
    mocked.dryRun.mockResolvedValue({
      against: 'draft',
      event: { type: 'task.column', payload: {} },
      paused: false,
      decisions: [],
    })
    await store.tryWith('task.column', 1)
    expect(mocked.dryRun.mock.calls[0]?.[2]).toEqual({
      sample: { type: 'task.column', index: 1 },
      draft: {
        changes: [
          { op: 'put', kind: 'flows', id: 'revisar', doc: { ...store.draft, id: 'revisar' } },
        ],
      },
    })
  })

  it('guarda unos topes con nombre y relee el índice', async () => {
    const store = useRuleStore()
    await store.load(scope)
    mocked.putBlock.mockResolvedValue({ rev: 5, problems: [] })
    expect(await store.savePolicy('tres-veces', { maxRuns: { max: 3 } })).toBe(true)
    expect(mocked.putBlock.mock.calls[0]?.slice(2)).toEqual([
      'policies',
      'tres-veces',
      { doc: { maxRuns: { max: 3 }, id: 'tres-veces' }, if_rev: 4 },
    ])
    expect(mocked.getBlocks).toHaveBeenCalledTimes(2)
  })
})
