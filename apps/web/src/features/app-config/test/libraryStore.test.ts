import { AxiosError, AxiosHeaders } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/useServerTarget', () => ({
  serverTarget: () => ({ base: 'https://runner.example' }),
}))
vi.mock('../api', () => ({
  getBlocks: vi.fn(),
  getBlock: vi.fn(),
  putBlock: vi.fn(),
  deleteBlock: vi.fn(),
  getEventTypes: vi.fn(),
  getActions: vi.fn(),
}))

import * as api from '../api'
import { useLibraryStore } from '../libraryStore'
import { useRuleStore } from '../ruleStore'

const mocked = vi.mocked(api)
const scope = { installationId: 7, kind: 'repo' as const, id: '10' }

beforeEach(async () => {
  setActivePinia(createPinia())
  localStorage.setItem('ia-flow:app-token:https://runner.example', 'ghu_1')
  mocked.getBlocks.mockResolvedValue({ source_id: 's', rev: 4, blocks: [], problems: [] })
  mocked.getEventTypes.mockResolvedValue({ source_id: 's', types: [] })
  mocked.getActions.mockResolvedValue({ actions: [] })
  await useRuleStore().load(scope)
})
afterEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})

describe('useLibraryStore', () => {
  it('lee cada bloque una sola vez', async () => {
    mocked.getBlock.mockResolvedValue({
      kind: 'conditions',
      id: 'owned',
      rev: 4,
      doc: { id: 'owned', field: 'a', op: 'exists' },
    })
    const library = useLibraryStore()
    expect(await library.read('conditions', ['owned'])).toBe(true)
    expect(await library.read('conditions', ['owned'])).toBe(true)
    expect(mocked.getBlock).toHaveBeenCalledTimes(1)
    expect(library.docOf('conditions', 'owned')).toEqual({ id: 'owned', field: 'a', op: 'exists' })
  })

  it('aplica en orden sobre el rev que deja cada uno, borra y relee el índice', async () => {
    mocked.putBlock.mockResolvedValue({ rev: 5, problems: [] })
    mocked.deleteBlock.mockResolvedValue({ rev: 6, problems: [] })
    const library = useLibraryStore()
    const ok = await library.apply([
      {
        kind: 'flows',
        id: 'fallas-falla',
        doc: { id: 'fallas-falla', on: ['x'], do: [{ action: 'a' }] },
      },
      { kind: 'flows', id: 'fallas-interrumpido', doc: null },
    ])
    expect(ok).toBe(true)
    expect(mocked.putBlock.mock.calls[0]?.[4].if_rev).toBe(4)
    expect(mocked.deleteBlock.mock.calls[0]?.slice(2)).toEqual(['flows', 'fallas-interrumpido', 5])
    expect(mocked.getBlocks).toHaveBeenCalledTimes(2)
  })

  it('un 409 dice que otro guardó antes', async () => {
    const headers = new AxiosHeaders()
    mocked.putBlock.mockRejectedValue(
      new AxiosError('x', '409', { headers }, undefined, {
        status: 409,
        statusText: '',
        headers,
        config: { headers },
        data: {},
      }),
    )
    const library = useLibraryStore()
    expect(await library.apply([{ kind: 'conditions', id: 'a', doc: { id: 'a' } }])).toBe(false)
    expect(library.error).toContain('Alguien guardó antes que tú')
  })
})
