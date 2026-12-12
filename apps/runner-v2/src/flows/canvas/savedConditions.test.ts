import { describe, expect, it } from 'bun:test'
import { canvasPipelineDoc } from './canvasDocs.js'
import { expandUses, NOT_ECHO, SEEDED_CONDITIONS } from './savedConditions.js'

const context = { runner: { bot: 'ia-flow[bot]' } }

describe('expandUses', () => {
  it('«No es eco» se expande con el login del runner: actor ≠ bot O edad > 30, en un grupo', () => {
    expect(expandUses(['not-echo'], SEEDED_CONDITIONS, context)).toEqual([
      {
        any: [
          { field: 'actor', op: 'neq', value: 'ia-flow[bot]' },
          { field: 'edad_escritura_runner', op: 'gt', value: 30 },
        ],
      },
    ])
  })

  it('«No es eco» avisa su límite conocido: lo escrito con gh en bash', () => {
    expect(NOT_ECHO.caveats.join(' ')).toContain('gh en bash')
    expect(NOT_ECHO.proposed).toEqual([])
  })

  it('sin usos, nada', () => {
    expect(expandUses([], SEEDED_CONDITIONS, context)).toEqual([])
  })

  it('un id que no es una condición guardada rompe, diciendo cuál', () => {
    expect(() => expandUses(['otra'], SEEDED_CONDITIONS, context)).toThrow('usa "otra"')
  })

  it('sin el login del runner, «No es eco» no se puede armar', () => {
    expect(() => expandUses(['not-echo'], [NOT_ECHO], { runner: {} })).toThrow('{{runner.bot}}')
  })
})

describe('canvasPipelineDoc', () => {
  it('lo que usa va antes de su when; cada paso es una acción o un emit', () => {
    const doc = canvasPipelineDoc(
      {
        id: 'p1',
        name: 'ping',
        on: 'github.issue_comment',
        uses: ['not-echo'],
        when: [{ field: 'comment.body', op: 'contains', value: '/ping' }],
        steps: [
          { kind: 'action', action: 'comment', with: { body: 'pong' } },
          { kind: 'emit', type: 'acme.pinged' },
        ],
        on_error: [],
        enabled: true,
        created_at: '',
        updated_at: '',
      },
      SEEDED_CONDITIONS,
      context,
    )

    expect(doc).toEqual({
      id: 'canvas-p1',
      name: 'ping',
      on: ['github.issue_comment'],
      enabled: true,
      when: [
        {
          any: [
            { field: 'actor', op: 'neq', value: 'ia-flow[bot]' },
            { field: 'edad_escritura_runner', op: 'gt', value: 30 },
          ],
        },
        { field: 'comment.body', op: 'contains', value: '/ping' },
      ],
      do: [{ action: 'comment', with: { body: 'pong' } }, { emit: 'acme.pinged' }],
    })
  })
})
