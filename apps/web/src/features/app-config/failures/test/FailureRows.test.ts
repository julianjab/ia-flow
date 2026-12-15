import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { rowsOf } from '../../model/failures'
import FailureRows from '../FailureRows.vue'

const render = (rows = rowsOf([])) =>
  mount(FailureRows, {
    props: { rows, agents: ['refiner', 'reviewer'], actions: [], capped: ['build'] },
  })

const last = (w: ReturnType<typeof render>) =>
  w.emitted('update')?.at(-1)?.[0] as ReturnType<typeof rowsOf>

describe('FailureRows', () => {
  it('las tres filas fijas, con lo que corre si están vacías', () => {
    const w = render()
    const rows = w.findAll('[data-test="failure-row"]').map((r) => r.text())
    expect(rows[0]).toContain('Falla · cualquier agente')
    expect(rows[1]).toContain('Interrumpido · cualquier agente')
    expect(rows[1]).toContain('Terminar.')
    expect(rows[2]).toContain('Tope agotado')
    expect(rows[2]).not.toContain('cualquier agente')
  })

  it('agrega un paso a una fila y elige de qué reglas es el tope', async () => {
    const w = render()
    await w
      .findAll('button')
      .filter((b) => b.text() === '+ Paso')[0]
      ?.trigger('click')
    await w
      .findAll('.palette__name')
      .find((n) => n.text() === 'Acción')
      ?.trigger('click')
    expect(last(w)[0]?.steps).toEqual([{ action: '' }])
    await w
      .findAll('.filter-chip')
      .find((c) => c.text() === 'build')
      ?.trigger('click')
    expect(last(w)[2]?.flows).toEqual(['build'])
  })

  it('+ Excepción suma falla e interrumpido de ese agente, y se quita con ×', async () => {
    const w = render()
    await w.get('select[aria-label="Agente de la excepción"]').setValue('reviewer')
    await w.get('[data-test="add-exception"]').trigger('click')
    const rows = last(w)
    expect(rows.slice(3).map((r) => [r.kind, r.agent])).toEqual([
      ['failed', 'reviewer'],
      ['interrupted', 'reviewer'],
    ])
    const withException = render(rows)
    await withException.get('button[aria-label="Quitar Falla · reviewer"]').trigger('click')
    expect(last(withException).map((r) => [r.kind, r.agent])).toEqual([
      ['failed', null],
      ['interrupted', null],
      ['exhausted', null],
      ['interrupted', 'reviewer'],
    ])
  })
})
