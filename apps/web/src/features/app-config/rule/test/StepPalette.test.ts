import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { computed, defineComponent, h } from 'vue'
import { provideSavedSteps } from '../../blocks/savedSteps'
import DoBlock from '../DoBlock.vue'
import StepPalette from '../StepPalette.vue'

const saved = { steps: [{ action: 'comment', with: { body: '@{{task.owner}} ¿seguimos?' } }] }

/** Monta `child` con unos pasos guardados provistos, como lo hace la pantalla de una regla. */
function withSaved(
  child: ReturnType<typeof defineComponent>,
  props: Record<string, unknown>,
  copy = true,
) {
  const Host = defineComponent({
    setup() {
      provideSavedSteps({
        list: computed(() => [{ id: 'ask-owner', name: 'Pedir decisión' }]),
        copy: async () => (copy ? structuredClone(saved.steps) : null),
      })
      return () => h(child, props)
    },
  })
  return mount(Host)
}

describe('StepPalette', () => {
  it('sin pasos guardados provistos, sólo los tipos', async () => {
    const w = mount(StepPalette)
    await w.get('button').trigger('click')
    expect(w.find('[data-test="saved-steps"]').exists()).toBe(false)
  })

  it('con pasos guardados, los lista e inserta una copia', async () => {
    const w = withSaved(StepPalette, {})
    await w.get('button').trigger('click')
    const item = w.get('[data-test="saved-steps"]')
    expect(item.text()).toContain('Pedir decisión')
    await item.trigger('click')
    await flushPromises()
    const [[steps]] = w.findComponent(StepPalette).emitted('insert') as [[unknown[]]]
    expect(steps).toEqual(saved.steps)
    expect(steps[0]).not.toBe(saved.steps[0])
  })

  it('si no se pueden leer, lo dice y no inserta', async () => {
    const w = withSaved(StepPalette, {}, false)
    await w.get('button').trigger('click')
    await w.get('[data-test="saved-steps"]').trigger('click')
    await flushPromises()
    expect(w.findComponent(StepPalette).emitted('insert')).toBeUndefined()
    expect(w.text()).toContain('No se pudieron leer los pasos guardados.')
  })

  it('en Haz, la copia va al final de los pasos de la regla', async () => {
    const w = withSaved(DoBlock, {
      steps: [{ agent: 'reviewer' }],
      outcomes: undefined,
      agents: [],
      actions: [],
      exits: {},
    })
    const palettes = w.findAll('.palette__open')
    await palettes.at(-1)?.trigger('click')
    await w.get('[data-test="saved-steps"]').trigger('click')
    await flushPromises()
    expect(w.findComponent(DoBlock).emitted('update-steps')?.at(-1)).toEqual([
      [{ agent: 'reviewer' }, ...saved.steps],
    ])
  })
})
