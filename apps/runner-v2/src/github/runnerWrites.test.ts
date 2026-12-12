import { describe, expect, it } from 'bun:test'
import { deliveryObjects, RunnerWrites, writtenObjects } from './runnerWrites.js'

describe('writtenObjects', () => {
  it('un issue o PR por su path REST, también sus comentarios, labels y reviews', () => {
    expect(writtenObjects({ method: 'POST', path: '/repos/o/r/issues/2/comments' })).toEqual([
      'o/r#2',
    ])
    expect(writtenObjects({ method: 'PATCH', path: '/repos/o/r/issues/7' })).toEqual(['o/r#7'])
    expect(writtenObjects({ method: 'POST', path: '/repos/o/r/pulls/9/reviews' })).toEqual([
      'o/r#9',
    ])
  })

  it('un nodo por las variables de una mutation (el item del board)', () => {
    expect(
      writtenObjects({
        method: 'POST',
        path: '/graphql',
        variables: { projectId: 'P1', itemId: 'PVTI_1', value: 'Review' },
      }),
    ).toEqual(['node:PVTI_1'])
  })

  it('lo que no nombra un objeto (crear un issue, editar un comentario) no anota nada', () => {
    expect(writtenObjects({ method: 'POST', path: '/repos/o/r/issues' })).toEqual([])
    expect(writtenObjects({ method: 'PATCH', path: '/repos/o/r/issues/comments/55' })).toEqual([])
  })
})

describe('deliveryObjects', () => {
  it('el issue o PR del delivery, y sus nodos, con las mismas claves', () => {
    expect(
      deliveryObjects({
        repository: { full_name: 'o/r' },
        issue: { number: 2, node_id: 'I_2' },
      }),
    ).toEqual(['o/r#2', 'node:I_2'])
    expect(
      deliveryObjects({ projects_v2_item: { node_id: 'PVTI_1', content_node_id: 'I_2' } }),
    ).toEqual(['node:PVTI_1', 'node:I_2'])
    expect(deliveryObjects({ action: 'completed' })).toEqual([])
  })
})

describe('RunnerWrites', () => {
  const clock = (start = 1_000_000) => {
    let now = start
    return { now: () => now, advance: (ms: number) => (now += ms) }
  }

  it('la edad es los segundos desde la última escritura sobre alguno de los objetos', () => {
    const time = clock()
    const writes = new RunnerWrites(time.now)
    expect(writes.ageOf(['o/r#2'])).toBeUndefined()

    writes.record({ method: 'POST', path: '/repos/o/r/issues/2/comments' })
    time.advance(12_500)
    expect(writes.ageOf(['o/r#2'])).toBe(12)
    expect(writes.ageOf(['o/r#3'])).toBeUndefined()

    // Una escritura más nueva sobre otro de los objetos del evento gana.
    writes.record({ method: 'POST', path: '/graphql', variables: { itemId: 'PVTI_1' } })
    time.advance(31_000)
    expect(writes.ageOf(['o/r#2', 'node:PVTI_1'])).toBe(31)
  })

  it('una escritura nueva sobre el mismo objeto reinicia su edad', () => {
    const time = clock()
    const writes = new RunnerWrites(time.now)
    writes.record({ method: 'POST', path: '/repos/o/r/issues/2/labels' })
    time.advance(60_000)
    writes.record({ method: 'POST', path: '/repos/o/r/issues/2/comments' })
    time.advance(1_000)
    expect(writes.ageOf(['o/r#2'])).toBe(1)
  })
})
