import { describe, expect, it } from 'bun:test'
import { buildProblem, pathOf, strictProblems } from './blockProblems.js'

describe('block problems', () => {
  it('locates a build error in the innermost block it names', () => {
    expect(
      buildProblem('flows/review: do[0]: agents/reviewer: exits.ok.default: no hay una acción "x"'),
    ).toEqual({
      ref: { kind: 'agents', id: 'reviewer' },
      path: 'exits.ok.default',
      message: 'no hay una acción "x"',
      severity: 'error',
    })
  })

  it('a message that names no block is of the source', () => {
    expect(buildProblem('agente "implementer": provider roto')).toMatchObject({
      ref: { kind: 'source', id: 'source' },
      path: '',
    })
  })

  it('writes Zod paths as YAML paths', () => {
    expect(pathOf(['do', 0, 'agent'])).toBe('do[0].agent')
    expect(strictProblems('flows', 'x', { id: 'x', on: [], do: [] }).map((p) => p.path)).toEqual([
      'on',
      'do',
    ])
  })
})
