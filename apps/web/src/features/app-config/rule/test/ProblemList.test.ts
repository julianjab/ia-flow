import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ProblemList from '../ProblemList.vue'

const problem = (path: string, kind = 'flows') => ({
  ref: { kind: kind as 'flows', id: 'review' },
  path,
  message: 'inválido',
  severity: 'error' as const,
})

describe('ProblemList', () => {
  it('«Ir al paso» con la ruta como la ubica el runner (do[n]) y con puntos (do.n)', async () => {
    const w = mount(ProblemList, {
      props: { problems: [problem('do[2].choose[0].action'), problem('do.0.agent')] },
    })
    const buttons = w.findAll('button')
    expect(buttons).toHaveLength(2)
    await buttons[0]?.trigger('click')
    await buttons[1]?.trigger('click')
    expect(w.emitted('go')).toEqual([['paso-3'], ['paso-1']])
  })

  it('sin paso (o de otro bloque) no ofrece «Ir al paso»', () => {
    const w = mount(ProblemList, {
      props: { problems: [problem('on'), problem('do[0]', 'agents')] },
    })
    expect(w.findAll('button')).toHaveLength(0)
    expect(w.text()).toContain('agents/review')
  })
})
