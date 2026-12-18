import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { type GroupNode, NOT_ECHO } from '../../model/conditions'
import ConditionGroup from '../ConditionGroup.vue'

const fields = [
  { path: 'column', type: 'string' as const, label: 'Columna' },
  { path: 'author', type: 'string' as const },
]

const root = (items: GroupNode['items']): GroupNode => ({
  kind: 'group',
  mode: 'all',
  negate: false,
  items,
})

function render(node: GroupNode, saved: string[] = ['owned']) {
  return mount(ConditionGroup, { props: { node, fields, saved } })
}

const last = <T>(w: { emitted: (e: string) => unknown[][] | undefined }, event: string) =>
  (w.emitted(event)?.at(-1) ?? [])[0] as T

describe('ConditionGroup', () => {
  it('agrega condiciones, grupos y guardadas', async () => {
    const w = render(root([]))
    const button = (label: string) => w.findAll('button').find((b) => b.text() === label)
    await button('+ Condición')?.trigger('click')
    expect(last<GroupNode>(w, 'update').items).toEqual([
      { kind: 'leaf', field: '', op: 'eq', values: [] },
    ])
    await button('+ Grupo')?.trigger('click')
    expect(last<GroupNode>(w, 'update').items).toEqual([
      { kind: 'group', mode: 'all', negate: false, items: [] },
    ])
    await button('+ Guardada')?.trigger('click')
    expect(last<GroupNode>(w, 'update').items).toEqual([
      { kind: 'ref', id: 'owned', negate: false },
    ])
  })

  it('sin guardadas, «+ Guardada» queda deshabilitado', () => {
    const w = render(root([]), [])
    const saved = w.findAll('button').find((b) => b.text() === '+ Guardada')
    expect(saved?.attributes('disabled')).toBeDefined()
  })

  it('cambia Todas/Alguna y No', async () => {
    const w = render(root([]))
    await w.findAll('[role="radio"]')[1]?.trigger('click')
    expect(last<GroupNode>(w, 'update').mode).toBe('any')
    await w.get('[role="switch"]').trigger('click')
    expect(last<GroupNode>(w, 'update').negate).toBe(true)
  })

  it('edita una condición: campo, comparación y valores', async () => {
    const w = render(root([{ kind: 'leaf', field: '', op: 'eq', values: [] }]))
    await w.get('select[aria-label="Campo"]').setValue('column')
    expect(last<GroupNode>(w, 'update').items[0]).toMatchObject({ field: 'column' })
    await w.get('select[aria-label="Comparación"]').setValue('exists')
    expect(last<GroupNode>(w, 'update').items[0]).toMatchObject({ op: 'exists' })
  })

  it('quitar «No es eco» avisa', async () => {
    const w = render(root([NOT_ECHO]))
    expect(w.find('[data-test="not-echo"]').exists()).toBe(true)
    await w.get('button[aria-label="Quitar la condición"]').trigger('click')
    expect(w.emitted('remove-echo')).toHaveLength(1)
    expect(last<GroupNode>(w, 'update').items).toEqual([])
  })

  it('lo que no sabe dibujar se ve por dentro', () => {
    const w = render(root([{ kind: 'raw', row: { field: 'a', op: 'eq', valueFrom: 'b' } }]))
    expect(w.text()).toContain('se guarda tal cual')
    expect(w.text()).toContain('Ver por dentro')
  })
})
