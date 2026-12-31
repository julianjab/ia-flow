import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import DoBlock from '../DoBlock.vue'

const actions = [
  {
    id: 'comment',
    description: 'Comenta en el issue',
    input: { type: 'object', properties: { body: { type: 'string' } }, required: ['body'] },
  },
]

function render(steps: Record<string, unknown>[], outcomes?: Record<string, unknown>) {
  return mount(DoBlock, {
    props: {
      steps,
      outcomes,
      agents: ['reviewer'],
      actions,
      exits: { reviewer: ['approved', 'changes'] },
    },
  })
}

const pick = async (w: ReturnType<typeof render>, label: string, index = 0) => {
  await w
    .findAll('button')
    .filter((b) => b.text() === '+ Paso')
    [index]?.trigger('click')
  await w
    .findAll('.palette__name')
    .find((n) => n.text() === label)
    ?.trigger('click')
}

describe('DoBlock', () => {
  it('pide las salidas de los agentes que usa', () => {
    const w = render([{ agent: 'reviewer' }])
    expect(w.emitted('need-exits')).toEqual([['reviewer']])
  })

  it('agrega un paso del menú «+ Paso»', async () => {
    const w = render([])
    await pick(w, 'Acción')
    expect(w.emitted('update-steps')).toEqual([[[{ action: '' }]]])
  })

  it('una acción muestra los campos de su input y los escribe en with', async () => {
    const w = render([{ action: 'comment' }])
    await w.get('textarea').setValue('Listo {{task.number}}')
    expect(w.emitted('update-steps')?.at(-1)).toEqual([
      [{ action: 'comment', with: { body: 'Listo {{task.number}}' } }],
    ])
  })

  it('cada salida del agente: «Por defecto» o su cadena, y agregarle un paso la reclama', async () => {
    const w = render([{ agent: 'reviewer' }], {
      approved: { action: 'comment', with: { body: 'ok' } },
    })
    const rows = w.findAll('[data-test="exit"]')
    expect(rows[0]?.text()).toContain('approved')
    expect(rows[0]?.text()).toContain('1.1 · Acción')
    expect(rows[1]?.text()).toContain('Por defecto')
    await pick(w, 'Avisar', 1)
    expect(w.emitted('update-outcomes')?.at(-1)).toEqual([
      { approved: { action: 'comment', with: { body: 'ok' } }, changes: { emit: '' } },
    ])
  })

  it('quitar el último paso de una salida vuelve a «Por defecto»', async () => {
    const w = render([{ agent: 'reviewer' }], { approved: { action: 'comment' } })
    await w.get('button[aria-label="Quitar el paso 1.1"]').trigger('click')
    expect(w.emitted('update-outcomes')?.at(-1)).toEqual([undefined])
  })
})
