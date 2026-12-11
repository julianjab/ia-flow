import { TASK_EVENTS } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import {
  ALSO_ON,
  conditionText,
  fieldsFor,
  moreTriggers,
  opsFor,
  parseValue,
  triggerOptions,
} from '../fields'

describe('fields', () => {
  it('offers one option per trigger of the event catalog, CI once', () => {
    const options = triggerOptions([])
    expect(options.map((o) => o.trigger)).toEqual([
      ...new Set(TASK_EVENTS.map((event) => event.trigger)),
    ])
    expect(options.find((o) => o.trigger === 'ci')?.label).toBe('Termina el CI')
  })

  it('turns off the triggers whose signal the organization did not turn on', () => {
    const off = triggerOptions([])
      .filter((o) => o.off)
      .map((o) => o.trigger)
    expect(off).toContain('unblocked')
    expect(off).not.toContain('comment')
    const on = triggerOptions(['unblockDependents'])
    expect(on.find((o) => o.trigger === 'unblocked')?.off).toBe(false)
  })

  it('keeps arrive and the basic ones out of «Más eventos»', () => {
    const more = moreTriggers([]).map((o) => o.trigger)
    expect(more).not.toContain('arrive')
    for (const also of ALSO_ON) expect(more).not.toContain(also.trigger)
    expect(more).toContain('pull_request')
  })

  it('asks only for the fields its triggers bring, plus the ones of every task', () => {
    const ci = fieldsFor(['ci'], []).map((f) => f.path)
    expect(ci).toContain('conclusion')
    expect(ci).toContain('item.labels')
    expect(ci).not.toContain('body')
    const conclusion = fieldsFor(['ci'], []).find((f) => f.path === 'conclusion')
    expect(conclusion?.values).toContain('failure')
  })

  it('says which trigger brings a field that not all of them do', () => {
    const body = fieldsFor(['arrive', 'comment'], []).find((f) => f.path === 'body')
    expect(body?.only).toEqual(['Un comentario'])
    const labels = fieldsFor(['arrive', 'comment'], []).find((f) => f.path === 'item.labels')
    expect(labels?.only).toBeUndefined()
  })

  it('greys out a field that depends on an unset signal', () => {
    const refined = fieldsFor(['arrive'], []).find((f) => f.path === 'item.blockersRefined')
    expect(refined?.off).toBe(true)
    const on = fieldsFor(['arrive'], ['refinedStatuses']).find(
      (f) => f.path === 'item.blockersRefined',
    )
    expect(on?.off).toBe(false)
  })

  it('types what a person writes by the field and the operator', () => {
    const fields = fieldsFor(['arrive'], [])
    const number = fields.find((f) => f.path === 'number')
    expect(parseValue(number, 'eq', '42')).toBe(42)
    expect(parseValue(undefined, 'in', 'a, b ,')).toEqual(['a', 'b'])
    expect(
      parseValue(
        fields.find((f) => f.path === 'item.blocked'),
        'eq',
        'false',
      ),
    ).toBe(false)
    expect(opsFor(fields.find((f) => f.path === 'item.labels'))).toContain('contains')
    expect(opsFor(number)).toContain('gt')
  })

  it('reads a condition with groups in one line', () => {
    const fields = fieldsFor(['arrive'], [])
    expect(
      conditionText(
        {
          any: [
            { field: 'task_type', op: 'eq', value: 'feature' },
            { field: 'item.labels', op: 'contains', value: 'needs-plan' },
          ],
        },
        fields,
      ),
    ).toBe('(Tipo de tarea es feature o Labels contiene needs-plan)')
  })
})
