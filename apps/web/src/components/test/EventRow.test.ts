import type { EventLogEntry } from '@ia-flow/shared'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import EventRow from '../EventRow.vue'

const entry = (outcome: EventLogEntry['outcome']): EventLogEntry => ({
  id: 'e1',
  type: 'github.issue_comment',
  occurred_at: '2026-12-12T00:00:00.000Z',
  depth: 0,
  summary: {},
  outcome,
  decisions: [],
})

describe('EventRow', () => {
  it('un duplicado lleva su chip y dice por qué no corrió nada', () => {
    const chip = mount(EventRow, { props: { event: entry('duplicate') } }).get('.er__outcome')
    expect(chip.attributes('data-outcome')).toBe('duplicate')
    expect(chip.attributes('title')).toContain('ya se había despachado')
  })

  it('los demás resultados no llevan explicación', () => {
    const chip = mount(EventRow, { props: { event: entry('dispatched') } }).get('.er__outcome')
    expect(chip.attributes('title')).toBeUndefined()
  })
})
