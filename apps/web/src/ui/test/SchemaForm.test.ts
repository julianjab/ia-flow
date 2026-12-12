import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SchemaForm from '../SchemaForm.vue'

const SCHEMA = {
  type: 'object',
  required: ['body'],
  properties: {
    body: { type: 'string', title: 'Texto', description: 'Lo que se comenta.' },
    count: { type: 'integer', default: 3 },
    draft: { type: 'boolean', title: 'Borrador' },
    state: { type: 'string', enum: ['open', 'closed'] },
    labels: { type: 'array', items: { type: 'string' } },
    extra: { type: 'object' },
  },
}

function render(modelValue: Record<string, unknown> = {}) {
  return mount(SchemaForm, {
    props: {
      schema: SCHEMA,
      modelValue,
      fields: [
        { path: 'comment.body', type: 'string', hint: 'ej. /ping' },
        { path: 'issue.number', type: 'number' },
      ],
    },
  })
}
const last = (w: ReturnType<typeof render>) =>
  w.emitted('update:modelValue')?.at(-1)?.[0] as Record<string, unknown>

describe('SchemaForm', () => {
  it('arma un control por tipo, con su label y su hint', () => {
    const w = render()
    expect(w.get('[data-test="schema-body"] label').text()).toContain('Texto')
    expect(w.get('[data-test="schema-body"]').text()).toContain('Lo que se comenta.')
    expect(w.find('[data-test="schema-body"] input').exists()).toBe(true)
    expect(w.get('[data-test="schema-count"] input').attributes('type')).toBe('number')
    expect(w.get('[data-test="schema-count"] input').attributes('placeholder')).toBe('3')
    expect(w.get('[data-test="schema-draft"] input').attributes('type')).toBe('checkbox')
    expect(w.get('[data-test="schema-state"] [data-test="combobox"]').text()).toContain(
      'sin elegir',
    )
    expect(w.find('[data-test="add-labels"]').exists()).toBe(true)
    expect(w.get('[data-test="schema-extra"]').text()).toContain('todavía no se edita')
  })

  it('emite el texto, el número, el sí/no y el enum', async () => {
    const w = render({ body: 'hola' })
    await w.get('[data-test="schema-body"] input').setValue('chau')
    expect(last(w)).toEqual({ body: 'chau' })
    await w.get('[data-test="schema-count"] input').setValue('7')
    expect(last(w)).toEqual({ body: 'hola', count: 7 })
    await w.get('[data-test="schema-draft"] input').setValue(true)
    expect(last(w)).toEqual({ body: 'hola', draft: true })
    await w.get('[data-test="schema-state"] [data-test="combobox"]').trigger('click')
    expect(w.findAll('[data-test="schema-state"] .cb__title').map((o) => o.text())).toEqual([
      '— sin elegir —',
      'open',
      'closed',
    ])
    await w.get('[data-test="schema-state"] [data-test="option-closed"]').trigger('click')
    expect(last(w)).toEqual({ body: 'hola', state: 'closed' })
  })

  it('un texto vacío sale del objeto', async () => {
    const w = render({ body: 'hola', state: 'open' })
    await w.get('[data-test="schema-body"] input').setValue('')
    expect(last(w)).toEqual({ state: 'open' })
  })

  it('la lista de textos agrega, edita y quita', async () => {
    const w = render({ labels: ['bug'] })
    await w.get('[data-test="add-labels"]').trigger('click')
    expect(last(w)).toEqual({ labels: ['bug', ''] })
    await w.get('[data-test="schema-labels"] input').setValue('fix')
    expect(last(w)).toEqual({ labels: ['fix'] })
    await w.get('[data-test="schema-labels"] .ff-drop').trigger('click')
    expect(last(w)).toEqual({})
  })

  it('un texto con `{{` ofrece los campos del evento y completa la plantilla', async () => {
    const w = render({ body: 'Hola {{com' })
    const input = w.get('[data-test="schema-body"] input')
    const el = input.element as HTMLInputElement
    el.setSelectionRange(el.value.length, el.value.length)
    await input.trigger('keyup')
    const suggested = w.findAll('[data-test^="template-"]')
    expect(suggested.map((b) => b.attributes('data-test'))).toEqual(['template-comment.body'])
    expect(suggested[0]?.text()).toContain('string')
    expect(suggested[0]?.text()).toContain('ej. /ping')
    await w.get('[data-test="template-comment.body"]').trigger('click')
    expect(last(w)).toEqual({ body: 'Hola {{comment.body}}' })
  })
})
