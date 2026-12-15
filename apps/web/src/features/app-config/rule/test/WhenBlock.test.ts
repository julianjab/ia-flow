import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import WhenBlock from '../WhenBlock.vue'

const events = [
  {
    type: 'task.column',
    origin: 'task' as const,
    label: 'Llega a la columna',
    phrase: 'Cuando la tarea llega a una columna',
    fields: [{ path: 'column', type: 'string' as const, label: 'Columna' }],
    open: false,
    samples_count: 1,
  },
  {
    type: 'agent.reviewer.approved',
    origin: 'engine' as const,
    label: 'reviewer aprobó',
    phrase: '',
    fields: [],
    open: false,
    samples_count: 0,
  },
]
const samples = {
  'task.column': [
    { type: 'task.column', recorded_at: new Date().toISOString(), payload: { column: 'Review' } },
  ],
}

describe('WhenBlock', () => {
  it('agrupa los avisos y pide las muestras del primero', () => {
    const w = mount(WhenBlock, { props: { on: ['task.column'], events, samples } })
    expect(w.findAll('optgroup').map((g) => g.attributes('label'))).toEqual(['Tarea', 'Agentes'])
    expect(w.emitted('need-samples')).toEqual([['task.column']])
    expect(w.text()).toContain('Datos del aviso')
    expect(w.get('.when__v').text()).toBe('Review')
  })

  it('agrega, cambia y quita avisos', async () => {
    const w = mount(WhenBlock, { props: { on: ['task.column'], events, samples } })
    await w
      .findAll('button')
      .find((b) => b.text() === '+ Aviso')
      ?.trigger('click')
    expect(w.emitted('update')?.at(-1)).toEqual([['task.column', '']])
    await w.get('select').setValue('agent.reviewer.approved')
    expect(w.emitted('update')?.at(-1)).toEqual([['agent.reviewer.approved']])
    await w.get('button[aria-label="Quitar Llega a la columna"]').trigger('click')
    expect(w.emitted('update')?.at(-1)).toEqual([[]])
  })

  it('sin muestras lo dice y no dibuja datos vacíos', () => {
    const w = mount(WhenBlock, { props: { on: ['task.column'], events, samples: {} } })
    expect(w.text()).toContain('Todavía no llegó un aviso de este tipo.')
    expect(w.find('.when__fields').exists()).toBe(false)
  })

  it('una etiqueta que llevan dos datos se nombra con la ruta de cada uno', () => {
    const twin = [
      {
        ...events[0],
        fields: [
          { path: 'repo', type: 'string' as const, label: 'Repo de la task' },
          { path: 'task.repo', type: 'string' as const, label: 'Repo de la task' },
          { path: 'column', type: 'string' as const, label: 'Columna' },
        ],
      },
    ]
    const w = mount(WhenBlock, {
      props: { on: ['task.column'], events: twin as typeof events, samples },
    })
    expect(w.findAll('.when__k').map((k) => k.text())).toEqual(['repo', 'task.repo', 'Columna'])
  })
})
