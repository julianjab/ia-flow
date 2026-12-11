import { describe, expect, it } from 'bun:test'
import { effectSteps, readEffects } from './effects.js'

describe('readEffects / effectSteps', () => {
  it('un update_issue son varios efectos, y vuelven a ser uno', () => {
    const step = {
      action: 'update_issue',
      with: {
        status: 'Plan',
        addLabels: ['x'],
        fields: { Kind: 'Bug' },
        state: 'closed',
      },
    }

    const { effects, manual } = readEffects(step)
    expect(manual).toEqual([])
    expect(effects).toEqual([
      { kind: 'move', column: 'Plan' },
      { kind: 'labels', add: ['x'], remove: [] },
      { kind: 'field', field: 'Kind', value: 'Bug' },
      { kind: 'close' },
    ])
    expect(effectSteps(effects)).toEqual([step])
  })

  it('entregar PR: publicar, asegurar el PR y esperar el CI', () => {
    const steps = effectSteps([{ kind: 'deliver_pr', then: 'Review', timeout: '30m' }])

    expect(steps.map((step) => (typeof step === 'string' ? step : Object.keys(step)[0]))).toEqual([
      'action',
      'action',
      'pause',
    ])
    expect(readEffects(steps)).toEqual({
      effects: [{ kind: 'deliver_pr', then: 'Review', timeout: '30m' }],
      manual: [],
    })
  })

  it('un agente, slack y nada; «nada» es end y sin `to` no hay efectos', () => {
    const effects = readEffects([
      { agent: 'asker' },
      { action: 'slack_post_message', with: { text: 'hola' } },
      'end',
    ]).effects

    expect(effects).toEqual([
      { kind: 'agent', agent: 'asker' },
      { kind: 'slack', with: { text: 'hola' } },
      { kind: 'nothing' },
    ])
    expect(effectSteps([{ kind: 'nothing' }])).toEqual(['end'])
    expect(effectSteps([])).toEqual([])
    expect(effectSteps([{ kind: 'labels', add: [], remove: [] }])).toEqual([])
    expect(readEffects('end').effects).toEqual([{ kind: 'nothing' }])
    expect(readEffects(undefined).effects).toEqual([])
  })

  it('dice por qué no es básico', () => {
    expect(
      readEffects([
        { action: 'update_issue', with: { state: 'open' } },
        { action: 'post_notice' },
        { pause: 'wait-ci' },
        { action: 'update_issue', when: [], with: { status: 'X' } },
      ]).manual,
    ).toEqual([
      'update_issue con state open',
      'corre post_notice',
      'un paso pause',
      'un efecto con condición',
    ])
  })
})
