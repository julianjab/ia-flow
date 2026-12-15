import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/useServerTarget', () => ({
  serverTarget: () => ({ base: 'https://runner.example' }),
}))

import { useRuleStore } from '../../ruleStore'
import SaveSheet from '../SaveSheet.vue'

const before = { id: 'review', name: 'Revisar', on: ['task.column'], do: [{ agent: 'reviewer' }] }

function setup(ok: boolean) {
  const rules = useRuleStore()
  rules.draft = { ...before }
  vi.spyOn(rules, 'check').mockImplementation(async () => ok)
  vi.spyOn(rules, 'save').mockResolvedValue(true)
  return rules
}

async function open(extra: unknown[] = []) {
  const w = mount(SaveSheet, {
    props: { open: false, extra: extra as never },
    attachTo: document.body,
  })
  await w.setProps({ open: true })
  await flushPromises()
  return w
}

beforeEach(() => {
  setActivePinia(createPinia())
  document.body.innerHTML = ''
})

describe('SaveSheet', () => {
  it('al abrir valida, y con problemas no deja activar pero sí guardar sin activar', async () => {
    const rules = setup(false)
    rules.draft = { ...before, name: 'Revisar PR' }
    rules.problems = [
      {
        ref: { kind: 'flows', id: 'review' },
        path: 'do.0.agent',
        message: 'no existe',
        severity: 'error',
      },
    ]
    await open()
    expect(rules.check).toHaveBeenCalledWith([])
    const active = document.body.querySelector('[data-test="save-active"]') as HTMLButtonElement
    const inactive = document.body.querySelector('[data-test="save-inactive"]') as HTMLButtonElement
    expect(active.disabled).toBe(true)
    expect(inactive.disabled).toBe(false)
    expect(document.body.textContent).toContain('Ir al paso')
    inactive.click()
    await flushPromises()
    expect(rules.save).toHaveBeenCalledWith(false, [])
  })

  it('pasa los bloques que van con la regla al validar y al guardar', async () => {
    const rules = setup(true)
    const agent = { kind: 'agents', id: 'reviewer', doc: { id: 'reviewer', prompt: '' } }
    await open([agent])
    expect(rules.check).toHaveBeenCalledWith([{ op: 'put', ...agent }])
    expect(document.body.textContent).toContain('También se guarda agents/reviewer')
    ;(document.body.querySelector('[data-test="save-active"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(rules.save).toHaveBeenCalledWith(true, [agent])
  })

  it('un conflicto muestra la card y «Ver los dos» lee la guardada', async () => {
    const rules = setup(true)
    rules.draft = { ...before, name: 'Mía' }
    rules.conflict = true
    const read = vi.spyOn(rules, 'loadTheirs').mockResolvedValue()
    await open()
    const compare = [...document.body.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Ver los dos',
    )
    compare?.click()
    await flushPromises()
    expect(read).toHaveBeenCalled()
  })
})
