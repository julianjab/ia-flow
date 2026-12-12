import { describe, expect, it } from 'vitest'
import { filterOptions, groupOptions, highlight } from '../combobox'

const OPTIONS = [
  {
    value: 'github.issue_comment',
    title: 'github.issue_comment',
    keep: 'Comentario',
    group: 'Llegaron',
  },
  {
    value: 'github.issues',
    title: 'github.issues',
    rest: 'Un issue se abrió o cambió',
    group: 'Conocidos',
  },
  { value: 'slack.message', title: 'slack.message', terms: 'mensaje canal', group: 'Llegaron' },
]

describe('combobox', () => {
  it('filtra por cada palabra, sin tildes, y lo que coincide en el título va primero', () => {
    expect(filterOptions(OPTIONS, '')).toHaveLength(3)
    expect(filterOptions(OPTIONS, 'COMENTARIO').map((o) => o.value)).toEqual([
      'github.issue_comment',
    ])
    expect(filterOptions(OPTIONS, 'canal').map((o) => o.value)).toEqual(['slack.message'])
    expect(filterOptions(OPTIONS, 'issue cambió').map((o) => o.value)).toEqual(['github.issues'])
    expect(filterOptions(OPTIONS, 'abrio').map((o) => o.value)).toEqual(['github.issues'])
    const first = [
      { value: 'b', title: 'otro', rest: 'issue' },
      { value: 'a', title: 'issue' },
    ]
    expect(filterOptions(first, 'issue').map((o) => o.value)).toEqual(['a', 'b'])
  })

  it('agrupa en el orden en que aparece cada grupo', () => {
    expect(groupOptions(OPTIONS).map((g) => [g.name, g.options.map((o) => o.value)])).toEqual([
      ['Llegaron', ['github.issue_comment', 'slack.message']],
      ['Conocidos', ['github.issues']],
    ])
  })

  it('marca la parte del título que coincide', () => {
    expect(highlight('github.issue_comment', 'iss')).toEqual([
      { text: 'github.', hit: false },
      { text: 'iss', hit: true },
      { text: 'ue_comment', hit: false },
    ])
    expect(highlight('github.issues', '')).toEqual([{ text: 'github.issues', hit: false }])
  })
})
