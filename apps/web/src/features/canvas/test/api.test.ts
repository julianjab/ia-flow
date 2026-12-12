import axios from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deleteCondition, getSavedConditions, saveCondition } from '../api'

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
