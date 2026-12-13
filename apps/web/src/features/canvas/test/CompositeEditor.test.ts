import { flushPromises, mount } from '@vue/test-utils'
import { AxiosError, AxiosHeaders } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = vi.hoisted(() => ({
  getCompositeActions: vi.fn(),
  getCatalogActions: vi.fn(),
  getEventTypes: vi.fn(),
  getHookSourceNames: vi.fn(),
  saveCompositeAction: vi.fn(),
  deleteCompositeAction: vi.fn(),
}))
vi.mock('@/features/canvas/api', () => api)

import CompositeEditor from '../CompositeEditor.vue'
import StepList from '../StepList.vue'

const AVISAR = {
  id: 'avisar-y-anotar',
  name: 'Avisar y anotar',
  description: 'Deja una nota con el texto',
  params: [{ name: 'texto', label: 'Texto', type: 'text' }],
  steps: [{ kind: 'log', text: '{{params.texto}}' }],
  used_by: [
    { id: 'p1', name: 'Lead nuevo' },
    { id: 'p2', name: 'Lead calificado' },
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
        path: '/o/:installation/acciones/:id',
        name: 'canvas-composite',
        component: CompositeEditor,
      },
    ],
  })
  await router.push(`/o/7/acciones/${id}`)
  const w = mount(CompositeEditor, {
    props: { installation: '7', id },
    global: { plugins: [router] },
  })
  await flushPromises()
  return { w, router }
}

describe('CompositeEditor', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.getCompositeActions.mockResolvedValue([AVISAR, { ...AVISAR, id: 'libre', used_by: [] }])
    api.getCatalogActions.mockResolvedValue({
      actions: [
        { id: 'comment', description: 'comenta', input: {}, writes: true, use: 'raw', needs: [] },
      ],
      providers: [],
    })
    api.getEventTypes.mockResolvedValue([])
    api.getHookSourceNames.mockResolvedValue([])
    api.saveCompositeAction.mockResolvedValue(AVISAR)
    api.deleteCompositeAction.mockResolvedValue(undefined)
  })

  it('crea: pide id, nombre y un paso; sus pasos no ofrecen agente ni otra compuesta', async () => {
    const { w, router } = await render('nueva')
    expect(w.get('[data-test="composite-save"]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-test="composite-status"]').text()).toBe('Falta: el id, el nombre, un paso')
    await w.get('[data-test="composite-id"]').setValue('avisar')
    await w.get('[data-test="composite-name"]').setValue('Avisar')
    await w.get('[data-test="param-add"]').trigger('click')
    await w.get('[data-test="param-name-0"]').setValue('texto')
    await w.get('[data-test="param-label-0"]').setValue('Texto')
    await w.get('[data-test="composite-add-step"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-test="composite-status"]').text()).toBe('Falta: acción del paso 1')
    const menu = w.findComponent(StepList).props()
    expect(menu.leaf).toBe(true)
    expect(menu.composites).toEqual([])

    w.findComponent(StepList).vm.$emit('update', [{ kind: 'log', text: '{{params.texto}}' }])
    await flushPromises()
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.saveCompositeAction).toHaveBeenCalledWith(
      '7',
      expect.objectContaining({
        id: 'avisar',
        name: 'Avisar',
        params: [{ name: 'texto', label: 'Texto', type: 'text' }],
        steps: [{ kind: 'log', text: '{{params.texto}}' }],
      }),
      false,
    )
    expect(router.currentRoute.value.name).toBe('canvas')
  })

  it('sus pasos ofrecen los parámetros declarados y siguen al agregar o renombrar uno', async () => {
    const { w } = await render(AVISAR.id)
    expect(w.findComponent(StepList).props('fields')).toEqual([
      { path: 'params.texto', type: 'texto', hint: 'Texto · parámetro' },
    ])

    await w.get('[data-test="param-name-0"]').setValue('mensaje')
    await w.get('[data-test="param-add"]').trigger('click')
    await w.get('[data-test="param-name-1"]').setValue('canal')
    expect(w.findComponent(StepList).props('fields')).toEqual([
      { path: 'params.mensaje', type: 'texto', hint: 'Texto · parámetro' },
      { path: 'params.canal', type: 'texto', hint: 'parámetro' },
    ])
  })

  it('edita una usada: muestra dónde, pide confirmar y guarda como existente', async () => {
    const { w } = await render('avisar-y-anotar')
    expect(w.get('[data-test="used-by"]').text()).toBe(
      'Se usa en 2 pipelines: Lead nuevo, Lead calificado',
    )
    expect(w.find('[data-test="composite-delete"]').exists()).toBe(false)
    await w.get('[data-test="composite-name"]').setValue('Avisar')
    await w.get('form').trigger('submit')
    expect(api.saveCompositeAction).not.toHaveBeenCalled()
    expect(w.get('[data-test="confirm-save"]').text()).toContain(
      'Este cambio llega a las 2 pipelines que la usan.',
    )
    await w.get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(api.saveCompositeAction).toHaveBeenCalledWith(
      '7',
      expect.objectContaining({ id: 'avisar-y-anotar', name: 'Avisar' }),
      true,
    )
  })

  it('muestra tal cual el 422 del runner', async () => {
    api.saveCompositeAction.mockRejectedValue(failure(422, 'usa {{params.x}}, que no declara'))
    const { w } = await render('libre')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.get('[data-test="save-error"]').text()).toContain('usa {{params.x}}, que no declara')
  })

  it('una sin usar se borra con confirmación; el 409 se muestra', async () => {
    api.deleteCompositeAction.mockRejectedValue(failure(409, 'Se usa en 1: «Otra»'))
    const { w } = await render('libre')
    await w.get('[data-test="composite-delete"]').trigger('click')
    expect(api.deleteCompositeAction).not.toHaveBeenCalled()
    await w.get('[data-test="delete-ok"]').trigger('click')
    await flushPromises()
    expect(api.deleteCompositeAction).toHaveBeenCalledWith('7', 'libre')
    expect(w.get('[data-test="save-error"]').text()).toContain('Se usa en 1: «Otra»')
  })

  it('una que no existe lo dice', async () => {
    const { w } = await render('nada')
    expect(w.text()).toContain('Esa acción no existe')
  })
})
