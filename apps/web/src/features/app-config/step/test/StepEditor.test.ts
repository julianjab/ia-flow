import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/useServerTarget', () => ({
  serverTarget: () => ({ base: 'https://runner.example' }),
}))

import { useRuleStore } from '../../ruleStore'
import { useAppConfigStore } from '../../store'
import StepEditor from '../StepEditor.vue'

const agentDoc = {
  id: 'implementer',
  prompt: '',
  exits: {
    done: { description: 'Terminó' },
    needs_design: { description: 'Pide diseño', optional: true },
  },
}

function setup() {
  const app = useAppConfigStore()
  app.installations = [
    {
      id: 7,
      account: { login: 'acme', type: 'Organization' },
      can_admin: true,
      runner: { url: null, own: false },
    },
  ]
  app.installationId = 7
  const rules = useRuleStore()
  rules.draft = {
    id: 'build',
    on: ['task.column'],
    do: [{ agent: 'implementer', brief: 'construye' }],
  }
  rules.agentDocs = { implementer: agentDoc }
  rules.exits = { implementer: ['done', 'needs_design'] }
  vi.spyOn(rules, 'loadExits').mockResolvedValue()
  return rules
}

const render = () =>
  mount(StepEditor, {
    props: { index: 0, runsIn: 'acme/web' },
    global: { stubs: { SaveSheet: true } },
  })

beforeEach(() => setActivePinia(createPinia()))

describe('StepEditor', () => {
  it('lista las salidas: las opcionales apagadas en este paso', () => {
    setup()
    const w = render()
    const rows = w.findAll('[data-test="step-exit"]').map((r) => r.text())
    expect(rows[0]).toContain('done')
    expect(rows[1]).toContain('Apagada en este paso')
  })

  it('prender una opcional la nombra en el exits del paso', async () => {
    const rules = setup()
    const w = render()
    await w.findAll('[data-test="step-exit"] [role="switch"]')[1]?.trigger('click')
    expect(rules.draft?.do[0]).toEqual({
      agent: 'implementer',
      brief: 'construye',
      exits: { done: {}, needs_design: {} },
    })
  })

  it('«Volver a fábrica» quita las instrucciones del paso', async () => {
    const rules = setup()
    const w = render()
    await w.get('[data-test="factory"]').trigger('click')
    expect(rules.draft?.do[0]).toEqual({ agent: 'implementer' })
  })

  it('+ Salida cambia el agente y lo avisa; sin descripción no se agrega', async () => {
    setup()
    const w = render()
    await w.get('[data-test="add-exit"]').trigger('click')
    await w.get('[data-test="exit-name"]').setValue('blocked')
    expect(w.get('[data-test="exit-add"]').attributes('disabled')).toBeDefined()
    await w.get('[data-test="exit-description"]').setValue('Le falta algo para seguir.')
    await w.get('[data-test="exit-add"]').trigger('click')
    await flushPromises()
    expect(w.findAll('[data-test="step-exit"]').map((r) => r.text())).toEqual(
      expect.arrayContaining([expect.stringContaining('blocked')]),
    )
    expect(w.text()).toContain('Cambiaste el agente implementer')
    expect(w.get('[data-test="save"]').attributes('disabled')).toBeUndefined()
  })

  it('«Salidas» se titula una sola vez', () => {
    setup()
    const w = render()
    expect(w.findAll('h3, h5').filter((h) => h.text().startsWith('Salidas'))).toHaveLength(1)
  })
})
