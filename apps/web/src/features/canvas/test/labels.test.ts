import type { CatalogAction } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import { actionOptions, conditionFields, eventOptions, exampleAt, templateFields } from '../labels'

const action = (
  id: string,
  use: CatalogAction['use'],
  writes = true,
  needs: string[] = [],
): CatalogAction => ({
  id,
  description: `hace ${id}`,
  input: {},
  writes,
  use,
  needs,
})

describe('labels', () => {
  it('las acciones de un paso: sin las del agente, las destacadas arriba y las de task al final', () => {
    const options = actionOptions([
      action('add_sub_issue', 'raw', true, ['un issue o PR']),
      action('fs_read', 'agent', false),
      action('rerun_review', 'task'),
      action('slack_post_message', 'raw', true, ['Slack']),
      action('pr_checks', 'raw', false, ['un PR']),
      action('comment', 'raw', true, ['un issue o PR']),
      action('bash_run', 'agent'),
    ])
    expect(options.map((o) => o.value)).toEqual([
      'comment',
      'slack_post_message',
      'add_sub_issue',
      'pr_checks',
      'rerun_review',
    ])
    expect(options[0]).toMatchObject({
      chip: 'escribe',
      keep: 'requiere un issue o PR',
      rest: 'hace comment',
      group: 'Sobre el evento',
    })
    expect(options[3]).toMatchObject({ chip: 'lee', keep: 'requiere un PR' })
    expect(options[4]?.group).toBe('Después de resolve_task')
  })

  it('los eventos: lo que llegó primero, con su nombre y sus muestras abajo', () => {
    const options = eventOptions([
      { type: 'github.issues', origins: ['known'], samples: 0 },
      { type: 'github.issue_comment', label: 'Comentario', origins: ['seen', 'known'], samples: 3 },
    ])
    expect(options.map((o) => o.value)).toEqual(['github.issue_comment', 'github.issues'])
    expect(options[0]).toMatchObject({
      keep: 'Comentario',
      rest: 'llegó · conocido · 3 muestras',
      group: 'Llegaron a este runner',
    })
  })

  it('un campo dice sus valores o un ejemplo de las muestras', () => {
    const samples = [
      { eventId: 'a', recordedAt: '', payload: { comment: { body: null } } },
      { eventId: 'b', recordedAt: '', payload: { comment: { body: '/ping   ahora' } } },
    ]
    expect(exampleAt(samples, 'comment.body')).toBe('/ping ahora')
    expect(exampleAt(samples, 'issue.number')).toBeUndefined()
    const fields = conditionFields(
      [
        { path: 'comment.body', type: 'string' },
        { path: 'action', type: 'string', values: ['created', 'edited'] },
      ],
      samples,
    )
    expect(fields.map((f) => f.hint)).toEqual(['ej. /ping ahora', 'created, edited'])
    expect(
      templateFields(
        [
          { path: 'comment', type: 'object' },
          { path: 'comment.body', type: 'string', label: 'Texto' },
        ],
        samples,
      ),
    ).toEqual([{ path: 'comment.body', type: 'string', hint: 'Texto · ej. /ping ahora' }])
  })
})
