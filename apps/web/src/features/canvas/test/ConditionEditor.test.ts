import { flushPromises, mount } from '@vue/test-utils'
import { AxiosError, AxiosHeaders } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = vi.hoisted(() => ({
  getSavedConditions: vi.fn(),
  saveCondition: vi.fn(),
  deleteCondition: vi.fn(),
}))
vi.mock('@/features/canvas/api', () => api)

import ConditionEditor from '../ConditionEditor.vue'

const PAIS = {
  id: 'pais-en',
  name: 'País en la lista',
  description: 'Filtra por país',
  when: [{ field: 'pais', op: 'in', value: '{{params.paises}}' }],
  params: [{ name: 'paises', label: 'Países', type: 'list' }],
  proposed: [],
  caveats: ['No ve los forks'],
  seeded: false,
  used_by: [
    { id: 'p1', name: 'Deploy' },
    { id: 'p2', name: 'Avisos' },
  ],
}

function failure(status: number, message: string) {
  const headers = new AxiosHeaders()
  return new AxiosError(String(status), 'ERR', undefined, undefined, {
    status,
    statusText: 'x',
    data: { error: message },
    headers,
    config: { headers },
  })
}

async function render(id: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/o/:installation/eventos', name: 'canvas', component: { template: '<p/>' } },
      {
        path: '/o/:installation/condiciones/:id',
        name: 'canvas-condition',
        component: ConditionEditor,
      },
    ],
  })
  await router.push(`/o/7/condiciones/${id}`)
  const w = mount(ConditionEditor, {
    props: { installation: '7', id },
    global: { plugins: [router] },
  })
  await flushPromises()
  return { w, router }
}

describe('ConditionEditor', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.getSavedConditions.mockResolvedValue({
      conditions: [
        PAIS,
        { ...PAIS, id: 'not-echo', name: 'No es eco', seeded: true, used_by: [], params: [] },
      ],
    })
    api.saveCondition.mockResolvedValue(PAIS)
    api.deleteCondition.mockResolvedValue(undefined)
  })

  it('crea: pide id, nombre y una condición, y no deja guardar sin ellos', async () => {
    const { w } = await render('nueva')
    expect(w.get('[data-test="condition-save"]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-test="condition-status"]').text()).toContain('el id')
    await w.get('[data-test="condition-id"]').setValue('nueva-cond')
    await w.get('[data-test="condition-name"]').setValue('Nueva')
    expect(w.get('[data-test="condition-status"]').text()).toContain('una condición')
    expect(api.saveCondition).not.toHaveBeenCalled()
  })

  it('crea con parámetro y condición: guarda como nueva', async () => {
    const { w, router } = await render('nueva')
    await w.get('[data-test="condition-id"]').setValue('nueva-cond')
    await w.get('[data-test="condition-name"]').setValue('Nueva')
    await w.get('[data-test="param-add"]').trigger('click')
    await w.get('[data-test="param-name-0"]').setValue('paises')
    await w.get('[data-test="param-label-0"]').setValue('Países')
    await w.get('[data-test="param-type-0"]').setValue('list')
    w.findComponent({ name: 'ConditionRows' }).vm.$emit('update', [
      { field: 'pais', op: 'in', value: '{{params.paises}}' },
    ])
    await flushPromises()
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.saveCondition).toHaveBeenCalledWith(
      '7',
      expect.objectContaining({
        id: 'nueva-cond',
        name: 'Nueva',
        params: [{ name: 'paises', label: 'Países', type: 'list' }],
      }),
      false,
    )
    expect(router.currentRoute.value.name).toBe('canvas')
  })

  it('el valor del when ofrece sus parámetros y muestra el {{params.x}} guardado tal cual', async () => {
    const { w } = await render(PAIS.id)
    expect(w.findComponent({ name: 'ConditionRows' }).props('valueFields')).toEqual([
      { path: 'params.paises', type: 'lista', hint: 'Países · parámetro' },
    ])
    expect((w.get('input[aria-label="Valor"]').element as HTMLInputElement).value).toBe(
      '{{params.paises}}',
    )
  })

  it('edita una usada: muestra dónde, pide confirmar y guarda como existente', async () => {
    const { w, router } = await render('pais-en')
    expect(w.get('[data-test="used-by"]').text()).toBe('Se usa en 2 pipelines: Deploy, Avisos')
    expect(w.get('[data-test="caveat"]').text()).toContain('No ve los forks')
    expect((w.get('[data-test="condition-id"]').element as HTMLInputElement).disabled).toBe(true)

    await w.get('[data-test="condition-name"]').setValue('Países')
    await w.get('form').trigger('submit')
    expect(api.saveCondition).not.toHaveBeenCalled()
    expect(w.get('[data-test="confirm-save"]').text()).toContain(
      'Este cambio llega a las 2 pipelines que la usan.',
    )

    await w.get('[data-test="confirm-cancel"]').trigger('click')
    expect(api.saveCondition).not.toHaveBeenCalled()

    await w.get('form').trigger('submit')
    await w.get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(api.saveCondition).toHaveBeenCalledWith(
      '7',
      expect.objectContaining({ id: 'pais-en', name: 'Países' }),
      true,
    )
    expect(router.currentRoute.value.name).toBe('canvas')
  })

  it('muestra tal cual el 422 del runner', async () => {
    api.saveCondition.mockRejectedValue(failure(422, 'Rompe la pipeline "Deploy": falta el campo'))
    const { w } = await render('pais-en')
    await w.get('form').trigger('submit')
    await w.get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-test="save-error"]').text()).toContain(
      'Rompe la pipeline "Deploy": falta el campo',
    )
  })

  it('borra con confirmación y muestra el 409', async () => {
    api.deleteCondition.mockRejectedValue(failure(409, 'Se usa en 2 pipelines'))
    const { w } = await render('pais-en')
    await w.get('[data-test="condition-delete"]').trigger('click')
    expect(api.deleteCondition).not.toHaveBeenCalled()
    await w.get('[data-test="delete-ok"]').trigger('click')
    await flushPromises()
    expect(api.deleteCondition).toHaveBeenCalledWith('7', 'pais-en')
    expect(w.get('[data-test="save-error"]').text()).toContain('Se usa en 2 pipelines')
  })

  it('una sembrada no ofrece borrar', async () => {
    const { w } = await render('not-echo')
    expect(w.find('[data-test="condition-delete"]').exists()).toBe(false)
  })

  it('una que no existe lo dice', async () => {
    const { w } = await render('nada')
    expect(w.text()).toContain('Esa condición no existe')
  })
})
