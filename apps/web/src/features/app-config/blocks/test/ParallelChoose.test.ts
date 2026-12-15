import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { computed, defineComponent, h } from 'vue'
import ChooseFields from '../ChooseFields.vue'
import { provideConditionContext } from '../conditionContext'
import ParallelFields from '../ParallelFields.vue'

const agents = ['reviewer', 'e2e']
const group = (extra: Record<string, unknown> = {}) => ({
  parallel: [{ agent: 'reviewer' }, { agent: 'e2e' }],
  id: 'grupo',
  until: { all: ['approved'] },
  ...extra,
})
const last = <T>(w: { emitted: (e: string) => unknown[][] | undefined }) =>
  (w.emitted('update')?.at(-1) ?? [])[0] as T

describe('ParallelFields («A la vez»)', () => {
  const render = (step = group()) => mount(ParallelFields, { props: { step, agents, actions: [] } })

  it('un agente que opina va a advisory; volver a votar lo saca', async () => {
    const w = render()
    const radios = w.findAll('[data-test="member"]')[1]?.findAll('[role="radio"]') ?? []
    await radios[1]?.trigger('click')
    expect(last<Record<string, unknown>>(w).advisory).toEqual(['e2e'])
    const opina = render(group({ advisory: ['e2e'] }))
    await opina.findAll('[data-test="member"]')[1]?.findAll('[role="radio"]')[0]?.trigger('click')
    expect(last<Record<string, unknown>>(opina).advisory).toBeUndefined()
  })

  it('Pasa si Alguno conserva las salidas que cuentan', async () => {
    const w = render()
    const alguno = w.findAll('[role="radio"]').find((b) => b.text() === 'Alguno')
    await alguno?.trigger('click')
    expect(last<Record<string, unknown>>(w).until).toEqual({ any: ['approved'] })
  })

  it('cada veredicto lleva su cadena en exits.<veredicto>.default', async () => {
    const w = render()
    const passed = w.get('[data-test="verdict-passed"]')
    await passed.get('.palette__open').trigger('click')
    await passed
      .findAll('.palette__name')
      .find((n) => n.text() === 'Avisar')
      ?.trigger('click')
    expect(last<Record<string, unknown>>(w).exits).toEqual({ passed: { default: { emit: '' } } })
  })

  it('un agente ya elegido no se puede elegir en otro lugar del grupo', () => {
    const w = render()
    const second = w.findAll('[data-test="member"]')[1]
    const disabled = second
      ?.findAll('option')
      .filter((o) => o.attributes('disabled') !== undefined)
      .map((o) => o.text())
    expect(disabled).toEqual(['Elige un agente', 'reviewer'])
  })

  it('con dos agentes no se quita ninguno; con tres sí, y sale de advisory', async () => {
    const two = render()
    expect(two.get('button[aria-label="Quitar el agente 1"]').attributes('disabled')).toBeDefined()
    const three = render(
      group({
        parallel: [{ agent: 'reviewer' }, { agent: 'e2e' }, { agent: 'x' }],
        advisory: ['x'],
      }),
    )
    await three.get('button[aria-label="Quitar el agente 3"]').trigger('click')
    expect(last<Record<string, unknown>>(three)).toEqual(group())
  })
})

describe('ChooseFields («Elige uno»)', () => {
  /** Con los datos del aviso provistos, como en el editor de la regla. */
  function render(steps: Record<string, unknown>[]) {
    let inner: ReturnType<typeof mount> | null = null
    const Host = defineComponent({
      setup() {
        provideConditionContext({
          fields: computed(() => [{ path: 'column', type: 'string' as const, label: 'Columna' }]),
          saved: computed(() => []),
        })
        return () => h(ChooseFields, { steps, number: '1', agents, actions: [] })
      },
    })
    inner = mount(Host)
    return { w: inner, choose: () => inner?.findComponent(ChooseFields) }
  }

  it('el último camino sin condición es «Si no» y no lleva condición', () => {
    const { w } = render([
      { action: 'a', when: [{ field: 'column', op: 'eq', value: 'Build' }] },
      { action: 'b' },
    ])
    const paths = w.findAll('[data-test="path"]')
    expect(paths[0]?.text()).toContain('Camino 1')
    expect(paths[1]?.text()).toContain('Si no')
    expect(paths[1]?.find('select[aria-label="Campo"]').exists()).toBe(false)
    expect(paths[0]?.find('select[aria-label="Campo"]').exists()).toBe(true)
  })

  it('+ Camino entra antes de «Si no», con una condición por llenar', async () => {
    const { w, choose } = render([{ action: 'a', when: [] }, { action: 'b' }])
    await w
      .findAll('button')
      .find((b) => b.text() === '+ Camino')
      ?.trigger('click')
    const steps = choose()?.emitted('update')?.[0]?.[0] as Record<string, unknown>[]
    expect(steps).toEqual([{ action: 'a', when: [] }, { action: '', when: [] }, { action: 'b' }])
  })

  it('editar el paso de un camino conserva su condición', async () => {
    const when = [{ field: 'column', op: 'eq', value: 'Build' }]
    const { w, choose } = render([{ emit: 'x', when }, { action: 'b' }])
    await w.findAll('input[placeholder="pedido.listo"]')[0]?.setValue('y')
    const steps = choose()?.emitted('update')?.[0]?.[0] as Record<string, unknown>[]
    expect(steps[0]).toEqual({ emit: 'y', when })
  })

  it('con dos caminos no se quita ninguno', () => {
    const { w } = render([{ action: 'a', when: [] }, { action: 'b' }])
    expect(w.get('button[aria-label="Quitar Si no"]').attributes('disabled')).toBeDefined()
  })
})
