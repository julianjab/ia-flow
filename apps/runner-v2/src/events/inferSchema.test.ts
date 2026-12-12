import { describe, expect, it } from 'bun:test'
import { inferSchema } from './inferSchema.js'

/** Lo esencial de un `issue_comment` de GitHub: lo que el criterio de F1 pide ver. */
const comment = (body: string, login: string, number: number, extra = {}) => ({
  action: 'created',
  issue: { number, title: `Issue ${number}`, pull_request: null },
  comment: { id: number * 10, body },
  repository: { full_name: 'acme/sandbox', private: true },
  sender: { login, type: login.endsWith('[bot]') ? 'Bot' : 'User' },
  ...extra,
})

const byPath = (fields: ReturnType<typeof inferSchema>) =>
  Object.fromEntries(fields.map((field) => [field.path, field]))

describe('inferSchema', () => {
  it('saca cada ruta con su tipo', () => {
    const fields = byPath(inferSchema([comment('/ping', 'ana', 1), comment('hola', 'bob', 2)]))

    expect(fields['comment.body']?.type).toBe('string')
    expect(fields['sender.login']?.type).toBe('string')
    expect(fields['issue.number']?.type).toBe('number')
    expect(fields['repository.private']?.type).toBe('boolean')
    expect(fields.issue?.type).toBe('object')
  })

  it('lista los valores vistos, ordenados, cuando son pocos', () => {
    const fields = byPath(inferSchema([comment('/ping', 'ana', 1), comment('/ping', 'bob', 2)]))

    expect(fields['sender.login']?.values).toEqual(['ana', 'bob'])
    expect(fields.action?.values).toEqual(['created'])
  })

  it('no lista valores de un texto largo ni de un campo con demasiados', () => {
    const long = 'x'.repeat(200)
    const many = Array.from({ length: 5 }, (_, n) => comment(long, `u${n}`, n + 1))
    const fields = byPath(inferSchema(many, { maxValues: 3 }))

    expect(fields['comment.body']?.values).toBeUndefined()
    expect(fields['sender.login']?.values).toBeUndefined()
  })

  it('marca opcional lo que no vino en todas las muestras o vino nulo', () => {
    const fields = byPath(
      inferSchema([
        comment('a', 'ana', 1, { label: { name: 'bug' } }),
        comment('b', 'ana', 2, { issue: { number: 2, pull_request: { url: 'u' } } }),
      ]),
    )

    expect(fields['label.name']?.optional).toBe(true)
    expect(fields['issue.pull_request']).toEqual({
      path: 'issue.pull_request',
      type: 'object',
      optional: true,
    })
    expect(fields['sender.login']?.optional).toBeUndefined()
  })

  it('una lista es list y no se recorre', () => {
    const fields = byPath(inferSchema([{ labels: [{ name: 'bug' }] }]))

    expect(fields.labels?.type).toBe('list')
    expect(fields['labels.0.name']).toBeUndefined()
  })

  it('sin muestras no hay campos', () => {
    expect(inferSchema([])).toEqual([])
  })

  it('un campo que vino con tipos distintos es mixed y guarda sus valores', () => {
    const fields = byPath(inferSchema([{ lead_id: 42 }, { lead_id: '42-b' }, { lead_id: null }]))
    expect(fields.lead_id).toEqual({
      path: 'lead_id',
      type: 'mixed',
      values: ['42', '42-b'],
      optional: true,
    })
  })
})
