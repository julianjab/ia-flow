import type { CanvasStep } from '@ia-flow/shared'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import StepList from '../StepList.vue'

const EXIT = { name: 'calificado', when: 'tiene presupuesto', steps: [] }
const AGENT: CanvasStep = { kind: 'agent', prompt: 'Clasifica el lead {{name}}', exits: [EXIT] }

function render(steps: CanvasStep[], providers: string[] = ['claude-cli', 'codex']) {
  return mount(StepList, { props: { steps, actions: [], fields: [], providers } })
}
const last = (w: ReturnType<typeof render>) => w.emitted('update')?.at(-1)?.[0] as CanvasStep[]
const exitsOf = (step: CanvasStep | undefined) => (step?.kind === 'agent' ? step.exits : [])

async function menu(w: ReturnType<typeof render>, test: string): Promise<string[]> {
  await w.get(`[data-test="${test}"] [data-test="more"]`).trigger('click')
  return w
    .get(`[data-test="${test}"]`)
    .findAll('[role="menuitem"]')
    .map((item) => item.text())
}

describe('paso agente', () => {
  it('agregar una salida suma una vacía y conserva las de antes', async () => {
    const w = render([AGENT])
    await w.get('[data-test="step-0-add-exit"]').trigger('click')
    expect(exitsOf(last(w)[0])).toEqual([EXIT, { name: '', when: '', steps: [] }])
  })

  it('ofrece el provider por defecto del runner; elegirlo quita el provider del paso', async () => {
    const w = render([{ ...AGENT, provider: 'codex' } as CanvasStep])
    await w.get('[data-test="step-0-provider"] button').trigger('click')
    const option = w
      .findAll('[role="option"]')
      .find((row) => row.text().includes('Por defecto · claude-cli'))
    expect(option).toBeDefined()
    await option?.trigger('mousedown')
    await option?.trigger('click')
    const step = last(w)[0]
    expect(step?.kind).toBe('agent')
    expect(step && 'provider' in step).toBe(false)
  })

  it('sin providers avisa que el runner no tiene con qué correr agentes', () => {
    const w = render([AGENT], [])
    expect(w.get('[data-test="step-0-no-providers"]').text()).toContain(
      'no tiene con qué correr agentes',
    )
    expect(w.find('[data-test="step-0-provider"]').exists()).toBe(false)
  })

  it('los pasos de una salida no ofrecen otro agente, y uno nuevo nace vacío', async () => {
    const step: CanvasStep = {
      ...AGENT,
      exits: [{ ...EXIT, steps: [{ kind: 'log', text: 'ok' }] }],
    }
    const w = render([step])
    const labels = await menu(w, 'step-0-exit-0-step-0-more')
    expect(labels).toContain('Cambiar a un request HTTP')
    expect(labels).not.toContain('Cambiar a un agente')

    await w.get('[data-test="step-0-exit-0-add-step"]').trigger('click')
    expect(exitsOf(last(w)[0])[0]?.steps).toEqual([
      { kind: 'log', text: 'ok' },
      { kind: 'action', action: '', with: {} },
    ])
  })

  it('la lista de arriba sí ofrece el agente, que nace sin prompt y con una salida', async () => {
    const w = render([{ kind: 'log', text: 'x' }])
    expect(await menu(w, 'step-0-more')).toContain('Cambiar a un agente')
    await w.get('[data-test="more-kind:agent"]').trigger('click')
    expect(last(w)).toEqual([
      { kind: 'agent', prompt: '', exits: [{ name: '', when: '', steps: [] }] },
    ])
  })

  it('un nombre de salida repetido se marca, y la única salida no se quita', () => {
    const w = render([
      {
        kind: 'agent',
        prompt: 'p',
        exits: [
          { name: 'ok', when: '', steps: [] },
          { name: 'ok', when: '', steps: [] },
        ],
      },
    ])
    expect(w.get('[data-test="step-0-exit-1"]').text()).toContain(
      'Ya hay una salida con ese nombre',
    )
    const single = render([AGENT])
    expect(single.get('[data-test="step-0-exit-0-drop"]').attributes('disabled')).toBeDefined()
  })
})
