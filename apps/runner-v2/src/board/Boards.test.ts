import { describe, expect, it } from 'bun:test'
import type { BoardCard } from '@ia-flow/github-tools'
import type { Board } from './Board.js'
import { Boards, changedRefs } from './Boards.js'

const card = (ref: string, status = 'Build'): BoardCard =>
  ({
    ref,
    projectId: 'p',
    title: ref,
    url: '',
    status,
    labels: [],
    updatedAt: '',
    blockedBy: [],
  }) as BoardCard

/** Un board cuyas cards cambian entre lecturas; cuenta cuántas veces se leyó y se soltó su cache. */
function fakeBoard(reads: BoardCard[][]) {
  const state = { reads: 0, invalidations: 0 }
  const board = {
    projectId: 'p',
    cards: async () => reads[Math.min(state.reads++, reads.length - 1)] as BoardCard[],
    invalidate: () => {
      state.invalidations += 1
    },
  } as unknown as Board
  return { board, state }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('changedRefs', () => {
  it('las cards que cambiaron, aparecieron o se fueron', () => {
    const before = [card('o/r#1'), card('o/r#2'), card('o/r#3')]
    const after = [card('o/r#1'), card('o/r#2', 'Review'), card('o/r#4')]
    expect(changedRefs(before, after).sort()).toEqual(['o/r#2', 'o/r#3', 'o/r#4'])
    expect(changedRefs(before, before)).toEqual([])
  })
})

describe('Boards — la bandeja', () => {
  it('un webhook (markStale) no frena: sirve lo que tenía y avisa qué cambió al releer', async () => {
    let now = 0
    const { board, state } = fakeBoard([[card('o/r#1')], [card('o/r#1', 'Review')]])
    const boards = new Boards([board], { now: () => now })
    const changes: string[][] = []
    boards.onCardsChanged((refs) => changes.push(refs))

    expect((await boards.cards({ projectId: 'p' }))[0]?.status).toBe('Build')
    now = 61_000
    boards.markStale()
    expect((await boards.cards({ projectId: 'p' }))[0]?.status).toBe('Build')
    await tick()
    expect(changes).toEqual([['o/r#1']])
    expect((await boards.cards({ projectId: 'p' }))[0]?.status).toBe('Review')
    expect(state.reads).toBe(2)
    // Cada relectura es de verdad: suelta el cache corto del propio board antes de leer.
    expect(state.invalidations).toBe(2)
  })

  it('dentro del minuto, un webhook no relee el board en el momento (cuota de GraphQL)', async () => {
    let now = 0
    const { board, state } = fakeBoard([[card('o/r#1')], [card('o/r#1', 'Review')]])
    const boards = new Boards([board], { now: () => now })
    await boards.cards({ projectId: 'p' })
    now = 10_000
    boards.markStale()
    expect((await boards.cards({ projectId: 'p' }))[0]?.status).toBe('Build')
    boards.markStale()
    await boards.cards({ projectId: 'p' })
    await tick()
    expect(state.reads).toBe(1)
  })

  it('una relectura sin cambios no avisa', async () => {
    const { board } = fakeBoard([[card('o/r#1')]])
    const boards = new Boards([board])
    const changes: string[][] = []
    boards.onCardsChanged((refs) => changes.push(refs))
    await boards.cards({ projectId: 'p' })
    boards.markStale()
    await boards.cards({ projectId: 'p' })
    await tick()
    expect(changes).toEqual([])
  })

  it('invalidate: el próximo pedido espera el dato nuevo', async () => {
    const { board } = fakeBoard([[card('o/r#1')], [card('o/r#1', 'Done')]])
    const boards = new Boards([board])
    await boards.cards({ projectId: 'p' })
    boards.invalidate()
    expect((await boards.cards({ projectId: 'p' }))[0]?.status).toBe('Done')
  })
})

describe('Boards — proyectos que entran y salen', () => {
  const boardOf = (projectId: string, reads: BoardCard[][]) => {
    const { board, state } = fakeBoard(reads)
    return { board: { ...board, projectId } as Board, state }
  }

  it('add monta el board de un proyecto nuevo; uno repetido es un error', async () => {
    const boards = new Boards([fakeBoard([[card('o/r#1')]]).board])
    const { board } = boardOf('q', [[card('o/r#9')]])
    boards.add(board)
    expect(boards.of('q')).toBe(board)
    expect(boards.all().map((b) => b.projectId)).toEqual(['p', 'q'])
    expect((await boards.cards({ projectId: 'q' }))[0]?.ref).toBe('o/r#9')
    expect(() => boards.add(boardOf('q', [[]]).board)).toThrow('ya tiene board')
  })

  it('remove suelta el board y lo leído: volver a agregarlo lee de nuevo', async () => {
    const first = boardOf('q', [[card('o/r#1')]])
    const boards = new Boards([first.board])
    await boards.cards({ projectId: 'q' })
    expect(boards.remove('q')).toBe(true)
    expect(boards.remove('q')).toBe(false)
    expect(() => boards.of('q')).toThrow('no tiene board')
    expect(boards.all()).toEqual([])
    // markStale ya no relee el que se fue.
    boards.markStale()
    await tick()
    expect(first.state.reads).toBe(1)

    const again = boardOf('q', [[card('o/r#2')]])
    boards.add(again.board)
    expect((await boards.cards({ projectId: 'q' }))[0]?.ref).toBe('o/r#2')
    expect(again.state.reads).toBe(1)
  })
})
