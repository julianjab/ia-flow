import axios from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  deleteCompositeAction,
  deleteCondition,
  getCatalogActions,
  getCompositeActions,
  getHookSourceNames,
  getSavedConditions,
  saveCompositeAction,
  saveCondition,
} from '../api'

vi.mock('axios')

const INPUT = {
  id: 'pais-en',
  name: 'País en la lista',
  description: '',
  when: [{ field: 'pais', op: 'in' as const, value: '{{params.paises}}' }],
  params: [{ name: 'paises', label: 'Países', type: 'list' as const }],
}

describe('api de condiciones guardadas', () => {
  afterEach(() => vi.resetAllMocks())

  it('lista con sus pipelines y completa lo que falta', async () => {
    vi.mocked(axios.get).mockResolvedValue({
      data: { conditions: [{ ...INPUT, used_by: [{ id: 'p1', name: 'Deploy' }] }], bot: 'b' },
    })
    const { conditions, bot } = await getSavedConditions('7')
    expect(bot).toBe('b')
    expect(conditions[0]?.used_by).toEqual([{ id: 'p1', name: 'Deploy' }])
    expect(conditions[0]?.seeded).toBe(false)
  })

  it('crea con POST a la colección y edita con POST al id', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: INPUT })
    await saveCondition('7', INPUT, false)
    expect(axios.post).toHaveBeenLastCalledWith('/api/app/installations/7/canvas/conditions', INPUT)
    await saveCondition('7', INPUT, true)
    expect(axios.post).toHaveBeenLastCalledWith(
      '/api/app/installations/7/canvas/conditions/pais-en',
      INPUT,
    )
  })

  it('no manda un id inválido', async () => {
    await expect(saveCondition('7', { ...INPUT, id: 'Mal Id' }, false)).rejects.toThrow()
    expect(axios.post).not.toHaveBeenCalled()
  })

  it('borra por id', async () => {
    await deleteCondition('7', 'pais-en')
    expect(axios.delete).toHaveBeenCalledWith('/api/app/installations/7/canvas/conditions/pais-en')
  })
})

describe('api del catálogo', () => {
  afterEach(() => vi.resetAllMocks())

  it('lee los providers (el primero, el default) y un runner viejo sin ellos da vacío', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: { actions: [], providers: ['claude-cli'] } })
    expect(await getCatalogActions('7')).toEqual({
      actions: [],
      providers: ['claude-cli'],
      repos: [],
    })
    vi.mocked(axios.get).mockResolvedValue({ data: { actions: [], repos: ['acme/api'] } })
    expect((await getCatalogActions('7')).repos).toEqual(['acme/api'])
    vi.mocked(axios.get).mockResolvedValue({ data: { actions: [] } })
    expect((await getCatalogActions('7')).providers).toEqual([])
  })

  it('las fuentes con que firmar son sólo sus nombres', async () => {
    const source = { name: 'acme-eco', created_at: '', rotated_at: '', path: '/hooks/7/acme-eco' }
    vi.mocked(axios.get).mockResolvedValue({ data: { sources: [source] } })
    expect(await getHookSourceNames('7')).toEqual(['acme-eco'])
    expect(axios.get).toHaveBeenCalledWith('/api/app/installations/7/hooks')
  })
})

describe('api de acciones compuestas', () => {
  afterEach(() => vi.resetAllMocks())
  const AVISAR = {
    id: 'avisar',
    name: 'Avisar',
    description: '',
    params: [{ name: 'texto', label: 'Texto', type: 'text' as const }],
    steps: [{ kind: 'log' as const, text: '{{params.texto}}' }],
  }

  it('lista con sus pipelines', async () => {
    vi.mocked(axios.get).mockResolvedValue({
      data: { actions: [{ ...AVISAR, used_by: [{ id: 'p1', name: 'Lead' }] }] },
    })
    const actions = await getCompositeActions('7')
    expect(axios.get).toHaveBeenCalledWith('/api/app/installations/7/canvas/actions')
    expect(actions[0]?.used_by).toEqual([{ id: 'p1', name: 'Lead' }])
  })

  it('crea o edita según exista, y no manda una sin pasos', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: { ...AVISAR, used_by: [] } })
    await saveCompositeAction('7', AVISAR, false)
    expect(axios.post).toHaveBeenLastCalledWith('/api/app/installations/7/canvas/actions', AVISAR)
    await saveCompositeAction('7', AVISAR, true)
    expect(axios.post).toHaveBeenLastCalledWith(
      '/api/app/installations/7/canvas/actions/avisar',
      AVISAR,
    )
    await expect(saveCompositeAction('7', { ...AVISAR, steps: [] }, false)).rejects.toThrow()
  })

  it('borra por id', async () => {
    await deleteCompositeAction('7', 'avisar')
    expect(axios.delete).toHaveBeenCalledWith('/api/app/installations/7/canvas/actions/avisar')
  })
})
