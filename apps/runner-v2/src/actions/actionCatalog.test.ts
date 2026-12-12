import { describe, expect, it } from 'bun:test'
import { Action } from '@ia-flow/agent-engine'
import { z } from 'zod'
import { actionCatalog } from './actionCatalog.js'
import { BUILTIN_FAMILIES } from './builtin/index.js'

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

  it('dice si escribe, dónde sirve y qué necesita, según su familia', () => {
    const reads = new Comment()
    Object.assign(reads, { sideEffects: 'none' })
    const catalog = actionCatalog(
      ['comment', 'pr_checks', 'slack_post_message', 'fs_read', 'rerun_review', 'mine'],
      (name) => (name === 'pr_checks' ? reads : new Comment()),
      { ...BUILTIN_FAMILIES, fs_read: 'workspace' },
    )
    const by = Object.fromEntries(catalog.map((a) => [a.id, a]))
    expect(by.comment).toMatchObject({ writes: true, use: 'raw', needs: ['un issue o PR'] })
    expect(by.pr_checks).toMatchObject({ writes: false, use: 'raw', needs: ['un PR'] })
    expect(by.slack_post_message).toMatchObject({ use: 'raw', needs: ['Slack'] })
    expect(by.fs_read).toMatchObject({ use: 'agent' })
    expect(by.rerun_review).toMatchObject({ use: 'task' })
    expect(by.mine).toMatchObject({ use: 'raw', needs: [] })
  })

  it('una acción de workspace es del agente aunque venga de una config', () => {
    const disk = new Comment()
    Object.assign(disk, { workspace: true })
    const [own] = actionCatalog(['own_disk'], () => disk)
    expect(own?.use).toBe('agent')
  })
})
