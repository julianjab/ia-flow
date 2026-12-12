import type { CanvasEmit, CanvasStep } from '@ia-flow/shared'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import EmitsPicker from '../EmitsPicker.vue'

const STEPS: CanvasStep[] = [
  { kind: 'emit', type: 'acme.lead.seen' },
  {
    kind: 'agent',
    prompt: 'Clasifica',
    exits: [
      { name: 'calificado', when: '', steps: [{ kind: 'emit', type: 'acme.lead.qualified' }] },
    ],
  },
]
const DECLARED: CanvasEmit[] = [{ type: 'acme.lead.seen', fields: [] }]

async function open(modelValue: CanvasEmit[] = DECLARED) {
  const w = mount(EmitsPicker, { props: { modelValue, steps: STEPS } })
  await w.get('[data-test="emits-open"]').trigger('click')
  return w
}
const last = (w: Awaited<ReturnType<typeof open>>) =>
  w.emitted('update:modelValue')?.at(-1)?.[0] as CanvasEmit[]

describe('EmitsPicker', () => {
  it('plegado dice lo declarado y cuántos se emiten sin declarar', async () => {
    const w = await open()
    expect(w.get('[data-test="emits-summary"]').text()).toBe('acme.lead.seen')
    expect(w.get('[data-test="emits-open"]').text()).toContain('1 sin declarar')
  })

  it('sugiere un tipo emitido dentro de una salida del agente, y «declarar» lo suma', async () => {
    const w = await open()
    const pending = w.get('[data-test="emits-pending"]').text()
    expect(pending).toContain('acme.lead.qualified')
    expect(pending).not.toContain('acme.lead.seen')
    await w.get('[data-test="emits-declare-acme.lead.qualified"]').trigger('click')
    expect(last(w)).toEqual([...DECLARED, { type: 'acme.lead.qualified', fields: [] }])
  })

  it('un campo nuevo nace string y se le pone ruta', async () => {
    const w = await open()
    await w.get('[data-test="emits-0-add-field"]').trigger('click')
    expect(last(w)).toEqual([{ type: 'acme.lead.seen', fields: [{ path: '', type: 'string' }] }])
    await w.setProps({ modelValue: last(w) })
    const path = w.get('[data-test="emits-0-field-0"] input')
    await path.setValue('lead.id')
    await path.trigger('change')
    expect(last(w)[0]?.fields).toEqual([{ path: 'lead.id', type: 'string' }])
  })

  it('sin nada declarado lo dice', async () => {
    const w = mount(EmitsPicker, { props: { modelValue: [], steps: [] } })
    expect(w.get('[data-test="emits-summary"]').text()).toBe('nada declarado')
  })
})
