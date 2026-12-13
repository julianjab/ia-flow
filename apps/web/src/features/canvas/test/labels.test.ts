import type { CatalogAction } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import {
  actionOptions,
  conditionFields,
  decisionText,
  eventOptions,
  eventStatus,
  exampleAt,
  keyField,
  keyFromField,
  keyText,
  limitsText,
  paramFields,
  pipelineLimitsText,
  templateFields,
  versionText,
  whenText,
} from '../labels'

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

  it('los eventos: los crudos que llegaron, después los declarados y al final los de una task', () => {
    const options = eventOptions([
      { type: 'check_suite', label: 'Termina el CI', origins: ['declared'], samples: 0 },
      { type: 'github.issues', origins: ['known'], samples: 0 },
      { type: 'github.issue_comment', label: 'Comentario', origins: ['seen', 'known'], samples: 3 },
    ])
    expect(options.map((o) => [o.value, o.group])).toEqual([
      ['github.issue_comment', 'Llegaron a este runner'],
      ['github.issues', 'GitHub y Slack'],
      ['check_suite', 'De una task: requieren resolve_task y un board'],
    ])
    expect(options[0]).toMatchObject({ keep: 'Comentario', rest: 'llegó · declarado · 3 muestras' })
    expect(options[2]?.rest).toBe('de una task · sin muestras')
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

  it('el estado del evento en una línea', () => {
    const type = { type: 'github.issue_comment', origins: ['seen' as const], samples: 3 }
    const inferred = { type: type.type, source: 'inferred' as const, samples: 3, fields: [] }
    expect(eventStatus(undefined, null, 0, false)).toBe(
      'De él salen los campos y la prueba en seco.',
    )
    expect(eventStatus(type, null, 0, true)).toBe('Leyendo sus campos…')
    expect(eventStatus(type, inferred, 3, false)).toBe(
      'Campos de 3 muestras · prueba en seco con 3',
    )
    expect(eventStatus(type, { ...inferred, source: 'declared', samples: 0 }, 0, false)).toBe(
      'Campos declarados · sin muestras para probar',
    )
    expect(eventStatus(type, { ...inferred, source: 'none', samples: 0 }, 0, false)).toBe(
      'Todavía no llegó: sin campos, la ruta se escribe',
    )
    const v2 = { version: 2, since: 't', added: ['pais'], removed: [] }
    expect(eventStatus(type, { ...inferred, version: v2 }, 3, false)).toBe(
      'Campos de 3 muestras · v2 · +pais · prueba en seco con 3',
    )
  })

  it('la versión del esquema: v1 sola, las tres primeras rutas y el resto contado', () => {
    expect(versionText({ version: 1, since: 't', added: ['a', 'b'], removed: [] })).toBe('v1')
    expect(versionText({ version: 3, since: 't', added: ['a', 'b'], removed: ['c', 'd'] })).toBe(
      'v3 · +a +b −c y 1 más',
    )
  })

  it('un campo dice si a veces no viene o si vino con tipos distintos', () => {
    const fields = conditionFields([
      { path: 'pais', type: 'string', optional: true },
      { path: 'lead_id', type: 'mixed', optional: true },
      { path: 'score', type: 'number' },
    ])
    expect(fields.map((f) => f.note)).toEqual([
      ' — a veces no viene',
      ' — a veces no viene, tipo mixto',
      undefined,
    ])
  })

  it('un when como se lee', () => {
    expect(
      whenText([
        { field: 'actor', op: 'neq', value: '{{runner.bot}}' },
        {
          any: [
            { field: 'action', op: 'eq', value: 'created' },
            { field: 'label', op: 'in', value: ['a', 'b'] },
          ],
        },
        { field: 'issue.pull_request', op: 'exists' },
      ]),
    ).toBe(
      'actor no es {{runner.bot}} y (action es created o label es uno de a, b) y issue.pull_request viene',
    )
  })
})

describe('topes', () => {
  it('limitsText los dice en una línea, o «sin tope»', () => {
    expect(limitsText(undefined)).toBe('sin tope')
    expect(limitsText({ max_depth: 0, max_cost_per_origin: 5 })).toBe(
      'profundidad 0 · US$ 5 por origin',
    )
  })

  it('pipelineLimitsText: los propios pisan a los de la org, clave por clave', () => {
    expect(pipelineLimitsText(undefined, {})).toBe('los de la org: sin tope')
    expect(pipelineLimitsText({ max_depth: 3 }, { max_depth: 1, max_cost_per_origin: 2 })).toBe(
      'propios: profundidad 3 · US$ 2 por origin',
    )
  })

  it('decisionText nombra la pipeline y dice por qué no corrió', () => {
    const names = new Map([['canvas-a', '«A»']])
    expect(decisionText({ pipeline_id: 'canvas-a', verdict: 'ran' }, names)).toBe('«A»: corrió')
    expect(
      decisionText({ pipeline_id: 'x', verdict: 'mismatch', reason: 'tipo repetido' }, names),
    ).toBe('x: no corrió · tipo repetido')
    expect(decisionText({ pipeline_id: 'x', verdict: 'lost_to_exclusive' }, names)).toBe(
      'x: ganó otra',
    )
    expect(
      decisionText(
        { pipeline_id: 'canvas-a', verdict: 'exhausted', reason: 'agotó su tope de 1 corrida' },
        names,
      ),
    ).toBe('«A»: tope · agotó su tope de 1 corrida')
  })

  it('decisionText de una corrida con notas dice lo que dejó dicho', () => {
    const names = new Map([['canvas-a', '«A»']])
    expect(
      decisionText(
        {
          pipeline_id: 'canvas-a',
          verdict: 'ran',
          notes: [
            { kind: 'log', text: 'hola' },
            { kind: 'ignored', text: 'ignorado por ok' },
          ],
        },
        names,
      ),
    ).toBe('«A»: log: hola · ignorado por ok')
  })
})

describe('clave', () => {
  it('un campo va y vuelve como {{campo}}; una plantilla compuesta, tal cual', () => {
    expect(keyFromField('issue.number')).toBe('{{issue.number}}')
    expect(keyField('{{issue.number}}')).toBe('issue.number')
    expect(keyFromField('lead-{{id}}')).toBe('lead-{{id}}')
    expect(keyField('lead-{{id}}')).toBe('lead-{{id}}')
    expect(keyFromField('  ')).toBeUndefined()
    expect(keyField(undefined)).toBe('')
  })

  it('plegada: el campo y cuántas veces', () => {
    expect(keyText(undefined, undefined)).toBe('ninguna')
    expect(keyText('{{lead_id}}', undefined)).toBe('lead_id · sin tope')
    expect(keyText('{{lead_id}}', { max: 1, on_exhausted: [] })).toBe('lead_id · 1 vez')
    expect(keyText('{{lead_id}}', { max: 3, on_exhausted: [] })).toBe('lead_id · 3 veces')
  })
})

describe('paramFields', () => {
  it('ofrece cada parámetro con nombre como {{params.nombre}}, con su etiqueta y tipo', () => {
    expect(
      paramFields([
        { name: 'paises', label: 'Países', type: 'list', default: ['CO'] },
        { name: ' tope ', label: '', type: 'number' },
        { name: '', label: 'A medio escribir', type: 'text' },
      ]),
    ).toEqual([
      { path: 'params.paises', type: 'lista', hint: 'Países · parámetro' },
      { path: 'params.tope', type: 'número', hint: 'parámetro' },
    ])
  })
})
