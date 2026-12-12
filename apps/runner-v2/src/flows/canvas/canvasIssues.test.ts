import { describe, expect, it } from 'bun:test'
import { CanvasPipelineInputSchema, CanvasSettingsSchema } from '@ia-flow/shared'
import { canvasIssues } from './canvasIssues.js'

const PING = {
  name: 'ping',
  on: 'github.issue_comment',
  steps: [{ kind: 'action', action: 'comment', with: { body: 'pong' } }],
}

/** Lo que diría el 400 de un body así. */
function said(body: unknown, schema = CanvasPipelineInputSchema): string {
  const parsed = schema.safeParse(body)
  if (parsed.success) throw new Error('validó')
  return canvasIssues(parsed.error)
}

describe('canvasIssues', () => {
  it('un «anotar» vacío en «si falla» se dice como en el editor', () => {
    expect(said({ ...PING, on_error: [{ kind: 'log', text: '' }] })).toBe(
      'Falta el texto del paso 1 si falla',
    )
  })

  it('los pasos se cuentan desde 1, y cada campo por su nombre', () => {
    expect(
      said({ ...PING, steps: [PING.steps[0], { kind: 'action', action: '', with: {} }] }),
    ).toBe('Falta la acción del paso 2')
    expect(said({ ...PING, steps: [] })).toBe('Los pasos: al menos uno')
  })

  it('lo que falta, la clave vacía y varios problemas juntos', () => {
    expect(said({ steps: PING.steps, key: ' ' })).toBe(
      'Falta el nombre · falta el evento · falta la clave',
    )
  })

  it('los topes de la org', () => {
    expect(said({ limits: { max_depth: -1 } }, CanvasSettingsSchema as never)).toBe(
      'La profundidad máxima tiene que ser al menos 0',
    )
  })
})
