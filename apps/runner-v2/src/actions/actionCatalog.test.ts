import { describe, expect, it } from 'bun:test'
import { Action } from '@ia-flow/agent-engine'
import { z } from 'zod'
import { actionCatalog } from './actionCatalog.js'

class Comment extends Action<z.ZodObject<{ body: z.ZodString }>> {
  readonly description = 'Comenta en el issue.'
  readonly input = z.strictObject({ body: z.string().describe('El texto') })
  constructor() {
    super({ id: 'comment' })
  }
  execute(): string {
    return 'ok'
  }
}

describe('actionCatalog', () => {
  it('cada acción con su input como JSON Schema', () => {
    const [comment] = actionCatalog(['comment'], () => new Comment())
    expect(comment?.id).toBe('comment')
    expect(comment?.description).toBe('Comenta en el issue.')
    expect(comment?.input).toMatchObject({
      type: 'object',
      properties: { body: { type: 'string', description: 'El texto' } },
      required: ['body'],
    })
    expect(comment?.input.$schema).toBeUndefined()
  })

  it('deja afuera la que no se arma fuera de un agente y la que arma varias', () => {
    const catalog = actionCatalog(['agent_only', 'group', 'comment'], (name) => {
      if (name === 'agent_only') throw new Error('sólo va en un agente')
      if (name === 'group') return [new Comment(), new Comment()]
      return new Comment()
    })
    expect(catalog.map((action) => action.id)).toEqual(['comment'])
  })
})
