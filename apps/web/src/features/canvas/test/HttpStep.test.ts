import type { CanvasStep } from '@ia-flow/shared'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import HttpStep from '../HttpStep.vue'

type Http = Extract<CanvasStep, { kind: 'http' }>
const STEP: Http = { kind: 'http', url: 'https://api.acme.dev/leads', method: 'POST' }

function render(step: Http = STEP, sources = ['acme-eco', 'acme-crm']) {
  return mount(HttpStep, { props: { step, fields: [], sources, idPrefix: 'h', dt: 'step-0' } })
}
const last = (w: ReturnType<typeof render>) => w.emitted('update')?.at(-1)?.[0] as Http

async function pick(w: ReturnType<typeof render>, test: string, title: string) {
  await w.get(`[data-test="${test}"] button`).trigger('click')
  const option = w.findAll('[role="option"]').find((row) => row.text().includes(title))
  await option?.trigger('mousedown')
  await option?.trigger('click')
}

describe('paso http', () => {
  it('firma con la fuente elegida y dice que el secreto no se ve', async () => {
    const w = render()
    expect(w.text()).toContain('el secreto no se muestra aquí')
    await pick(w, 'step-0-sign', 'acme-eco')
    expect(last(w)).toEqual({ ...STEP, sign: { source: 'acme-eco' } })
  })

  it('«Sin firma» quita la firma', async () => {
    const w = render({ ...STEP, sign: { source: 'acme-eco' } })
    await pick(w, 'step-0-sign', 'Sin firma')
    expect(last(w)).toEqual(STEP)
  })

  it('el body se arma de pares clave → valor con {{campo}}', async () => {
    const w = render()
    await w.get('[data-test="step-0-body-add"]').trigger('click')
    await w.get('[data-test="step-0-body-0-key"]').setValue('lead')
    await w.get('[data-test="step-0-body-0-value"] input').setValue('{{lead.id}}')
    expect(last(w)).toEqual({ ...STEP, body: { lead: '{{lead.id}}' } })
  })

  it('cambia el método', async () => {
    const w = render()
    await pick(w, 'step-0-method', 'PUT')
    expect(last(w).method).toBe('PUT')
  })
})
