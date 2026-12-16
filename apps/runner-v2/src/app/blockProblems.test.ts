import { describe, expect, it } from 'bun:test'
import { EventCatalog } from '@ia-flow/agent-engine-definitions'
import { buildProblem, pathOf, sourceProblems, strictProblems } from './blockProblems.js'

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
    expect(strictProblems('flows', 'x', { id: 'x', on: [], do: 'x' }).map((p) => p.path)).toEqual([
      'on',
      'do',
    ])
  })
})

describe('sourceProblems — un on que nadie publica', () => {
  const catalogs = {
    events: new EventCatalog([{ type: 'issue.status_changed', fields: [] }]),
  }
  const docs = (on: string[]) => ({
    id: 's',
    source: { path: 'source', doc: {} },
    agents: [
      { path: 'agents/worker', doc: { id: 'worker', provider: 'fake', prompt: 'p' } as never },
    ],
    pipelines: [
      {
        path: 'flows/board',
        doc: { id: 'board', on: ['issue.status_changed'], do: [{ emit: 'work.requested' }] },
      },
      { path: 'flows/work', doc: { id: 'work', on, do: [{ agent: 'worker' }] } as never },
    ],
  })

  it('es un aviso en el flujo, con la ruta del on', () => {
    const problems = sourceProblems(docs(['work.requested', 'work.requestd']) as never, catalogs)
    expect(problems).toEqual([
      {
        ref: { kind: 'flows', id: 'work' },
        path: 'on[1]',
        message: expect.stringContaining('"work.requestd" no está en el catálogo'),
        severity: 'warning',
      },
    ])
  })

  it('un on que emite otro flujo de la fuente no avisa', () => {
    expect(sourceProblems(docs(['work.requested']) as never, catalogs)).toEqual([])
  })
})
